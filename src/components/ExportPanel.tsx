import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownToLine,
  Check,
  Code2,
  Copy,
  Download,
  Lock,
  Package,
  RotateCcw,
  Unlock,
  Wand2,
} from 'lucide-react';
import type {
  ExportConfig,
  LoadedCharacterAsset,
  ValidationResult,
} from '../types/character';
import {
  sanitizeAssetFileName,
  sanitizeIdentifier,
} from '../lib/kardynExport';

interface ExportPanelProps {
  asset: LoadedCharacterAsset | null;
  config: ExportConfig;
  validation: ValidationResult;
  tomlPreview: string;
  onChange: (updater: (prev: ExportConfig) => ExportConfig) => void;
  onSelectClip: (clipName: string | null) => void;
  onExportZip: () => void;
  onCopyText: (label: string, text: string) => void;
}

interface NumericInputProps {
  value: number;
  step?: number;
  min?: number;
  max?: number;
  className?: string;
  onCommit: (next: number) => void;
}

function NumericInput({ value, step, min, max, className, onCommit }: NumericInputProps) {
  const [draft, setDraft] = useState(() => String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  return (
    <input
      type="number"
      step={step}
      min={min}
      max={max}
      className={className}
      value={focused ? draft : String(value)}
      onFocus={() => {
        setFocused(true);
        setDraft(String(value));
      }}
      onBlur={() => {
        setFocused(false);
        const parsed = Number(draft);
        if (draft.trim() !== '' && Number.isFinite(parsed)) {
          onCommit(parsed);
          setDraft(String(parsed));
        } else {
          setDraft(String(value));
        }
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = Number(raw);
        if (raw.trim() !== '' && Number.isFinite(parsed)) {
          onCommit(parsed);
        }
      }}
    />
  );
}

export function ExportPanel({
  asset,
  config,
  validation,
  tomlPreview,
  onChange,
  onSelectClip,
  onExportZip,
  onCopyText,
}: ExportPanelProps) {
  const [showToml, setShowToml] = useState(false);
  const [copiedToml, setCopiedToml] = useState(false);

  const selectedClip =
    asset && config.selectedClipName !== null
      ? asset.clips.find((c) => c.name === config.selectedClipName) ?? null
      : null;

  const setPositionAxis = (axis: 0 | 1 | 2, value: number) => {
    onChange((prev) => {
      const next: [number, number, number] = [...prev.position];
      next[axis] = value;
      return { ...prev, position: next };
    });
  };

  const setScaleAxis = (axis: 0 | 1 | 2, value: number) => {
    onChange((prev) => {
      if (prev.uniformScale) {
        return { ...prev, scale: [value, value, value] };
      }
      const next: [number, number, number] = [...prev.scale];
      next[axis] = value;
      return { ...prev, scale: next };
    });
  };

  const groundCharacter = () => {
    if (!asset) return;
    onChange((prev) => {
      const sy = Number.isFinite(prev.scale[1]) && prev.scale[1] > 0 ? prev.scale[1] : 1;
      const groundedY = Number((-asset.bounds.min[1] * sy).toFixed(4));
      return {
        ...prev,
        position: [prev.position[0], Math.abs(groundedY) < 1e-4 ? 0 : groundedY, prev.position[2]],
      };
    });
  };

  const resetTransform = () => {
    if (!asset) return;
    const groundedY = asset.bounds.min[1] < -0.01 ? Number((-asset.bounds.min[1]).toFixed(4)) : 0;
    onChange((prev) => ({
      ...prev,
      position: [0, groundedY, 0],
      scale: [1, 1, 1],
      rotationYDeg: 0,
    }));
  };

  const sanitizeAllNames = () => {
    onChange((prev) => {
      const safeEntity = sanitizeIdentifier(prev.entityName, 'character');
      const finalEntity = prev.includeFloor && safeEntity === 'floor' ? 'character' : safeEntity;
      return {
        ...prev,
        sceneName: sanitizeIdentifier(prev.sceneName, 'character_showcase'),
        entityName: finalEntity,
        assetFileName: sanitizeAssetFileName(prev.assetFileName, finalEntity),
      };
    });
  };

  const handleCopyToml = () => {
    onCopyText('scene.toml', tomlPreview);
    setCopiedToml(true);
    window.setTimeout(() => setCopiedToml(false), 1400);
  };

  return (
    <aside className="dock dock-right" aria-label="Kardyn export configuration">
      <div className="dock-header">
        <div className="dock-header-title">
          <Package size={14} className="mint-icon" />
          <span>Kardyn Export</span>
        </div>
        <span className="version-pill mono">v0.12.0</span>
      </div>

      <div className="dock-body scroll-body export-body">
        <section className="export-section">
          <div className="section-row-head">
            <h3 className="section-heading">Names & Archive</h3>
            <button
              type="button"
              className="btn-ghost-xs"
              onClick={sanitizeAllNames}
              title="Normalize scene, entity, and asset file names to Kardyn-safe identifiers"
            >
              <Wand2 size={11} />
              <span>Sanitize</span>
            </button>
          </div>

          <div className="field-stack">
            <label className="field-label">
              <span>Scene Name</span>
              <input
                type="text"
                className="text-input mono"
                value={config.sceneName}
                onChange={(e) => onChange((prev) => ({ ...prev, sceneName: e.target.value }))}
                placeholder="courier_showcase"
              />
            </label>

            <label className="field-label">
              <span>Entity Name</span>
              <input
                type="text"
                className="text-input mono"
                value={config.entityName}
                onChange={(e) => onChange((prev) => ({ ...prev, entityName: e.target.value }))}
                placeholder="courier"
              />
            </label>

            <label className="field-label">
              <span>GLB Asset Filename</span>
              <div className="prefixed-input">
                <span className="input-prefix mono">assets/</span>
                <input
                  type="text"
                  className="text-input mono"
                  value={config.assetFileName}
                  onChange={(e) =>
                    onChange((prev) => ({ ...prev, assetFileName: e.target.value }))
                  }
                  placeholder="courier.glb"
                />
              </div>
            </label>
          </div>
        </section>

        <section className="export-section">
          <div className="section-row-head">
            <h3 className="section-heading">Transform</h3>
            <div className="inline-actions">
              <button
                type="button"
                className="btn-ghost-xs"
                onClick={groundCharacter}
                disabled={!asset}
                title="Place character feet on Y = 0"
              >
                <ArrowDownToLine size={11} />
                <span>Ground</span>
              </button>
              <button
                type="button"
                className="btn-ghost-xs"
                onClick={resetTransform}
                disabled={!asset}
                title="Reset position, scale, and yaw"
              >
                <RotateCcw size={11} />
              </button>
            </div>
          </div>

          <div className="field-stack">
            <div className="field-label">
              <span>Position (m)</span>
              <div className="vec3-grid">
                {(['X', 'Y', 'Z'] as const).map((axisLabel, i) => (
                  <label key={axisLabel} className="axis-input">
                    <span className={`axis-tag axis-${axisLabel.toLowerCase()}`}>{axisLabel}</span>
                    <NumericInput
                      step={0.05}
                      className="mono"
                      value={config.position[i]}
                      onCommit={(next) => setPositionAxis(i as 0 | 1 | 2, next)}
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="field-label">
              <div className="label-row">
                <span>Scale</span>
                <div className="inline-actions">
                  {[0.5, 1, 2].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className="chip-btn mono"
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          scale: [preset, preset, preset],
                        }))
                      }
                    >
                      {preset}×
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`chip-btn ${config.uniformScale ? 'is-active' : ''}`}
                    onClick={() =>
                      onChange((prev) => ({
                        ...prev,
                        uniformScale: !prev.uniformScale,
                        scale: !prev.uniformScale
                          ? [prev.scale[0], prev.scale[0], prev.scale[0]]
                          : prev.scale,
                      }))
                    }
                    title={config.uniformScale ? 'Uniform scale locked' : 'Unlock non-uniform scale'}
                  >
                    {config.uniformScale ? <Lock size={11} /> : <Unlock size={11} />}
                  </button>
                </div>
              </div>
              <div className="vec3-grid">
                {(['X', 'Y', 'Z'] as const).map((axisLabel, i) => (
                  <label key={axisLabel} className="axis-input">
                    <span className={`axis-tag axis-${axisLabel.toLowerCase()}`}>{axisLabel}</span>
                    <NumericInput
                      step={0.05}
                      min={0.01}
                      className="mono"
                      value={config.scale[i]}
                      onCommit={(next) => setScaleAxis(i as 0 | 1 | 2, next)}
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="field-label">
              <div className="label-row">
                <span>Yaw Rotation (°)</span>
                <span className="mono muted-val">{config.rotationYDeg.toFixed(0)}°</span>
              </div>
              <div className="yaw-row">
                <input
                  type="range"
                  className="compact-slider"
                  min={-180}
                  max={180}
                  step={1}
                  value={config.rotationYDeg}
                  onChange={(e) =>
                    onChange((prev) => ({ ...prev, rotationYDeg: Number(e.target.value) }))
                  }
                />
                <NumericInput
                  className="text-input mono yaw-number"
                  step={5}
                  value={config.rotationYDeg}
                  onCommit={(next) =>
                    onChange((prev) => ({
                      ...prev,
                      rotationYDeg: next,
                    }))
                  }
                />
              </div>
            </div>
          </div>
        </section>

        <section className="export-section">
          <h3 className="section-heading">Animation Export</h3>
          <div className="field-stack">
            <label className="field-label">
              <span>Exported Clip</span>
              <select
                className="select-input mono"
                value={config.selectedClipName ?? ''}
                onChange={(e) => onSelectClip(e.target.value || null)}
                disabled={!asset || asset.clips.length === 0}
              >
                <option value="">None (Rest Pose)</option>
                {asset?.clips.map((c) => (
                  <option key={`${c.index}-${c.name}`} value={c.name}>
                    {c.name} ({c.duration.toFixed(2)}s)
                  </option>
                ))}
              </select>
            </label>

            {selectedClip && (
              <>
                <div className="field-label">
                  <span>TOML Animation Block</span>
                  <div className="segmented-control">
                    <button
                      type="button"
                      className={config.animationMode === 'direct' ? 'is-active' : ''}
                      onClick={() => onChange((prev) => ({ ...prev, animationMode: 'direct' }))}
                    >
                      Direct Clip
                    </button>
                    <button
                      type="button"
                      className={config.animationMode === 'machine' ? 'is-active' : ''}
                      disabled={!selectedClip.validForStateMachine}
                      title={
                        selectedClip.validForStateMachine
                          ? 'Emit [entities.animation.machine] (binds and validates clip in Kardyn runtime)'
                          : 'Requires a unique non-empty clip name with transform channels'
                      }
                      onClick={() => onChange((prev) => ({ ...prev, animationMode: 'machine' }))}
                    >
                      State Machine
                    </button>
                  </div>
                </div>

                <div className="toggle-row-grid">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={config.playing}
                      onChange={(e) =>
                        onChange((prev) => ({ ...prev, playing: e.target.checked }))
                      }
                    />
                    <span>Playing</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={config.looping}
                      onChange={(e) =>
                        onChange((prev) => ({ ...prev, looping: e.target.checked }))
                      }
                    />
                    <span>Looping</span>
                  </label>
                </div>

                <label className="field-label">
                  <span>Playback Speed</span>
                  <NumericInput
                    className="text-input mono"
                    step={0.1}
                    min={config.animationMode === 'machine' ? 0.05 : 0}
                    value={config.speed}
                    onCommit={(next) =>
                      onChange((prev) => ({
                        ...prev,
                        speed: next,
                      }))
                    }
                  />
                </label>
              </>
            )}
          </div>
        </section>

        <section className="export-section">
          <h3 className="section-heading">Stage & Camera</h3>
          <div className="field-stack">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={config.includeFloor}
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, includeFloor: e.target.checked }))
                }
              />
              <span>Include studio floor plane</span>
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={config.useViewportCamera}
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, useViewportCamera: e.target.checked }))
                }
              />
              <span>Use current viewport camera angle</span>
            </label>
            <label className="field-label inline-field">
              <span>Test Ticks (60 Hz)</span>
              <NumericInput
                className="text-input mono ticks-input"
                min={1}
                max={36000}
                step={30}
                value={config.defaultTicks}
                onCommit={(next) =>
                  onChange((prev) => ({
                    ...prev,
                    defaultTicks: Math.round(next),
                  }))
                }
              />
            </label>
          </div>
        </section>

        <section className="export-section">
          <div className="section-row-head">
            <button
              type="button"
              className="section-collapse-btn"
              onClick={() => setShowToml((v) => !v)}
            >
              <Code2 size={12} />
              <span>scene.toml Preview</span>
            </button>
            <button
              type="button"
              className="btn-ghost-xs"
              onClick={handleCopyToml}
              disabled={!asset || !validation.valid}
            >
              {copiedToml ? <Check size={11} /> : <Copy size={11} />}
              <span>Copy</span>
            </button>
          </div>

          <div className="archive-manifest mono">
            <span>scene.toml</span>
            <span>assets/{config.assetFileName || 'character.glb'}</span>
          </div>

          {showToml && <pre className="toml-preview mono">{tomlPreview}</pre>}
        </section>

        {validation.errors.length > 0 && (
          <div className="validation-box validation-error" role="alert">
            {validation.errors.map((err, idx) => (
              <div key={idx} className="validation-line">
                <AlertCircle size={13} />
                <span>{err}</span>
              </div>
            ))}
          </div>
        )}

        {validation.warnings.length > 0 && (
          <div className="validation-box validation-warning">
            {validation.warnings.map((warn, idx) => (
              <div key={idx} className="validation-line">
                <AlertTriangle size={13} />
                <span>{warn}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="dock-footer">
        <button
          type="button"
          className="btn-export-primary"
          onClick={onExportZip}
          disabled={!asset || !validation.valid}
        >
          <Download size={14} />
          <span>Export {config.sceneName.trim() || 'scene'}.zip</span>
        </button>
      </div>
    </aside>
  );
}
