import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  GlbValidationError,
  inspectGlbBinary,
  parseGlbContainer,
} from '../src/lib/glbInspector';

import { loadCharacterFromBytes, STARTER_COURIER_CREDIT } from '../src/lib/glbLoader';

const COURIER_PATH = path.resolve(__dirname, '../public/samples/courier.glb');

/**
 * Assemble a valid binary glTF 2.0 (.glb) container from a JSON object and optional binary chunk.
 */
function makeSyntheticGlb(jsonObj: Record<string, unknown>, binPayload?: Uint8Array): Uint8Array {
  const jsonRaw = new TextEncoder().encode(JSON.stringify(jsonObj));
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunkLen = jsonRaw.byteLength + jsonPad;

  const binRaw = binPayload ?? new Uint8Array(0);
  const binPad = (4 - (binRaw.byteLength % 4)) % 4;
  const binChunkLen = binRaw.byteLength > 0 ? binRaw.byteLength + binPad : 0;

  const totalLength = 12 + 8 + jsonChunkLen + (binChunkLen > 0 ? 8 + binChunkLen : 0);
  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer);

  // Header
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, totalLength, true);

  // JSON chunk
  let offset = 12;
  view.setUint32(offset, jsonChunkLen, true);
  view.setUint32(offset + 4, 0x4e4f534a, true); // "JSON"
  out.set(jsonRaw, offset + 8);
  for (let i = 0; i < jsonPad; i += 1) {
    out[offset + 8 + jsonRaw.byteLength + i] = 0x20;
  }
  offset += 8 + jsonChunkLen;

  // Optional BIN chunk
  if (binChunkLen > 0) {
    view.setUint32(offset, binChunkLen, true);
    view.setUint32(offset + 4, 0x004e4942, true); // "BIN\0"
    out.set(binRaw, offset + 8);
  }

  return out;
}

describe('glbInspector', () => {
  it('inspects the bundled engine-owned courier.glb starter character cleanly', () => {
    const bytes = new Uint8Array(fs.readFileSync(COURIER_PATH));
    const { container, report } = inspectGlbBinary(bytes);

    expect(container.version).toBe(2);
    expect(container.hasBinaryChunk).toBe(true);
    expect(report.blockingErrors).toEqual([]);
    expect(report.externalDependencies).toEqual([]);
    expect(report.rigKind).toBe('articulated');
    expect(report.nodeCount).toBe(49);
    expect(report.meshCount).toBe(23);
    expect(report.materialCount).toBe(6);
    expect(report.totalTriangles).toBeGreaterThan(100);
    expect(report.clips.map((c) => c.name)).toEqual([
      'idle',
      'walk',
      'run',
      'jump',
      'dodge',
      'strike',
      'flinch',
      'down',
    ]);
    expect(report.clips.every((c) => c.validForStateMachine)).toBe(true);
    expect(report.diagnostics.some((d) => d.id === 'kardyn-ready' && d.severity === 'ok')).toBe(
      true,
    );
  });

  it('detects skinned rigs and static meshes accurately', () => {
    const skinnedGlb = makeSyntheticGlb({
      asset: { version: '2.0', generator: 'unit-test' },
      nodes: [
        { name: 'root_bone', children: [1] },
        { name: 'child_bone' },
        { name: 'hero_mesh', mesh: 0, skin: 0 },
      ],
      skins: [{ name: 'armature', joints: [0, 1] }],
      meshes: [{ name: 'body', primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
      accessors: [{ componentType: 5126, count: 6, type: 'VEC3' }],
      animations: [
        {
          name: 'wave',
          channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }],
          samplers: [{ input: 1, output: 2 }],
        },
      ],
    });
    const skinned = inspectGlbBinary(skinnedGlb).report;
    expect(skinned.blockingErrors).toEqual([]);
    expect(skinned.rigKind).toBe('skinned');
    expect(skinned.skinCount).toBe(1);
    expect(skinned.skinJointCount).toBe(2);
    expect(skinned.clips[0]?.name).toBe('wave');

    const staticGlb = makeSyntheticGlb({
      asset: { version: '2.0' },
      nodes: [{ name: 'statue', mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
    });
    const staticReport = inspectGlbBinary(staticGlb).report;
    expect(staticReport.blockingErrors).toEqual([]);
    expect(staticReport.rigKind).toBe('static');
    expect(staticReport.clips).toEqual([]);
  });

  it('rejects empty, truncated, invalid magic, text .gltf, and unsupported version files', () => {
    expect(() => parseGlbContainer(new Uint8Array(0))).toThrow(GlbValidationError);
    expect(() => parseGlbContainer(new Uint8Array([1, 2, 3, 4]))).toThrow(GlbValidationError);

    const textGltf = new TextEncoder().encode('{"asset":{"version":"2.0"}}');
    expect(() => parseGlbContainer(textGltf)).toThrow(/Text \.gltf/);

    const badMagic = new Uint8Array(32);
    expect(() => parseGlbContainer(badMagic)).toThrow(/header signature/);

    const badVersion = makeSyntheticGlb({ asset: { version: '1.0' } });
    new DataView(badVersion.buffer).setUint32(4, 1, true);
    expect(() => parseGlbContainer(badVersion)).toThrow(/version 1/);

    const valid = makeSyntheticGlb({ asset: { version: '2.0' } });
    const truncated = valid.subarray(0, valid.byteLength - 4);
    expect(() => parseGlbContainer(truncated)).toThrow(/truncated/i);
  });

  it('flags non-self-contained external dependencies and unsupported compression extensions', () => {
    const extBufferGlb = makeSyntheticGlb({
      asset: { version: '2.0' },
      buffers: [{ uri: 'external.bin', byteLength: 36 }],
      nodes: [{ name: 'mesh', mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
    });
    const extReport = inspectGlbBinary(extBufferGlb).report;
    expect(extReport.externalDependencies).toEqual(['external.bin']);
    expect(extReport.blockingErrors.length).toBeGreaterThan(0);

    const dracoGlb = makeSyntheticGlb({
      asset: { version: '2.0' },
      extensionsRequired: ['KHR_draco_mesh_compression'],
      nodes: [{ name: 'mesh', mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
    });
    const dracoReport = inspectGlbBinary(dracoGlb).report;
    expect(dracoReport.blockingErrors.some((e) => e.includes('KHR_draco_mesh_compression'))).toBe(
      true,
    );
  });

  it('rejects mixed triangle and unsupported strip, fan, point or line geometry', () => {
    for (const mode of [0, 1, 2, 3, 5, 6]) {
      const bytes = makeSyntheticGlb({
        asset: { version: '2.0' }, nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }, { attributes: { POSITION: 0 }, mode }] }],
        accessors: [{ componentType: 5126, count: 6, type: 'VEC3' }],
      });
      expect(inspectGlbBinary(bytes).report.blockingErrors.join()).toMatch(/primitive modes/);
    }
  });

  it('rejects unknown required extensions before parsing', () => {
    const bytes = makeSyntheticGlb({ asset: { version: '2.0' }, extensionsRequired: ['VENDOR_unknown'] });
    expect(inspectGlbBinary(bytes).report.blockingErrors.join()).toContain('VENDOR_unknown');
  });

  it('rejects external images and buffers without requesting them', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
    try {
      for (const uri of ['https://example.invalid/asset', '//example.invalid/asset', 'relative.bin', 'file:///asset']) {
        for (const resource of [{ images: [{ uri }] }, { buffers: [{ uri, byteLength: 36 }] }]) {
          const bytes = makeSyntheticGlb({ asset: { version: '2.0' }, ...resource });
          await expect(loadCharacterFromBytes(bytes, 'external.glb', STARTER_COURIER_CREDIT)).rejects.toThrow(/not self-contained/);
        }
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('warns on duplicate clips, unnamed clips, morph target tracks, and UCX_ helpers', () => {
    const trickyGlb = makeSyntheticGlb({
      asset: { version: '2.0' },
      nodes: [
        { name: 'body', mesh: 0 },
        { name: 'UCX_body', mesh: 0 },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [
        { componentType: 5126, count: 6, type: 'VEC3' },
        { componentType: 5126, count: 2, type: 'SCALAR', max: [1.5] },
      ],
      animations: [
        {
          name: 'dup',
          channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
          samplers: [{ input: 1, output: 0 }],
        },
        {
          name: 'dup',
          channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }],
          samplers: [{ input: 1, output: 0 }],
        },
        {
          channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }],
          samplers: [{ input: 1, output: 0 }],
        },
      ],
    });

    const { report } = inspectGlbBinary(trickyGlb);
    expect(report.blockingErrors).toEqual([]);
    expect(report.collisionHelperCount).toBe(1);
    expect(report.clips[0].hasDuplicateName).toBe(true);
    expect(report.clips[0].validForStateMachine).toBe(false);
    expect(report.clips[1].hasMorphTracks).toBe(true);
    expect(report.clips[2].isUnnamed).toBe(true);
    expect(report.clips[2].name).toBe('clip_2');
    expect(report.clips[2].validForStateMachine).toBe(false);
    expect(report.diagnostics.some((d) => d.id === 'duplicate-clips')).toBe(true);
    expect(report.diagnostics.some((d) => d.id === 'unnamed-clips')).toBe(true);
    expect(report.diagnostics.some((d) => d.id === 'morph-targets')).toBe(true);
    expect(report.diagnostics.some((d) => d.id === 'ucx-helpers')).toBe(true);
  });
});
