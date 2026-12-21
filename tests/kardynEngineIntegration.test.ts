import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { inspectGlbBinary } from '../src/lib/glbInspector';
import { buildExportZip, createDefaultExportConfig } from '../src/lib/kardynExport';
import type { BoundingMetrics, ExportConfig } from '../src/types/character';

const COURIER_PATH = path.resolve(__dirname, '../public/samples/courier.glb');


const COURIER_BOUNDS: BoundingMetrics = {
  min: [-0.39, -0.87, -0.32],
  max: [0.39, 0.91, 0.32],
  size: [0.78, 1.78, 0.64],
  center: [0, 0.02, 0],
};

function resolveKardynBinary(): string | null {
  const envBin = process.env.KARDYN_BIN?.trim();
  if (envBin) {
    if (!fs.existsSync(envBin)) {
      throw new Error(`KARDYN_BIN was set to "${envBin}" but that file does not exist.`);
    }
    return envBin;
  }
  return null;
}

function extractZipToDir(zipBytes: Uint8Array, destDir: string): string {
  const entries = unzipSync(zipBytes);
  for (const [entryPath, data] of Object.entries(entries)) {
    const resolved = path.resolve(destDir, entryPath);
    if (!resolved.startsWith(path.resolve(destDir) + path.sep)) {
      throw new Error(`Unsafe ZIP entry path: ${entryPath}`);
    }
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, data);
  }
  return path.join(destDir, 'scene.toml');
}

const kardynBin = resolveKardynBinary();
const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Kardyn v0.12.0 headless engine integration', () => {
  const runIfEngine = kardynBin ? it : it.skip;

  runIfEngine(
    'passes kardyn test --headless and kardyn inspect on an extracted direct-clip export',
    () => {
      const bin = kardynBin!;
      const bytes = new Uint8Array(fs.readFileSync(COURIER_PATH));
      const { report } = inspectGlbBinary(bytes);
      const base = createDefaultExportConfig('courier.glb', COURIER_BOUNDS, report.clips);

      const config: ExportConfig = {
        ...base,
        sceneName: 'courier_walk_check',
        entityName: 'courier_hero',
        assetFileName: 'courier_rig.glb',
        position: [0.5, 0.87, -0.25],
        scale: [1.15, 1.15, 1.15],
        rotationYDeg: 35,
        selectedClipName: 'walk',
        animationMode: 'direct',
        playing: true,
        looping: true,
        speed: 1.2,
        includeFloor: true,
        defaultTicks: 60,
      };

      const pkg = buildExportZip(config, {
        bytes,
        bounds: COURIER_BOUNDS,
        clips: report.clips,
        blockingErrors: report.blockingErrors,
      });

      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kardyn-char-direct-'));
      tempDirs.push(workDir);
      const scenePath = extractZipToDir(pkg.zipBytes, workDir);

      expect(fs.existsSync(path.join(workDir, 'assets', 'courier_rig.glb'))).toBe(true);

      const testOut = execFileSync(bin, ['test', '--headless', scenePath], {
        env: { ...process.env, KARDYN_TELEMETRY: '0' },
        encoding: 'utf8',
      });
      expect(testOut).toContain('PASS courier_walk_check');
      expect(testOut).toContain('deterministic=true');

      const inspectRaw = execFileSync(bin, ['inspect', scenePath, '--ticks', '12'], {
        env: { ...process.env, KARDYN_TELEMETRY: '0' },
        encoding: 'utf8',
      });
      const snapshot = JSON.parse(inspectRaw) as {
        scene_name: string;
        entities: Array<{
          name: string;
          mesh_path?: string;
          position: number[];
          scale: number[];
          animation?: { clip?: string; playing?: boolean; time?: number };
        }>;
      };

      expect(snapshot.scene_name).toBe('courier_walk_check');
      const hero = snapshot.entities.find((e) => e.name === 'courier_hero');
      expect(hero).toBeDefined();
      expect(hero?.mesh_path).toBe('assets/courier_rig.glb');
      expect(hero?.position[0]).toBeCloseTo(0.5, 3);
      expect(hero?.position[1]).toBeCloseTo(0.87, 3);
      expect(hero?.scale[0]).toBeCloseTo(1.15, 3);
      expect(hero?.animation?.clip).toBe('walk');
      expect(hero?.animation?.playing).toBe(true);
      expect((hero?.animation?.time ?? 0)).toBeGreaterThan(0.1);
    },
  );

  runIfEngine(
    'loads GLB and validates clip binding in kardyn test --headless for state-machine export',
    () => {
      const bin = kardynBin!;
      const bytes = new Uint8Array(fs.readFileSync(COURIER_PATH));
      const { report } = inspectGlbBinary(bytes);
      const base = createDefaultExportConfig('courier.glb', COURIER_BOUNDS, report.clips);

      const config: ExportConfig = {
        ...base,
        sceneName: 'courier_machine_check',
        entityName: 'courier',
        assetFileName: 'courier.glb',
        selectedClipName: 'strike',
        animationMode: 'machine',
        playing: true,
        looping: false,
        speed: 1.25,
        defaultTicks: 45,
      };

      const pkg = buildExportZip(config, {
        bytes,
        bounds: COURIER_BOUNDS,
        clips: report.clips,
        blockingErrors: report.blockingErrors,
      });

      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kardyn-char-machine-'));
      tempDirs.push(workDir);
      const scenePath = extractZipToDir(pkg.zipBytes, workDir);

      // State machine binding forces Kardyn's Rust glTF loader to decode assets/courier.glb
      // and verify that the "strike" clip exists uniquely with valid animation channels.
      const testOut = execFileSync(bin, ['test', '--headless', scenePath], {
        env: { ...process.env, KARDYN_TELEMETRY: '0' },
        encoding: 'utf8',
      });
      expect(testOut).toContain('PASS courier_machine_check');
      expect(testOut).toContain('deterministic=true');

      const inspectRaw = execFileSync(bin, ['inspect', scenePath, '--ticks', '6'], {
        env: { ...process.env, KARDYN_TELEMETRY: '0' },
        encoding: 'utf8',
      });
      const snapshot = JSON.parse(inspectRaw) as {
        entities: Array<{
          name: string;
          animation?: { clip?: string; machine?: { state?: string } };
        }>;
      };
      const ent = snapshot.entities.find((e) => e.name === 'courier');
      expect(ent?.animation?.clip).toBe('strike');
      expect(ent?.animation?.machine?.state).toBe('strike');
    },
  );

  runIfEngine(
    'passes kardyn test --headless on an extracted rest-pose (no animation) export without floor',
    () => {
      const bin = kardynBin!;
      const bytes = new Uint8Array(fs.readFileSync(COURIER_PATH));
      const { report } = inspectGlbBinary(bytes);
      const base = createDefaultExportConfig('courier.glb', COURIER_BOUNDS, report.clips);

      const config: ExportConfig = {
        ...base,
        sceneName: 'courier_static_check',
        entityName: 'courier_statue',
        assetFileName: 'courier_rest.glb',
        selectedClipName: null,
        includeFloor: false,
        defaultTicks: 30,
      };

      const pkg = buildExportZip(config, {
        bytes,
        bounds: COURIER_BOUNDS,
        clips: report.clips,
        blockingErrors: report.blockingErrors,
      });

      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kardyn-char-static-'));
      tempDirs.push(workDir);
      const scenePath = extractZipToDir(pkg.zipBytes, workDir);

      const testOut = execFileSync(bin, ['test', '--headless', scenePath], {
        env: { ...process.env, KARDYN_TELEMETRY: '0' },
        encoding: 'utf8',
      });
      expect(testOut).toContain('PASS courier_static_check');
      expect(testOut).toContain('deterministic=true');
    },
  );
});
