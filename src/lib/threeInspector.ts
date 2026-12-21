import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {
  AssetSourceCredit,
  BoundingMetrics,
  ClipMetadata,
  GlbBinaryReport,
  HierarchyNode,
  HierarchyNodeKind,
  LoadedCharacterAsset,
  MeshMetadata,
} from '../types/character';
import type { ParsedGltfJson } from './glbInspector';

export interface ThreeInspectionBundle {
  asset: LoadedCharacterAsset;
  scene: THREE.Group;
  animationClips: THREE.AnimationClip[];
  objectByNodeId: Map<string, THREE.Object3D>;
  rigNodes: THREE.Object3D[];
}

function radToDeg(r: number): number {
  return Number(((r * 180) / Math.PI).toFixed(2));
}

function roundCoord(n: number): number {
  return Number((Math.abs(n) < 1e-5 ? 0 : n).toFixed(4));
}

function countGeometryStats(geometry: THREE.BufferGeometry): { triangles: number; vertices: number } {
  const pos = geometry.getAttribute('position');
  const vertices = pos ? pos.count : 0;
  const idx = geometry.getIndex();
  const triangles = idx ? Math.floor(idx.count / 3) : Math.floor(vertices / 3);
  return { triangles, vertices };
}

function getMaterialNames(material: THREE.Material | THREE.Material[]): string[] {
  const mats = Array.isArray(material) ? material : [material];
  return mats.map((m, i) => m.name?.trim() || `material_${i}`);
}

/**
 * Compute visible character bounding box in rest pose, skipping UCX_* collision helpers
 * when renderable meshes exist.
 */
export function computeRestBounds(root: THREE.Object3D): BoundingMetrics {
  root.updateMatrixWorld(true);
  const visibleBox = new THREE.Box3();
  const fallbackBox = new THREE.Box3();
  let hasVisible = false;

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      obj.geometry.computeBoundingBox();
      if (!obj.geometry.boundingBox) return;
      const box = obj.geometry.boundingBox.clone().applyMatrix4(obj.matrixWorld);
      fallbackBox.union(box);
      if (!obj.name.startsWith('UCX_')) {
        visibleBox.union(box);
        hasVisible = true;
      }
    }
  });

  const chosen = hasVisible ? visibleBox : fallbackBox;
  if (chosen.isEmpty()) {
    return {
      min: [-0.5, 0, -0.5],
      max: [0.5, 1, 0.5],
      size: [1, 1, 1],
      center: [0, 0.5, 0],
    };
  }

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  chosen.getSize(size);
  chosen.getCenter(center);

  return {
    min: [roundCoord(chosen.min.x), roundCoord(chosen.min.y), roundCoord(chosen.min.z)],
    max: [roundCoord(chosen.max.x), roundCoord(chosen.max.y), roundCoord(chosen.max.z)],
    size: [roundCoord(size.x), roundCoord(size.y), roundCoord(size.z)],
    center: [roundCoord(center.x), roundCoord(center.y), roundCoord(center.z)],
  };
}

/**
 * Build complete Three.js + binary inspection metadata for a loaded GLB character.
 */
export function buildThreeInspectionBundle(params: {
  fileName: string;
  bytes: Uint8Array;
  sourceCredit: AssetSourceCredit;
  gltf: GLTF;
  binaryReport: GlbBinaryReport;
  parsedJson: ParsedGltfJson;
}): ThreeInspectionBundle {
  const { fileName, bytes, sourceCredit, gltf, binaryReport, parsedJson } = params;
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);

  // Build map from sanitized/exact node names to clips that animate them
  const clipsByNodeName = new Map<string, Set<string>>();
  const registerTarget = (nodeName: string, clipName: string) => {
    if (!nodeName) return;
    let set = clipsByNodeName.get(nodeName);
    if (!set) {
      set = new Set<string>();
      clipsByNodeName.set(nodeName, set);
    }
    set.add(clipName);
  };

  // Merge binary ClipMetadata with Three.js clip durations
  const mergedClips: ClipMetadata[] = binaryReport.clips.map((meta, idx) => {
    const threeClip = gltf.animations[idx];
    const duration =
      threeClip && Number.isFinite(threeClip.duration) && threeClip.duration > 0
        ? Number(threeClip.duration.toFixed(4))
        : Number(meta.duration.toFixed(4));

    for (const targetName of meta.targetNodeNames) {
      registerTarget(targetName, meta.name);
      registerTarget(THREE.PropertyBinding.sanitizeNodeName(targetName), meta.name);
    }
    if (threeClip) {
      for (const track of threeClip.tracks) {
        const dotIdx = track.name.lastIndexOf('.');
        const nodeToken = dotIdx > 0 ? track.name.slice(0, dotIdx) : track.name;
        registerTarget(nodeToken, meta.name);
      }
    }

    return {
      ...meta,
      duration,
    };
  });

  // Collect skinned bone set
  const skinBoneObjects = new Set<THREE.Object3D>();
  scene.traverse((obj) => {
    if (obj instanceof THREE.Bone) {
      skinBoneObjects.add(obj);
    }
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton) {
      for (const b of obj.skeleton.bones) {
        skinBoneObjects.add(b);
      }
    }
  });

  // Lookup map for raw glTF node names so we know if a node is genuinely named in glTF
  const rawGltfNodeNames = new Set<string>();
  const gltfNodeIndexByName = new Map<string, number>();
  for (let i = 0; i < (parsedJson.nodes?.length ?? 0); i += 1) {
    const n = parsedJson.nodes?.[i];
    if (n?.name && n.name.trim().length > 0) {
      rawGltfNodeNames.add(n.name);
      if (!gltfNodeIndexByName.has(n.name)) {
        gltfNodeIndexByName.set(n.name, i);
      }
    }
  }

  const objectByNodeId = new Map<string, THREE.Object3D>();
  const nodeIndex: Record<string, HierarchyNode> = {};
  const meshes: MeshMetadata[] = [];
  const rigNodes: THREE.Object3D[] = [];
  let idCounter = 0;

  // Determine whether a subtree contains animated nodes or bones (useful for identifying articulated rig pivots)
  const hasAnimatedDescendant = new Map<THREE.Object3D, boolean>();
  const computeSubtreeFlags = (obj: THREE.Object3D): boolean => {
    const ownAnim =
      clipsByNodeName.has(obj.name) ||
      clipsByNodeName.has(THREE.PropertyBinding.sanitizeNodeName(obj.name));
    let anyChild = false;
    for (const child of obj.children) {
      if (computeSubtreeFlags(child)) anyChild = true;
    }
    const result = ownAnim || anyChild;
    hasAnimatedDescendant.set(obj, result);
    return result;
  };
  computeSubtreeFlags(scene);

  const hasSkinnedBones = skinBoneObjects.size > 0;

  const visit = (obj: THREE.Object3D, parentId: string | null): HierarchyNode => {
    const id = `node_${idCounter++}`;
    objectByNodeId.set(id, obj);

    const rawName = obj.name?.trim() || '';
    const displayName = rawName || (obj === scene ? 'Scene Root' : `Node ${idCounter}`);
    const isBone = skinBoneObjects.has(obj);
    const isSkinnedMesh = obj instanceof THREE.SkinnedMesh;
    const isMesh = obj instanceof THREE.Mesh;
    const isCollisionHelper = rawName.startsWith('UCX_');

    const animatedSet =
      clipsByNodeName.get(rawName) ??
      clipsByNodeName.get(THREE.PropertyBinding.sanitizeNodeName(rawName));
    const animatedByClips = animatedSet ? Array.from(animatedSet) : [];
    const isAnimated = animatedByClips.length > 0;

    let kind: HierarchyNodeKind = 'group';
    if (isBone) {
      kind = 'bone';
    } else if (isSkinnedMesh) {
      kind = 'skinned-mesh';
    } else if (isMesh) {
      kind = 'mesh';
    } else if (isAnimated || (!hasSkinnedBones && hasAnimatedDescendant.get(obj) && obj.children.length > 0)) {
      kind = 'joint';
    }

    // Track rig overlay nodes
    if (hasSkinnedBones) {
      if (isBone) rigNodes.push(obj);
    } else if (kind === 'joint' || (isMesh && isAnimated)) {
      rigNodes.push(obj);
    }

    // Collect mesh metadata
    let meshName: string | null = null;
    if (isMesh && obj.geometry) {
      const stats = countGeometryStats(obj.geometry);
      meshName = displayName;
      meshes.push({
        index: meshes.length,
        name: displayName,
        primitiveCount: 1,
        triangles: stats.triangles,
        vertices: stats.vertices,
        skinned: isSkinnedMesh,
        materials: getMaterialNames(obj.material),
        nodeName: displayName,
        isCollisionHelper,
      });
    }

    const euler = new THREE.Euler().setFromQuaternion(obj.quaternion, 'XYZ');
    const children = obj.children.map((child) => visit(child, id));

    const gltfIdx =
      rawName && gltfNodeIndexByName.has(rawName) ? gltfNodeIndexByName.get(rawName) ?? null : null;

    const node: HierarchyNode = {
      id,
      gltfIndex: gltfIdx,
      name: displayName,
      kind,
      parentId,
      children,
      meshName,
      isAnimated,
      animatedByClips,
      isSkinJoint: isBone,
      isCollisionHelper,
      usableAsSocket: rawName.length > 0 && rawGltfNodeNames.has(rawName),
      localPosition: [roundCoord(obj.position.x), roundCoord(obj.position.y), roundCoord(obj.position.z)],
      localRotationDeg: [radToDeg(euler.x), radToDeg(euler.y), radToDeg(euler.z)],
      localScale: [roundCoord(obj.scale.x), roundCoord(obj.scale.y), roundCoord(obj.scale.z)],
    };

    nodeIndex[id] = node;
    return node;
  };

  // Start from top-level children of gltf.scene (cleaner than wrapping in a synthetic "Scene" root)
  const hierarchy =
    scene.children.length > 0
      ? scene.children.map((child) => visit(child, null))
      : [visit(scene, null)];

  const bounds = computeRestBounds(scene);

  // Refine total triangles/vertices from actual Three.js meshes (excluding UCX helpers)
  let exactTriangles = 0;
  let exactVertices = 0;
  for (const m of meshes) {
    if (!m.isCollisionHelper) {
      exactTriangles += m.triangles;
      exactVertices += m.vertices;
    }
  }

  const refinedReport: GlbBinaryReport = {
    ...binaryReport,
    totalTriangles: exactTriangles > 0 ? exactTriangles : binaryReport.totalTriangles,
    totalVertices: exactVertices > 0 ? exactVertices : binaryReport.totalVertices,
    clips: mergedClips,
  };

  const asset: LoadedCharacterAsset = {
    fileName,
    bytes,
    sourceCredit,
    report: refinedReport,
    hierarchy,
    nodeIndex,
    meshes,
    clips: mergedClips,
    bounds,
  };

  return {
    asset,
    scene,
    animationClips: gltf.animations,
    objectByNodeId,
    rigNodes,
  };
}
