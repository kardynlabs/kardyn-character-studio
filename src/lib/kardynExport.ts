import courierLicense from '../../public/samples/LICENSE?raw';
import { strToU8, zipSync } from 'fflate';
import type {
  AssetSourceCredit,
  BoundingMetrics,
  CameraSnapshot,
  ClipMetadata,
  ExportConfig,
  ValidationResult,
} from '../types/character';

const SAFE_IDENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const SAFE_GLB_FILE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\.glb$/;

/**
 * Strip path segments, control chars, and invalid symbols to produce a safe ASCII identifier.
 */
export function sanitizeIdentifier(raw: string, fallback = 'character'): string {
  const base = raw
    .replace(/^.*[\\/]/, '')
    .replace(/\.glb$/i, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/__col_/gi, '_col_')
    .replace(/__tile_/gi, '_tile_')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[_-]+$/, '')
    .slice(0, 64);

  return base.length > 0 ? base : fallback;
}

/**
 * Produce a safe relative `.glb` filename placed under `assets/`.
 */
export function sanitizeAssetFileName(raw: string, fallback = 'character'): string {
  const stem = sanitizeIdentifier(raw, fallback);
  return `${stem}.glb`;
}

/**
 * Escape a JavaScript string as a TOML basic string literal.
 */
export function escapeTomlString(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    const code = value.charCodeAt(i);
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\r') out += '\\r';
    else if (code < 0x20 || code === 0x7f) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else {
      out += ch;
    }
  }
  out += '"';
  return out;
}

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0.0';
  const str = String(n);
  return /[.eE]/.test(str) ? str : `${str}.0`;
}

function fmtVec3(v: [number, number, number]): string {
  return `[${fmtNum(v[0])}, ${fmtNum(v[1])}, ${fmtNum(v[2])}]`;
}

export function isFiniteVec3(v: [number, number, number]): boolean {
  return v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

/**
 * Compute an automatically framed camera matching the transformed character bounds.
 * Guarantees non-coincident position/target and non-parallel up vector as required by Kardyn v0.12.0.
 */
export function computeAutoCamera(
  bounds: BoundingMetrics,
  position: [number, number, number],
  scale: [number, number, number],
): CameraSnapshot {
  const minX = bounds.min[0] * scale[0] + position[0];
  const minY = bounds.min[1] * scale[1] + position[1];
  const minZ = bounds.min[2] * scale[2] + position[2];
  const maxX = bounds.max[0] * scale[0] + position[0];
  const maxY = bounds.max[1] * scale[1] + position[1];
  const maxZ = bounds.max[2] * scale[2] + position[2];

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  const spanX = Math.abs(maxX - minX);
  const spanY = Math.abs(maxY - minY);
  const spanZ = Math.abs(maxZ - minZ);
  const maxSpan = Math.max(spanX, spanY, spanZ, 0.5);

  const dist = maxSpan * 2.15;
  return {
    position: [
      cx + dist * 0.45,
      cy + maxSpan * 0.35,
      cz + dist,
    ],
    target: [cx, cy, cz],
    fovDeg: 45,
  };
}

function resolveValidCamera(
  config: ExportConfig,
  bounds: BoundingMetrics,
): CameraSnapshot {
  const fallback = computeAutoCamera(bounds, config.position, config.scale);
  if (!config.useViewportCamera || !config.viewportCamera) {
    return fallback;
  }

  const cam = config.viewportCamera;
  if (!isFiniteVec3(cam.position) || !isFiniteVec3(cam.target)) {
    return fallback;
  }
  const dx = cam.position[0] - cam.target[0];
  const dy = cam.position[1] - cam.target[1];
  const dz = cam.position[2] - cam.target[2];
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (lenSq < 1e-4) {
    return fallback;
  }
  // Reject view direction parallel to world up [0, 1, 0]
  const horizSq = dx * dx + dz * dz;
  if (horizSq / lenSq < 1e-4) {
    return fallback;
  }
  const fovDeg =
    Number.isFinite(cam.fovDeg) && cam.fovDeg > 5 && cam.fovDeg < 170
      ? cam.fovDeg
      : 45;

  return {
    position: cam.position,
    target: cam.target,
    fovDeg,
  };
}

export interface ExportValidationAssetInput {
  bytes: Uint8Array;
  clips: ClipMetadata[];
  blockingErrors: string[];
}

/**
 * Validate export configuration against Kardyn v0.12.0 scene schema and archive safety rules.
 */
export function validateExportConfig(
  config: ExportConfig,
  asset: ExportValidationAssetInput | null,
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!asset || asset.bytes.byteLength === 0) {
    errors.push('Load a valid self-contained .glb character before exporting.');
  } else if (asset.blockingErrors.length > 0) {
    for (const err of asset.blockingErrors) {
      errors.push(err);
    }
  }

  const sceneName = config.sceneName.trim();
  if (!sceneName) {
    errors.push('Scene name must not be empty.');
  } else if (!SAFE_IDENT_RE.test(sceneName)) {
    errors.push('Scene name must start with a letter or digit and use only letters, digits, "_" or "-".');
  }

  const entityName = config.entityName.trim();
  if (!entityName) {
    errors.push('Entity name must not be empty.');
  } else if (!SAFE_IDENT_RE.test(entityName)) {
    errors.push('Entity name must start with a letter or digit and use only letters, digits, "_" or "-".');
  } else if (entityName.includes('__col_') || entityName.includes('__tile_')) {
    errors.push('Entity name must not contain reserved Kardyn tokens "__col_" or "__tile_".');
  } else if (config.includeFloor && entityName === 'floor') {
    errors.push('Entity name "floor" collides with the generated floor entity. Rename the character entity or disable the floor.');
  }

  const assetFile = config.assetFileName.trim();
  if (!assetFile) {
    errors.push('Asset filename must not be empty.');
  } else if (!SAFE_GLB_FILE_RE.test(assetFile)) {
    errors.push('Asset filename must be a safe ".glb" file name (letters, digits, "_" or "-", ending in .glb).');
  }

  if (!isFiniteVec3(config.position)) {
    errors.push('Position coordinates must be finite numbers.');
  }

  if (!isFiniteVec3(config.scale) || config.scale.some((s) => s <= 0)) {
    errors.push('Scale values must be finite numbers greater than 0.');
  }

  if (!Number.isFinite(config.rotationYDeg)) {
    errors.push('Rotation Y must be a finite number.');
  }

  if (!Number.isInteger(config.defaultTicks) || config.defaultTicks < 1 || config.defaultTicks > 36000) {
    errors.push('Default ticks must be an integer between 1 and 36000.');
  }

  if (!Number.isFinite(config.speed) || config.speed < 0) {
    errors.push('Animation playback speed must be finite and >= 0.');
  }

  if (config.selectedClipName !== null && asset) {
    const matchingClip = asset.clips.find((c) => c.name === config.selectedClipName);
    if (!matchingClip) {
      errors.push(`Selected animation clip "${config.selectedClipName}" was not found in the loaded GLB.`);
    } else if (config.animationMode === 'machine') {
      if (!matchingClip.validForStateMachine) {
        errors.push(
          `Clip "${matchingClip.name}" cannot be used with State Machine export (Kardyn requires a unique non-empty glTF clip name with transform tracks). Switch to Direct Clip mode.`,
        );
      }
      if (!Number.isFinite(config.speed) || config.speed <= 0) {
        errors.push('State Machine export requires playback speed > 0.');
      }
    } else if (matchingClip.isUnnamed && matchingClip.index !== 0) {
      errors.push('Kardyn can address unnamed clips only when they are the first clip. Select a named clip or rename it in the source asset.');
    } else if (matchingClip.isUnnamed) {
      warnings.push(
        `Clip "${matchingClip.name}" has no glTF name; scene.toml will omit the explicit clip field so Kardyn plays the first clip.`,
      );
    } else if (matchingClip.hasDuplicateName) {
      warnings.push(
        `Multiple clips share the name "${matchingClip.name}"; Kardyn direct playback resolves the first matching clip.`,
      );
    }
  } else if (config.animationMode === 'machine' && asset && asset.clips.length > 0) {
    warnings.push('No clip selected: animation block will be omitted and the character exports in rest pose.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Generate a clean, deterministic Kardyn v0.12.0 scene.toml document.
 */
export function generateSceneToml(
  config: ExportConfig,
  bounds: BoundingMetrics,
  clips: ClipMetadata[],
): string {
  const sceneName = config.sceneName.trim();
  const entityName = config.entityName.trim();
  const meshRelPath = `assets/${config.assetFileName.trim()}`;
  const cam = resolveValidCamera(config, bounds);

  const lines: string[] = [];

  lines.push('[scene]');
  lines.push(`name = ${escapeTomlString(sceneName)}`);
  lines.push('mode = "3d"');
  lines.push('fixed_dt = 0.016666668');
  lines.push('gravity = [0.0, -9.81, 0.0]');
  lines.push('seed = 2026');
  lines.push('background = [0.075, 0.086, 0.102, 1.0]');
  lines.push(`default_ticks = ${Math.round(config.defaultTicks)}`);
  lines.push('');

  lines.push('[camera]');
  lines.push(`position = ${fmtVec3(cam.position)}`);
  lines.push(`target = ${fmtVec3(cam.target)}`);
  lines.push('up = [0.0, 1.0, 0.0]');
  lines.push(`fov_deg = ${fmtNum(cam.fovDeg)}`);
  lines.push('fit_aspect = 1.35');
  lines.push('');

  lines.push('[lighting]');
  lines.push('direction = [0.55, 0.85, 0.45]');
  lines.push('color = [1.0, 0.97, 0.93]');
  lines.push('intensity = 1.6');
  lines.push('shadows = true');
  lines.push('sky_top = [0.07, 0.10, 0.13]');
  lines.push('sky_horizon = [0.14, 0.18, 0.22]');
  lines.push('');

  lines.push('[post_process]');
  lines.push('tonemap = true');
  lines.push('exposure = 1.08');
  lines.push('ssao_intensity = 0.45');
  lines.push('contact_shadows = 0.35');
  lines.push('');

  if (config.includeFloor) {
    lines.push('[[entities]]');
    lines.push('name = "floor"');
    lines.push('tags = ["stage"]');
    lines.push('[entities.transform]');
    lines.push('position = [0.0, 0.0, 0.0]');
    lines.push('[entities.body]');
    lines.push('body_type = "static"');
    lines.push('friction = 0.75');
    lines.push('restitution = 0.1');
    lines.push('[entities.collider]');
    lines.push('shape = "plane"');
    lines.push('normal = [0.0, 1.0, 0.0]');
    lines.push('half_extent = 16.0');
    lines.push('[entities.render]');
    lines.push('primitive = "plane"');
    lines.push('color = [0.16, 0.19, 0.23, 1.0]');
    lines.push('metallic = 0.05');
    lines.push('roughness = 0.85');
    lines.push('cast_shadow = false');
    lines.push('');
  }

  lines.push('[[entities]]');
  lines.push(`name = ${escapeTomlString(entityName)}`);
  lines.push('tags = ["character"]');
  lines.push('[entities.transform]');
  lines.push(`position = ${fmtVec3(config.position)}`);
  if (Math.abs(config.rotationYDeg) > 1e-4) {
    lines.push(`rotation_deg = [0.0, ${fmtNum(config.rotationYDeg)}, 0.0]`);
  }
  lines.push(`scale = ${fmtVec3(config.scale)}`);

  lines.push('[entities.render]');
  lines.push('primitive = "mesh"');
  lines.push(`mesh = ${escapeTomlString(meshRelPath)}`);
  lines.push('color = [1.0, 1.0, 1.0, 1.0]');
  lines.push('cast_shadow = true');

  const activeClip =
    config.selectedClipName !== null
      ? clips.find((c) => c.name === config.selectedClipName) ?? null
      : null;

  if (activeClip) {
    if (config.animationMode === 'machine' && activeClip.validForStateMachine && activeClip.rawName) {
      const stateName = sanitizeIdentifier(activeClip.rawName, 'active');
      lines.push('[entities.animation]');
      lines.push(`playing = ${config.playing ? 'true' : 'false'}`);
      lines.push('[entities.animation.machine]');
      lines.push(`initial = ${escapeTomlString(stateName)}`);
      lines.push('blend_duration = 0.1');
      lines.push('transitions = []');
      lines.push('[entities.animation.machine.states]');
      lines.push(
        `${stateName} = { clip = ${escapeTomlString(activeClip.rawName)}, looping = ${config.looping ? 'true' : 'false'}, speed = ${fmtNum(config.speed)} }`,
      );
    } else {
      lines.push('[entities.animation]');
      if (activeClip.rawName) {
        lines.push(`clip = ${escapeTomlString(activeClip.rawName)}`);
      }
      lines.push(`playing = ${config.playing ? 'true' : 'false'}`);
      lines.push(`looping = ${config.looping ? 'true' : 'false'}`);
      lines.push(`speed = ${fmtNum(config.speed)}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export interface BuiltExportPackage {
  archiveFileName: string;
  sceneToml: string;
  assetEntryPath: string;
  zipBytes: Uint8Array;
}

/**
 * Validate and build a self-contained Kardyn v0.12.0 ZIP archive containing
 * `scene.toml` and `assets/<safe-name>.glb`.
 */
export function buildExportZip(
  config: ExportConfig,
  asset: {
    bytes: Uint8Array;
    bounds: BoundingMetrics;
    clips: ClipMetadata[];
    blockingErrors: string[];
    sourceCredit?: AssetSourceCredit;
  },
): BuiltExportPackage {
  const validation = validateExportConfig(config, asset);
  if (!validation.valid) {
    throw new Error(`Export validation failed: ${validation.errors.join(' ')}`);
  }

  const sceneToml = generateSceneToml(config, asset.bounds, asset.clips);
  const assetEntryPath = `assets/${config.assetFileName.trim()}`;
  const archiveFileName = `${config.sceneName.trim()}.zip`;

  const zipBytes = zipSync({
    'scene.toml': [strToU8(sceneToml), { level: 6 }],
    [assetEntryPath]: [asset.bytes, { level: 0 }],
    ...(asset.sourceCredit?.isStarter ? {
      'assets/LICENSE': strToU8(courierLicense),
      'assets/NOTICE.txt': strToU8('courier.glb: unchanged Kardyn v0.12.0 sample, examples/third-person-3d/assets/courier.glb\nhttps://github.com/kardynlabs/kardyn-engine/tree/v0.12.0\nSee LICENSE for the bundled sample terms.\n'),
    } : {}),
  });

  return {
    archiveFileName,
    sceneToml,
    assetEntryPath,
    zipBytes,
  };
}

/**
 * Create sensible default export settings from an inspected character asset.
 */
export function createDefaultExportConfig(
  fileName: string,
  bounds: BoundingMetrics,
  clips: ClipMetadata[],
): ExportConfig {
  const entityName = sanitizeIdentifier(fileName, 'character');
  const safeEntity = entityName === 'floor' ? 'character' : entityName;
  const sceneName = sanitizeIdentifier(`${safeEntity}_showcase`, 'character_showcase');
  const assetFileName = sanitizeAssetFileName(fileName, safeEntity);
  // Ground the character cleanly onto Y = 0 if its feet sit below the origin (like courier.glb)
  const groundedY = bounds.min[1] < -0.01 ? Number((-bounds.min[1]).toFixed(4)) : 0;

  return {
    sceneName,
    entityName: safeEntity,
    assetFileName,
    position: [0, groundedY, 0],
    scale: [1, 1, 1],
    uniformScale: true,
    rotationYDeg: 0,
    selectedClipName: clips.length > 0 ? clips[0].name : null,
    animationMode: 'direct',
    playing: true,
    looping: true,
    speed: 1.0,
    includeFloor: true,
    defaultTicks: 120,
    useViewportCamera: false,
    viewportCamera: null,
  };
}
