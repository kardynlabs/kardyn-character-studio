import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { parse as parseToml } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { STARTER_COURIER_CREDIT } from '../src/lib/glbLoader';
import { inspectGlbBinary } from '../src/lib/glbInspector';
import {
  buildExportZip,
  createDefaultExportConfig,
  escapeTomlString,
  generateSceneToml,
  sanitizeAssetFileName,
  sanitizeIdentifier,
  validateExportConfig,
} from '../src/lib/kardynExport';
import type { BoundingMetrics, ExportConfig } from '../src/types/character';

const COURIER_PATH = path.resolve(__dirname, '../public/samples/courier.glb');

const SAMPLE_BOUNDS: BoundingMetrics = {
  min: [-0.4, -0.87, -0.3],
  max: [0.4, 0.9, 0.3],
  size: [0.8, 1.77, 0.6],
  center: [0, 0.015, 0],
};

describe('kardynExport naming, validation, TOML generation, and ZIP packaging', () => {
  it('sanitizes unsafe names and strips path traversal or reserved Kardyn tokens', () => {
    expect(sanitizeIdentifier('../../My Hero!!.glb')).toBe('my_hero');
    expect(sanitizeIdentifier('hero__col_1__tile_2')).toBe('hero_col_1_tile_2');
    expect(sanitizeIdentifier('   ...   ', 'fallback_rig')).toBe('fallback_rig');
    expect(sanitizeAssetFileName('C:\\Users\\demo\\Courier Rig (v2).GLB')).toBe(
      'courier_rig_v2.glb',
    );
  });

  it('escapes TOML strings safely', () => {
    expect(escapeTomlString('walk "fast" \\ line\n2')).toBe('"walk \\"fast\\" \\\\ line\\n2"');
  });

  it('validates entity names, transforms, floor collisions, and animation settings', () => {
    const bytes = new Uint8Array(fs.readFileSync(COURIER_PATH));
    const { report } = inspectGlbBinary(bytes);
    const asset = { bytes, clips: report.clips, blockingErrors: report.blockingErrors };

    const base = createDefaultExportConfig('courier.glb', SAMPLE_BOUNDS, report.clips);
    expect(validateExportConfig(base, asset).valid).toBe(true);

    // Reserved __col_ token rejected
    expect(
      validateExportConfig({ ...base, entityName: 'hero__col_0' }, asset).valid,
    ).toBe(false);

    // Entity named "floor" rejected when floor plane is included, allowed when floor is disabled
    expect(
      validateExportConfig({ ...base, entityName: 'floor', includeFloor: true }, asset).valid,
    ).toBe(false);
    expect(
      validateExportConfig({ ...base, entityName: 'floor', includeFloor: false }, asset).valid,
    ).toBe(true);

    // Non-positive scale rejected
    expect(
      validateExportConfig({ ...base, scale: [1, 0, 1] }, asset).valid,
    ).toBe(false);
    expect(
      validateExportConfig({ ...base, scale: [-1, 1, 1] }, asset).valid,
    ).toBe(false);

    // Path traversal in asset filename rejected
    expect(
      validateExportConfig({ ...base, assetFileName: '../secret.glb' }, asset).valid,
    ).toBe(false);

    // Zero speed rejected for state machine mode, allowed for direct mode
    expect(
      validateExportConfig(
        { ...base, animationMode: 'machine', speed: 0 },
        asset,
      ).valid,
    ).toBe(false);
    expect(
      validateExportConfig(
        { ...base, animationMode: 'direct', speed: 0 },
        asset,
      ).valid,
    ).toBe(true);
  });

  it('generates valid Kardyn v0.12.0 TOML for direct clip, state machine, and static exports', () => {
    const bytes = new Uint8Array(fs.readFileSync(COURIER_PATH));
    const { report } = inspectGlbBinary(bytes);
    const base = createDefaultExportConfig('courier.glb', SAMPLE_BOUNDS, report.clips);

    // Direct clip mode
    const directConfig: ExportConfig = {
      ...base,
      selectedClipName: 'run',
      position: [1.25, 0.87, -0.5],
      scale: [1.2, 1.2, 1.2],
      rotationYDeg: 45,
      speed: 1.5,
      looping: true,
    };
    const directToml = generateSceneToml(directConfig, SAMPLE_BOUNDS, report.clips);
    const parsedDirect = parseToml(directToml) as Record<string, unknown>;
    const entitiesDirect = parsedDirect.entities as Array<Record<string, unknown>>;
    expect(entitiesDirect).toHaveLength(2);
    expect(entitiesDirect[0].name).toBe('floor');
    expect(entitiesDirect[1].name).toBe('courier');
    expect((entitiesDirect[1].transform as Record<string, unknown>).position).toEqual([
      1.25, 0.87, -0.5,
    ]);
    expect((entitiesDirect[1].transform as Record<string, unknown>).rotation_deg).toEqual([
      0, 45, 0,
    ]);
    expect((entitiesDirect[1].transform as Record<string, unknown>).scale).toEqual([
      1.2, 1.2, 1.2,
    ]);
    expect((entitiesDirect[1].animation as Record<string, unknown>).clip).toBe('run');
    expect((entitiesDirect[1].animation as Record<string, unknown>).speed).toBe(1.5);

    // State machine mode
    const machineToml = generateSceneToml(
      { ...base, animationMode: 'machine', selectedClipName: 'strike', looping: false, speed: 1.25 },
      SAMPLE_BOUNDS,
      report.clips,
    );
    const parsedMachine = parseToml(machineToml) as Record<string, unknown>;
    const machineEntities = parsedMachine.entities as Array<Record<string, unknown>>;
    const machineBlock = (machineEntities[1].animation as Record<string, unknown>)
      .machine as Record<string, unknown>;
    expect(machineBlock.initial).toBe('strike');
    expect((machineBlock.states as Record<string, Record<string, unknown>>).strike).toEqual({
      clip: 'strike',
      looping: false,
      speed: 1.25,
    });

    // Static / rest pose mode without floor
    const staticToml = generateSceneToml(
      { ...base, selectedClipName: null, includeFloor: false },
      SAMPLE_BOUNDS,
      report.clips,
    );
    const parsedStatic = parseToml(staticToml) as Record<string, unknown>;
    const staticEntities = parsedStatic.entities as Array<Record<string, unknown>>;
    expect(staticEntities).toHaveLength(1);
    expect(staticEntities[0].animation).toBeUndefined();
  });

  it('preserves tiny positive scales and rejects unaddressable unnamed clips', () => {
    const bytes = new Uint8Array(fs.readFileSync(COURIER_PATH));
    const { report } = inspectGlbBinary(bytes);
    const base = createDefaultExportConfig('courier.glb', SAMPLE_BOUNDS, report.clips);
    const parsed = parseToml(generateSceneToml({ ...base, scale: [0.000001, 1, 1] }, SAMPLE_BOUNDS, report.clips)) as any;
    expect(parsed.entities[1].transform.scale[0]).toBe(0.000001);
    const unnamed = { ...report.clips[1], name: 'clip_1', rawName: null, isUnnamed: true, validForStateMachine: false };
    expect(validateExportConfig({ ...base, selectedClipName: 'clip_1' }, { bytes, clips: [report.clips[0], unnamed], blockingErrors: [] }).valid).toBe(false);
  });

  it('falls back safely from degenerate vertical viewport cameras', () => {
    const bytes = new Uint8Array(fs.readFileSync(COURIER_PATH));
    const { report } = inspectGlbBinary(bytes);
    const base = createDefaultExportConfig('courier.glb', SAMPLE_BOUNDS, report.clips);

    const toml = generateSceneToml(
      {
        ...base,
        useViewportCamera: true,
        viewportCamera: { position: [0, 5, 0], target: [0, 0, 0], fovDeg: 45 },
      },
      SAMPLE_BOUNDS,
      report.clips,
    );
    const parsed = parseToml(toml) as { camera: { position: number[]; target: number[] } };
    const dx = parsed.camera.position[0] - parsed.camera.target[0];
    const dz = parsed.camera.position[2] - parsed.camera.target[2];
    expect(dx * dx + dz * dz).toBeGreaterThan(0.1);
  });

  it('packages scene.toml and exact GLB bytes into an extractable ZIP archive', () => {
    const bytes = new Uint8Array(fs.readFileSync(COURIER_PATH));
    const { report } = inspectGlbBinary(bytes);
    const config = createDefaultExportConfig('courier.glb', SAMPLE_BOUNDS, report.clips);

    const pkg = buildExportZip(config, {
      bytes,
      bounds: SAMPLE_BOUNDS,
      clips: report.clips,
      blockingErrors: report.blockingErrors,
    });

    expect(pkg.archiveFileName).toBe('courier_showcase.zip');
    expect(pkg.assetEntryPath).toBe('assets/courier.glb');

    const extracted = unzipSync(pkg.zipBytes);
    expect(Object.keys(extracted).sort()).toEqual(['assets/courier.glb', 'scene.toml']);

    const extractedToml = strFromU8(extracted['scene.toml']);
    expect(extractedToml).toBe(pkg.sceneToml);
    expect(() => parseToml(extractedToml)).not.toThrow();

    const extractedGlb = extracted['assets/courier.glb'];
    expect(extractedGlb.byteLength).toBe(bytes.byteLength);
    expect(Buffer.compare(Buffer.from(extractedGlb), Buffer.from(bytes))).toBe(0);
    const credited = unzipSync(buildExportZip(config, {
      bytes, bounds: SAMPLE_BOUNDS, clips: report.clips, blockingErrors: [], sourceCredit: STARTER_COURIER_CREDIT,
    }).zipBytes);
    expect(strFromU8(credited['assets/LICENSE'])).toBe(fs.readFileSync(path.resolve(__dirname, '../public/samples/LICENSE'), 'utf8'));
    expect(strFromU8(credited['assets/NOTICE.txt'])).toContain('examples/third-person-3d/assets/courier.glb');
  });
});
