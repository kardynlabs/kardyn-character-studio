import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCharacterFromBytes, STARTER_COURIER_CREDIT } from '../src/lib/glbLoader';
import { createDefaultExportConfig } from '../src/lib/kardynExport';

const COURIER_PATH = path.resolve(__dirname, '../public/samples/courier.glb');

describe('Three.js GLTFLoader and hierarchy inspection', () => {
  it('parses courier.glb through GLTFLoader and builds hierarchy, bounds, rig overlay nodes, and clips', async () => {
    const bytes = new Uint8Array(fs.readFileSync(COURIER_PATH));
    const bundle = await loadCharacterFromBytes(bytes, 'courier.glb', STARTER_COURIER_CREDIT);

    expect(bundle.asset.fileName).toBe('courier.glb');
    expect(bundle.animationClips).toHaveLength(8);
    expect(bundle.asset.clips.map((c) => c.name)).toEqual([
      'idle',
      'walk',
      'run',
      'jump',
      'dodge',
      'strike',
      'flinch',
      'down',
    ]);
    expect(bundle.asset.clips[0]?.duration).toBeCloseTo(2.0, 2);
    expect(bundle.asset.clips[1]?.duration).toBeCloseTo(0.52, 2);

    // Hierarchy inspection: pilot root and named socket nodes such as fistR
    expect(bundle.asset.hierarchy.length).toBeGreaterThanOrEqual(1);
    expect(bundle.asset.hierarchy[0]?.name).toBe('pilot');

    const allNodes = Object.values(bundle.asset.nodeIndex);
    const fistR = allNodes.find((n) => n.name === 'fistR');
    expect(fistR).toBeDefined();
    expect(fistR?.usableAsSocket).toBe(true);

    // Articulated rig nodes collected for skeleton/rig overlay
    expect(bundle.rigNodes.length).toBeGreaterThanOrEqual(10);

    // Rest-pose bounding box and auto-grounding offset
    expect(bundle.asset.bounds.size[1]).toBeGreaterThan(1.4);
    expect(bundle.asset.bounds.min[1]).toBeLessThan(-0.5);

    const defaults = createDefaultExportConfig(
      bundle.asset.fileName,
      bundle.asset.bounds,
      bundle.asset.clips,
    );
    expect(defaults.position[1]).toBeGreaterThan(0.5);
    expect(defaults.selectedClipName).toBe('idle');
  });
});
