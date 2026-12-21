import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { AssetSourceCredit } from '../types/character';
import { GlbValidationError, inspectGlbBinary } from './glbInspector';
import { buildThreeInspectionBundle, type ThreeInspectionBundle } from './threeInspector';

export const STARTER_COURIER_CREDIT: AssetSourceCredit = {
  isStarter: true,
  label: 'courier.glb',
  origin: 'kardyn-engine v0.12.0 (examples/third-person-3d/assets/courier.glb)',
  note: 'Engine-owned starter rig from the Beacon 03 example.',
};

/**
 * Validate, parse, and inspect a self-contained binary .glb from raw bytes.
 */
export async function loadCharacterFromBytes(
  bytes: Uint8Array,
  fileName: string,
  sourceCredit: AssetSourceCredit,
): Promise<ThreeInspectionBundle> {
  const { container, report } = inspectGlbBinary(bytes);

  if (report.blockingErrors.length > 0) {
    throw new GlbValidationError(report.blockingErrors[0]);
  }

  // Copy bytes into an isolated ArrayBuffer so Three.js parsing cannot detach or mutate our export payload
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (!url.startsWith('data:') && !url.startsWith('blob:')) {
      throw new GlbValidationError('External resource requests are disabled. Import a self-contained GLB.');
    }
    return url;
  });
  const loader = new GLTFLoader(manager);
  let gltf;
  try {
    gltf = await loader.parseAsync(copy.buffer, '');
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GlbValidationError(`Failed to parse GLB geometry or animation data: ${detail}`);
  }

  return buildThreeInspectionBundle({
    fileName,
    bytes,
    sourceCredit,
    gltf,
    binaryReport: report,
    parsedJson: container.json,
  });
}

/**
 * Load a local File chosen via file picker or drag-and-drop.
 */
export async function loadCharacterFromFile(file: File): Promise<ThreeInspectionBundle> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.gltf')) {
    throw new GlbValidationError(
      'Text .gltf files with external sidecar assets are not supported. Export a self-contained binary .glb file instead.',
    );
  }
  if (!lower.endsWith('.glb')) {
    throw new GlbValidationError(
      `Unsupported file "${file.name}". Select a self-contained binary .glb character asset.`,
    );
  }

  if (file.size > 128 * 1024 * 1024) {
    throw new GlbValidationError('File exceeds the 128 MiB limit.');
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  return loadCharacterFromBytes(bytes, file.name, {
    isStarter: false,
    label: file.name,
    origin: 'Local file',
    note: 'Loaded locally in browser memory.',
  });
}

/**
 * Load the bundled local starter character (`courier.glb`) without any external network requests.
 */
export async function loadStarterCourier(): Promise<ThreeInspectionBundle> {
  const sampleUrl = `${import.meta.env.BASE_URL}samples/courier.glb`;
  const response = await fetch(sampleUrl);
  if (!response.ok) {
    throw new Error(`Could not load starter asset (${response.status} ${response.statusText}).`);
  }
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  return loadCharacterFromBytes(bytes, 'courier.glb', STARTER_COURIER_CREDIT);
}

/**
 * Dispose all GPU resources owned by a Three.js object subtree.
 */
export function disposeObject3D(root: THREE.Object3D): void {
  const disposedGeometries = new Set<THREE.BufferGeometry>();
  const disposedMaterials = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      if (obj.geometry && !disposedGeometries.has(obj.geometry)) {
        disposedGeometries.add(obj.geometry);
        obj.geometry.dispose();
      }
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of materials) {
        if (!mat || disposedMaterials.has(mat)) continue;
        disposedMaterials.add(mat);
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture && !disposedTextures.has(value)) {
            disposedTextures.add(value);
            value.dispose();
          }
        }
        mat.dispose();
      }
    }
  });
}
