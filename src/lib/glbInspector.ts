import type {
  ClipMetadata,
  CompatibilityDiagnostic,
  GlbBinaryReport,
  MaterialMetadata,
  RigKind,
} from '../types/character';

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
const MAX_GLB_BYTES = 128 * 1024 * 1024; // 128 MiB guard

// Required extensions must be understood by both the preview and the engine.
const SUPPORTED_REQUIRED_EXTENSIONS = new Set(['KHR_materials_emissive_strength']);

interface GltfAccessorJson {
  bufferView?: number;
  componentType: number;
  count: number;
  type: string;
  max?: number[];
  min?: number[];
}

interface GltfPrimitiveJson {
  attributes?: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
}

interface GltfMeshJson {
  name?: string;
  primitives?: GltfPrimitiveJson[];
}

interface GltfNodeJson {
  name?: string;
  children?: number[];
  mesh?: number;
  skin?: number;
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
  matrix?: number[];
}

interface GltfSkinJson {
  name?: string;
  joints?: number[];
  skeleton?: number;
}

interface GltfAnimChannelJson {
  sampler: number;
  target: {
    node?: number;
    path: string;
  };
}

interface GltfAnimSamplerJson {
  input: number;
  output: number;
  interpolation?: string;
}

interface GltfAnimationJson {
  name?: string;
  channels?: GltfAnimChannelJson[];
  samplers?: GltfAnimSamplerJson[];
}

interface GltfMaterialJson {
  name?: string;
  alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND';
  doubleSided?: boolean;
  pbrMetallicRoughness?: {
    baseColorFactor?: [number, number, number, number];
    baseColorTexture?: { index: number };
    metallicFactor?: number;
    roughnessFactor?: number;
    metallicRoughnessTexture?: { index: number };
  };
  normalTexture?: { index: number };
  emissiveTexture?: { index: number };
}

interface GltfBufferJson {
  uri?: string;
  byteLength: number;
}

interface GltfImageJson {
  uri?: string;
  mimeType?: string;
  bufferView?: number;
}

export interface ParsedGltfJson {
  asset?: { version?: string; generator?: string };
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  scenes?: Array<{ nodes?: number[] }>;
  scene?: number;
  nodes?: GltfNodeJson[];
  meshes?: GltfMeshJson[];
  skins?: GltfSkinJson[];
  animations?: GltfAnimationJson[];
  materials?: GltfMaterialJson[];
  textures?: Array<{ source?: number }>;
  images?: GltfImageJson[];
  buffers?: GltfBufferJson[];
  accessors?: GltfAccessorJson[];
}

export class GlbValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GlbValidationError';
  }
}

export interface ParsedGlbContainer {
  version: number;
  json: ParsedGltfJson;
  hasBinaryChunk: boolean;
  binaryChunkByteLength: number;
}

function clampChannel(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v * 255)));
}

function rgbaToHex(rgba?: [number, number, number, number]): string {
  if (!rgba || rgba.length < 3) return '#d8dde6';
  const r = clampChannel(rgba[0]).toString(16).padStart(2, '0');
  const g = clampChannel(rgba[1]).toString(16).padStart(2, '0');
  const b = clampChannel(rgba[2]).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

/**
 * Validate and extract the JSON chunk from a binary glTF 2.0 (.glb) buffer.
 */
export function parseGlbContainer(bytes: Uint8Array): ParsedGlbContainer {
  if (!bytes || bytes.byteLength === 0) {
    throw new GlbValidationError('File is empty. Select a valid self-contained .glb file.');
  }
  if (bytes.byteLength > MAX_GLB_BYTES) {
    throw new GlbValidationError(
      `File exceeds the 128 MiB limit (${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MiB).`,
    );
  }
  if (bytes.byteLength < 20) {
    throw new GlbValidationError(
      'File is too small to be a binary glTF (.glb) container.',
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    // Detect plain text .gltf JSON to provide a clearer message.
    const head = new TextDecoder().decode(bytes.subarray(0, Math.min(64, bytes.byteLength))).trimStart();
    if (head.startsWith('{')) {
      throw new GlbValidationError(
        'Text .gltf files with external sidecars are not supported here. Export a self-contained binary .glb instead.',
      );
    }
    throw new GlbValidationError(
      'Not a valid binary glTF (.glb) file: missing glTF header signature.',
    );
  }

  const version = view.getUint32(4, true);
  if (version !== 2) {
    throw new GlbValidationError(
      `Unsupported glTF binary version ${version}. Kardyn v0.12.0 requires glTF 2.0 (.glb).`,
    );
  }

  const declaredLength = view.getUint32(8, true);
  if (declaredLength < 20 || declaredLength !== bytes.byteLength) {
    throw new GlbValidationError(
      `Corrupted or truncated .glb file (header declares ${declaredLength} bytes, file has ${bytes.byteLength} bytes).`,
    );
  }

  let offset = 12;
  let jsonChunk: Uint8Array | null = null;
  let hasBinaryChunk = false;
  let binaryChunkByteLength = 0;

  while (offset + 8 <= declaredLength) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLength;
    if (chunkLength % 4 !== 0 || chunkEnd > declaredLength) {
      throw new GlbValidationError('Corrupted .glb chunk length exceeds file bounds.');
    }

    if (chunkType === CHUNK_JSON && !jsonChunk) {
      jsonChunk = bytes.subarray(chunkStart, chunkEnd);
    } else if (chunkType === CHUNK_BIN && !hasBinaryChunk) {
      hasBinaryChunk = true;
      binaryChunkByteLength = chunkLength;
    }
    offset = chunkEnd;
  }

  if (offset !== declaredLength) {
    throw new GlbValidationError('Corrupted .glb trailing chunk header.');
  }

  if (!jsonChunk || jsonChunk.byteLength === 0) {
    throw new GlbValidationError('Invalid .glb file: missing JSON metadata chunk.');
  }

  let json: ParsedGltfJson;
  try {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(jsonChunk).replace(/\0+$/g, '');
    json = JSON.parse(text) as ParsedGltfJson;
  } catch {
    throw new GlbValidationError('Invalid .glb file: JSON chunk could not be parsed.');
  }

  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new GlbValidationError('Invalid .glb file: JSON root must be an object.');
  }

  if (json.asset?.version !== '2.0') {
    throw new GlbValidationError('GLB metadata must declare glTF asset version 2.0.');
  }

  return {
    version,
    json,
    hasBinaryChunk,
    binaryChunkByteLength,
  };
}

function estimatePrimitiveTriangles(
  prim: GltfPrimitiveJson,
  accessors: GltfAccessorJson[],
): { triangles: number; vertices: number; nonTriangle: boolean } {
  const mode = prim.mode ?? 4; // 4 = TRIANGLES
  const posIdx = prim.attributes?.POSITION;
  const vertices =
    typeof posIdx === 'number' && accessors[posIdx] ? accessors[posIdx].count : 0;

  const indexCount =
    typeof prim.indices === 'number' && accessors[prim.indices]
      ? accessors[prim.indices].count
      : vertices;

  if (mode === 4) {
    return { triangles: Math.floor(indexCount / 3), vertices, nonTriangle: false };
  }
  if (mode === 5 || mode === 6) {
    return { triangles: Math.max(0, indexCount - 2), vertices, nonTriangle: true };
  }
  return { triangles: 0, vertices, nonTriangle: true };
}

/**
 * Inspect binary GLB contents and produce structured metadata plus Kardyn v0.12.0 compatibility checks.
 */
export function inspectGlbBinary(bytes: Uint8Array): {
  container: ParsedGlbContainer;
  report: GlbBinaryReport;
} {
  const container = parseGlbContainer(bytes);
  const { json } = container;

  const nodes = json.nodes ?? [];
  const meshes = json.meshes ?? [];
  const skins = json.skins ?? [];
  const animations = json.animations ?? [];
  const materials = json.materials ?? [];
  const textures = json.textures ?? [];
  const images = json.images ?? [];
  const buffers = json.buffers ?? [];
  const accessors = json.accessors ?? [];
  const requiredExtensions = json.extensionsRequired ?? [];
  const usedExtensions = json.extensionsUsed ?? [];

  const diagnostics: CompatibilityDiagnostic[] = [];
  const blockingErrors: string[] = [];

  // 1. Check self-contained requirement (no external buffer/image URIs)
  const externalDependencies: string[] = [];
  for (const buf of buffers) {
    if (buf.uri && !buf.uri.startsWith('data:')) {
      externalDependencies.push(buf.uri);
    }
  }
  for (const img of images) {
    if (img.uri && !img.uri.startsWith('data:')) {
      externalDependencies.push(img.uri);
    }
  }
  if (externalDependencies.length > 0) {
    const msg = `GLB is not self-contained: references external file(s): ${externalDependencies.slice(0, 3).join(', ')}`;
    blockingErrors.push(msg);
    diagnostics.push({
      id: 'external-deps',
      severity: 'error',
      title: 'External asset dependencies found',
      detail: `${msg}. Pack buffers and textures into a self-contained .glb before exporting.`,
    });
  }

  // 2. Check unsupported required extensions
  const unsupportedExts = requiredExtensions.filter((ext) =>
    !SUPPORTED_REQUIRED_EXTENSIONS.has(ext),
  );
  if (unsupportedExts.length > 0) {
    const msg = `Unsupported required glTF extension(s): ${unsupportedExts.join(', ')}`;
    blockingErrors.push(msg);
    diagnostics.push({
      id: 'unsupported-extensions',
      severity: 'error',
      title: 'Unsupported required extension',
      detail: `${msg}. Kardyn v0.12.0 requires uncompressed glTF 2.0 geometry.`,
    });
  }

  // 3. Inspect geometry, triangles, and UCX_ collision helpers
  let totalTriangles = 0;
  let totalVertices = 0;
  let hasNonTrianglePrimitives = false;
  let renderableMeshInstances = 0;
  let collisionHelperCount = 0;

  const meshStats = meshes.map((m) => {
    let tris = 0;
    let verts = 0;
    for (const prim of m.primitives ?? []) {
      const est = estimatePrimitiveTriangles(prim, accessors);
      tris += est.triangles;
      verts += est.vertices;
      if (est.nonTriangle) hasNonTrianglePrimitives = true;
    }
    return { tris, verts };
  });

  for (const node of nodes) {
    const isUcx = typeof node.name === 'string' && node.name.startsWith('UCX_');
    if (isUcx && typeof node.mesh === 'number') {
      collisionHelperCount += 1;
      continue;
    }
    if (typeof node.mesh === 'number' && meshStats[node.mesh]) {
      renderableMeshInstances += 1;
      totalTriangles += meshStats[node.mesh].tris;
      totalVertices += meshStats[node.mesh].verts;
    }
  }

  // Fallback when glTF defines meshes with no scene/nodes
  if (nodes.length === 0 && meshes.length > 0) {
    for (const stat of meshStats) {
      renderableMeshInstances += 1;
      totalTriangles += stat.tris;
      totalVertices += stat.verts;
    }
  }

  if (renderableMeshInstances === 0 || totalTriangles === 0) {
    const msg = 'GLB contains no renderable triangle meshes.';
    blockingErrors.push(msg);
    diagnostics.push({
      id: 'no-geometry',
      severity: 'error',
      title: 'No renderable triangle meshes',
      detail: 'Kardyn v0.12.0 requires at least one non-UCX triangle mesh primitive.',
    });
  }
  if (hasNonTrianglePrimitives) {
    blockingErrors.push('GLB contains unsupported primitive modes. Use triangle lists only.');
    diagnostics.push({
      id: 'non-triangle-prims',
      severity: 'error',
      title: 'Non-triangle primitives detected',
      detail: 'Kardyn only loads triangle primitives; strip, fan, line and point primitives are rejected by the engine loader.',
    });
  }

  // 4. Inspect skins & articulated joints
  const skinJointSet = new Set<number>();
  for (const skin of skins) {
    for (const jointIdx of skin.joints ?? []) {
      skinJointSet.add(jointIdx);
    }
  }

  // 5. Inspect animation clips
  const nameCounts = new Map<string, number>();
  for (const anim of animations) {
    const trimmed = anim.name?.trim() ?? '';
    if (trimmed.length > 0) {
      nameCounts.set(trimmed, (nameCounts.get(trimmed) ?? 0) + 1);
    }
  }

  const animatedNodeSet = new Set<number>();
  let anyMorphTracks = false;
  let anyDuplicateClips = false;
  let anyUnnamedClips = false;

  const clips: ClipMetadata[] = animations.map((anim, index) => {
    const rawName = typeof anim.name === 'string' && anim.name.trim().length > 0 ? anim.name : null;
    const displayName = rawName ?? `clip_${index}`;
    const channels = anim.channels ?? [];
    const samplers = anim.samplers ?? [];

    let duration = 0;
    let hasMorphTracks = false;
    const targetIndices = new Set<number>();
    const targetNames = new Set<string>();

    for (const ch of channels) {
      if (ch.target.path === 'weights') {
        hasMorphTracks = true;
        anyMorphTracks = true;
      }
      if (typeof ch.target.node === 'number') {
        animatedNodeSet.add(ch.target.node);
        targetIndices.add(ch.target.node);
        const targetNode = nodes[ch.target.node];
        targetNames.add(targetNode?.name || `node_${ch.target.node}`);
      }
      const sampler = samplers[ch.sampler];
      if (sampler && typeof sampler.input === 'number') {
        const inputAcc = accessors[sampler.input];
        if (inputAcc?.max && typeof inputAcc.max[0] === 'number' && Number.isFinite(inputAcc.max[0])) {
          duration = Math.max(duration, inputAcc.max[0]);
        }
      }
    }

    const isUnnamed = rawName === null;
    const hasDuplicateName = rawName !== null && (nameCounts.get(rawName.trim()) ?? 0) > 1;
    if (isUnnamed) anyUnnamedClips = true;
    if (hasDuplicateName) anyDuplicateClips = true;

    const validChannels = channels.filter((c) => c.target.path !== 'weights').length;

    return {
      index,
      name: displayName,
      rawName,
      duration,
      channelCount: channels.length,
      targetNodeCount: targetIndices.size,
      targetNodeNames: Array.from(targetNames),
      hasDuplicateName,
      isUnnamed,
      hasMorphTracks,
      validForStateMachine: !isUnnamed && !hasDuplicateName && validChannels > 0,
    };
  });

  // Determine rig kind
  let rigKind: RigKind = 'static';
  if (skinJointSet.size > 0) {
    rigKind = 'skinned';
  } else if (animatedNodeSet.size > 0) {
    rigKind = 'articulated';
  }

  // Count structural articulated joints (non-mesh nodes or animated nodes)
  let articulatedJointCount = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (animatedNodeSet.has(i) || (node.mesh === undefined && (node.children?.length ?? 0) > 0)) {
      articulatedJointCount += 1;
    }
  }

  // 6. Compatibility diagnostics
  if (anyMorphTracks) {
    diagnostics.push({
      id: 'morph-targets',
      severity: 'info',
      title: 'Morph target tracks present',
      detail: 'Kardyn v0.12.0 evaluates node and skeletal TRS tracks and ignores morph target weight channels.',
    });
  }

  if (anyDuplicateClips) {
    diagnostics.push({
      id: 'duplicate-clips',
      severity: 'warning',
      title: 'Duplicate animation clip names',
      detail: 'Some clips share a name. Direct playback plays the first match; state machine export requires unique clip names.',
    });
  }

  if (anyUnnamedClips) {
    diagnostics.push({
      id: 'unnamed-clips',
      severity: 'warning',
      title: 'Unnamed animation clip(s)',
      detail: 'Clips without a glTF name are shown as clip_N. Direct export without a clip name plays the first clip.',
    });
  }

  if (collisionHelperCount > 0) {
    diagnostics.push({
      id: 'ucx-helpers',
      severity: 'info',
      title: `${collisionHelperCount} UCX_ collision helper(s)`,
      detail: 'Kardyn treats UCX_* nodes as convex hull collision helpers and skips drawing them.',
    });
  }

  if (blockingErrors.length === 0) {
    const rigLabel =
      rigKind === 'skinned'
        ? `skinned rig (${skinJointSet.size} joints)`
        : rigKind === 'articulated'
          ? `articulated node rig (${animatedNodeSet.size} animated nodes)`
          : 'static mesh';
    diagnostics.unshift({
      id: 'kardyn-ready',
      severity: 'ok',
      title: 'Kardyn v0.12.0 ready',
      detail: `Self-contained GLB with ${rigLabel} and ${clips.length} animation clip${clips.length === 1 ? '' : 's'}.`,
    });
  }

  const parsedMaterials: MaterialMetadata[] = materials.map((mat, index) => ({
    index,
    name: mat.name?.trim() || `material_${index}`,
    alphaMode: mat.alphaMode ?? 'OPAQUE',
    doubleSided: Boolean(mat.doubleSided),
    metallicFactor: mat.pbrMetallicRoughness?.metallicFactor ?? 1.0,
    roughnessFactor: mat.pbrMetallicRoughness?.roughnessFactor ?? 1.0,
    hasBaseColorTexture: Boolean(mat.pbrMetallicRoughness?.baseColorTexture),
    hasNormalTexture: Boolean(mat.normalTexture),
    hasMetallicRoughnessTexture: Boolean(mat.pbrMetallicRoughness?.metallicRoughnessTexture),
    hasEmissiveTexture: Boolean(mat.emissiveTexture),
    baseColorHex: rgbaToHex(mat.pbrMetallicRoughness?.baseColorFactor),
  }));

  const report: GlbBinaryReport = {
    byteLength: bytes.byteLength,
    gltfVersion: container.version,
    generator: json.asset?.generator ?? null,
    rigKind,
    nodeCount: nodes.length,
    skinCount: skins.length,
    skinJointCount: skinJointSet.size,
    articulatedJointCount,
    meshCount: meshes.length,
    materialCount: materials.length,
    textureCount: textures.length,
    imageCount: images.length,
    totalTriangles,
    totalVertices,
    collisionHelperCount,
    externalDependencies,
    requiredExtensions,
    usedExtensions,
    clips,
    materials: parsedMaterials,
    diagnostics,
    blockingErrors,
  };

  return { container, report };
}
