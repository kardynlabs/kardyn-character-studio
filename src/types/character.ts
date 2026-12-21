export type RigKind = 'skinned' | 'articulated' | 'static';

export type DiagnosticSeverity = 'ok' | 'info' | 'warning' | 'error';

export interface CompatibilityDiagnostic {
  id: string;
  severity: DiagnosticSeverity;
  title: string;
  detail: string;
}

export interface ClipMetadata {
  index: number;
  name: string;
  rawName: string | null;
  duration: number;
  channelCount: number;
  targetNodeCount: number;
  targetNodeNames: string[];
  hasDuplicateName: boolean;
  isUnnamed: boolean;
  hasMorphTracks: boolean;
  /** True when Kardyn's animation state machine can resolve this clip unambiguously. */
  validForStateMachine: boolean;
}

export interface MeshMetadata {
  index: number;
  name: string;
  primitiveCount: number;
  triangles: number;
  vertices: number;
  skinned: boolean;
  materials: string[];
  nodeName: string;
  isCollisionHelper: boolean;
}

export interface MaterialMetadata {
  index: number;
  name: string;
  alphaMode: 'OPAQUE' | 'MASK' | 'BLEND';
  doubleSided: boolean;
  metallicFactor: number;
  roughnessFactor: number;
  hasBaseColorTexture: boolean;
  hasNormalTexture: boolean;
  hasMetallicRoughnessTexture: boolean;
  hasEmissiveTexture: boolean;
  baseColorHex: string;
}

export type HierarchyNodeKind = 'bone' | 'joint' | 'skinned-mesh' | 'mesh' | 'group';

export interface HierarchyNode {
  id: string;
  gltfIndex: number | null;
  name: string;
  kind: HierarchyNodeKind;
  parentId: string | null;
  children: HierarchyNode[];
  meshName: string | null;
  isAnimated: boolean;
  animatedByClips: string[];
  isSkinJoint: boolean;
  isCollisionHelper: boolean;
  /** Kardyn parent_bone requires a non-empty named glTF node. */
  usableAsSocket: boolean;
  localPosition: [number, number, number];
  localRotationDeg: [number, number, number];
  localScale: [number, number, number];
}

export interface BoundingMetrics {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  center: [number, number, number];
}

export interface GlbBinaryReport {
  byteLength: number;
  gltfVersion: number;
  generator: string | null;
  rigKind: RigKind;
  nodeCount: number;
  skinCount: number;
  skinJointCount: number;
  articulatedJointCount: number;
  meshCount: number;
  materialCount: number;
  textureCount: number;
  imageCount: number;
  totalTriangles: number;
  totalVertices: number;
  collisionHelperCount: number;
  externalDependencies: string[];
  requiredExtensions: string[];
  usedExtensions: string[];
  clips: ClipMetadata[];
  materials: MaterialMetadata[];
  diagnostics: CompatibilityDiagnostic[];
  blockingErrors: string[];
}

export interface AssetSourceCredit {
  isStarter: boolean;
  label: string;
  origin: string;
  note: string;
}

export interface LoadedCharacterAsset {
  fileName: string;
  bytes: Uint8Array;
  sourceCredit: AssetSourceCredit;
  report: GlbBinaryReport;
  hierarchy: HierarchyNode[];
  nodeIndex: Record<string, HierarchyNode>;
  meshes: MeshMetadata[];
  clips: ClipMetadata[];
  bounds: BoundingMetrics;
}

export type AnimationExportMode = 'direct' | 'machine';

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface CameraSnapshot {
  position: [number, number, number];
  target: [number, number, number];
  fovDeg: number;
}

export interface ExportConfig {
  sceneName: string;
  entityName: string;
  assetFileName: string;
  position: [number, number, number];
  scale: [number, number, number];
  uniformScale: boolean;
  rotationYDeg: number;
  selectedClipName: string | null;
  animationMode: AnimationExportMode;
  playing: boolean;
  looping: boolean;
  speed: number;
  includeFloor: boolean;
  defaultTicks: number;
  useViewportCamera: boolean;
  viewportCamera: CameraSnapshot | null;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export type CameraPreset = 'three-quarter' | 'front' | 'side' | 'back' | 'top';

export interface ViewportOptions {
  showSkeleton: boolean;
  showBounds: boolean;
  showGrid: boolean;
  wireframe: boolean;
}
