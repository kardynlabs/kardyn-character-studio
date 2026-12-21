import * as THREE from 'three';

interface BoneSegment {
  parent: THREE.Object3D;
  child: THREE.Object3D;
}

/**
 * Unified X-ray skeleton and articulated rig overlay supporting both
 * glTF skinned bone hierarchies (THREE.Bone) and articulated node rigs (e.g., courier.glb).
 */
export class RigOverlay {
  public readonly group = new THREE.Group();

  private readonly nodes: THREE.Object3D[];
  private readonly segments: BoneSegment[];
  private readonly lineGeometry: THREE.BufferGeometry;
  private readonly linePositions: Float32Array;
  private readonly lineMaterial: THREE.LineBasicMaterial;
  private readonly lineSegments: THREE.LineSegments;

  private readonly jointGeometry: THREE.OctahedronGeometry;
  private readonly jointMaterial: THREE.MeshBasicMaterial;
  private readonly jointInstanced: THREE.InstancedMesh;

  private readonly selectionGroup = new THREE.Group();
  private readonly selectionHaloGeo: THREE.OctahedronGeometry;
  private readonly selectionHaloMat: THREE.MeshBasicMaterial;
  private readonly selectionHalo: THREE.Mesh;
  private readonly selectionAxes: THREE.AxesHelper;

  private readonly tempParentPos = new THREE.Vector3();
  private readonly tempChildPos = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempScale = new THREE.Vector3();
  private readonly tempMatrix = new THREE.Matrix4();

  private selectedObject: THREE.Object3D | null = null;
  private readonly baseJointRadius: number;
  private readonly baseAxisLength: number;

  constructor(rigNodes: THREE.Object3D[], characterMaxSpan: number) {
    this.group.name = '__kardyn_rig_overlay';
    this.nodes = rigNodes;

    const span = Math.max(characterMaxSpan, 0.25);
    this.baseJointRadius = Math.max(0.014, Math.min(0.06, span * 0.016));
    this.baseAxisLength = Math.max(0.08, Math.min(0.35, span * 0.11));

    const nodeSet = new Set(rigNodes);
    const segments: BoneSegment[] = [];

    for (const node of rigNodes) {
      let ancestor = node.parent;
      while (ancestor && !nodeSet.has(ancestor)) {
        ancestor = ancestor.parent;
      }
      if (ancestor && nodeSet.has(ancestor)) {
        segments.push({ parent: ancestor, child: node });
      }
    }
    this.segments = segments;

    // Bone connection lines
    this.linePositions = new Float32Array(Math.max(1, segments.length) * 6);
    this.lineGeometry = new THREE.BufferGeometry();
    this.lineGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.linePositions, 3),
    );
    this.lineGeometry.setDrawRange(0, segments.length * 2);

    this.lineMaterial = new THREE.LineBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.88,
      depthTest: false,
      depthWrite: false,
    });
    this.lineSegments = new THREE.LineSegments(this.lineGeometry, this.lineMaterial);
    this.lineSegments.frustumCulled = false;
    this.lineSegments.renderOrder = 900;
    this.group.add(this.lineSegments);

    // Joint markers
    this.jointGeometry = new THREE.OctahedronGeometry(1, 0);
    this.jointMaterial = new THREE.MeshBasicMaterial({
      color: 0x5eead4,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
    });
    const instanceCount = Math.max(1, rigNodes.length);
    this.jointInstanced = new THREE.InstancedMesh(
      this.jointGeometry,
      this.jointMaterial,
      instanceCount,
    );
    this.jointInstanced.count = rigNodes.length;
    this.jointInstanced.frustumCulled = false;
    this.jointInstanced.renderOrder = 905;
    this.group.add(this.jointInstanced);

    // Selection highlight (always visible when a node is picked, independent of skeleton toggle)
    this.selectionGroup.name = '__kardyn_selection_gizmo';
    this.selectionGroup.visible = false;
    this.selectionHaloGeo = new THREE.OctahedronGeometry(this.baseJointRadius * 1.9, 0);
    this.selectionHaloMat = new THREE.MeshBasicMaterial({
      color: 0xf0fdfa,
      wireframe: true,
      depthTest: false,
      depthWrite: false,
    });
    this.selectionHalo = new THREE.Mesh(this.selectionHaloGeo, this.selectionHaloMat);
    this.selectionHalo.renderOrder = 960;
    this.selectionGroup.add(this.selectionHalo);

    this.selectionAxes = new THREE.AxesHelper(this.baseAxisLength);
    const axesMat = this.selectionAxes.material as THREE.Material;
    axesMat.depthTest = false;
    axesMat.depthWrite = false;
    this.selectionAxes.renderOrder = 955;
    this.selectionGroup.add(this.selectionAxes);
  }

  public get selectionOverlayGroup(): THREE.Group {
    return this.selectionGroup;
  }

  public setSkeletonVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public setSelectedObject(obj: THREE.Object3D | null): void {
    this.selectedObject = obj;
    this.selectionGroup.visible = obj !== null;
    this.updateSelection();
  }

  public update(scaleFactor = 1): void {
    const effectiveRadius = this.baseJointRadius * Math.max(0.25, scaleFactor);

    if (this.group.visible && this.nodes.length > 0) {
      let ptr = 0;
      for (let i = 0; i < this.segments.length; i += 1) {
        const seg = this.segments[i];
        seg.parent.getWorldPosition(this.tempParentPos);
        seg.child.getWorldPosition(this.tempChildPos);
        this.linePositions[ptr++] = this.tempParentPos.x;
        this.linePositions[ptr++] = this.tempParentPos.y;
        this.linePositions[ptr++] = this.tempParentPos.z;
        this.linePositions[ptr++] = this.tempChildPos.x;
        this.linePositions[ptr++] = this.tempChildPos.y;
        this.linePositions[ptr++] = this.tempChildPos.z;
      }
      const posAttr = this.lineGeometry.getAttribute('position') as THREE.BufferAttribute;
      posAttr.needsUpdate = true;

      this.tempScale.setScalar(effectiveRadius);
      for (let i = 0; i < this.nodes.length; i += 1) {
        const node = this.nodes[i];
        node.getWorldPosition(this.tempParentPos);
        node.getWorldQuaternion(this.tempQuat);
        this.tempMatrix.compose(this.tempParentPos, this.tempQuat, this.tempScale);
        this.jointInstanced.setMatrixAt(i, this.tempMatrix);
      }
      this.jointInstanced.instanceMatrix.needsUpdate = true;
    }

    this.updateSelection(scaleFactor);
  }

  private updateSelection(scaleFactor = 1): void {
    if (!this.selectedObject) {
      this.selectionGroup.visible = false;
      return;
    }
    this.selectionGroup.visible = true;
    this.selectedObject.getWorldPosition(this.tempParentPos);
    this.selectedObject.getWorldQuaternion(this.tempQuat);
    this.selectionGroup.position.copy(this.tempParentPos);
    this.selectionGroup.quaternion.copy(this.tempQuat);
    const s = Math.max(0.35, scaleFactor);
    this.selectionGroup.scale.setScalar(s);
  }

  public dispose(): void {
    this.lineGeometry.dispose();
    this.lineMaterial.dispose();
    this.jointGeometry.dispose();
    this.jointMaterial.dispose();
    this.selectionHaloGeo.dispose();
    this.selectionHaloMat.dispose();
    this.selectionAxes.dispose();
  }
}
