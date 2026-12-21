import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  AlertCircle,
  Bone,
  Box,
  CheckCircle2,
  Download,
  FolderOpen,
  Grid3x3,
  Maximize2,
  RotateCcw,
  Triangle,
  Upload,
  X,
} from 'lucide-react';
import {
  CharacterViewport,
  type CharacterViewportHandle,
} from './components/CharacterViewport';
import { ExportPanel } from './components/ExportPanel';
import { InspectorPanel } from './components/InspectorPanel';
import { TimelineBar } from './components/TimelineBar';
import {
  disposeObject3D,
  loadCharacterFromFile,
  loadStarterCourier,
} from './lib/glbLoader';
import {
  buildExportZip,
  createDefaultExportConfig,
  generateSceneToml,
  validateExportConfig,
} from './lib/kardynExport';
import type { ThreeInspectionBundle } from './lib/threeInspector';
import type {
  CameraPreset,
  CameraSnapshot,
  ExportConfig,
  ViewportOptions,
} from './types/character';

interface ToastMessage {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
}

const EMPTY_CONFIG: ExportConfig = {
  sceneName: 'character_showcase',
  entityName: 'character',
  assetFileName: 'character.glb',
  position: [0, 0, 0],
  scale: [1, 1, 1],
  uniformScale: true,
  rotationYDeg: 0,
  selectedClipName: null,
  animationMode: 'direct',
  playing: true,
  looping: true,
  speed: 1,
  includeFloor: true,
  defaultTicks: 120,
  useViewportCamera: false,
  viewportCamera: null,
};

const VIEW_PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'three-quarter', label: '3/4' },
  { id: 'front', label: 'Front' },
  { id: 'side', label: 'Side' },
  { id: 'back', label: 'Back' },
  { id: 'top', label: 'Top' },
];

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export function App() {
  const viewportRef = useRef<CharacterViewportHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bundleRef = useRef<ThreeInspectionBundle | null>(null);
  const dragDepthRef = useRef(0);
  const loadRequestRef = useRef(0);
  const toastIdRef = useRef(1);

  const [bundle, setBundle] = useState<ThreeInspectionBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [exportConfig, setExportConfig] = useState<ExportConfig>(EMPTY_CONFIG);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [viewportOptions, setViewportOptions] = useState<ViewportOptions>({
    showSkeleton: false,
    showBounds: false,
    showGrid: true,
    wireframe: false,
  });

  const [playbackTime, setPlaybackTime] = useState(0);
  const [playbackDuration, setPlaybackDuration] = useState(0);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((kind: ToastMessage['kind'], text: string) => {
    const id = toastIdRef.current++;
    setToast({ id, kind, text });
    window.setTimeout(() => {
      setToast((curr) => (curr && curr.id === id ? null : curr));
    }, 3200);
  }, []);

  const applyLoadedBundle = useCallback((nextBundle: ThreeInspectionBundle) => {
    const previous = bundleRef.current;
    bundleRef.current = nextBundle;
    setBundle(nextBundle);
    setSelectedNodeId(null);
    setLoadError(null);

    const defaults = createDefaultExportConfig(
      nextBundle.asset.fileName,
      nextBundle.asset.bounds,
      nextBundle.asset.clips,
    );
    setExportConfig(defaults);
    setPlaybackTime(0);
    setPlaybackDuration(
      nextBundle.asset.clips.length > 0 ? nextBundle.asset.clips[0].duration : 0,
    );

    if (previous) {
      disposeObject3D(previous.scene);
    }
  }, []);

  const handleLoadStarter = useCallback(async () => {
    const request = ++loadRequestRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const loaded = await loadStarterCourier();
      if (request !== loadRequestRef.current) { disposeObject3D(loaded.scene); return; }
      applyLoadedBundle(loaded);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (request === loadRequestRef.current) setLoadError(message);
    } finally {
      if (request === loadRequestRef.current) setLoading(false);
    }
  }, [applyLoadedBundle]);

  // Boot with the local engine-owned starter rig (courier.glb)
  useEffect(() => {
    let cancelled = false;
    const request = ++loadRequestRef.current;
    (async () => {
      setLoading(true);
      try {
        const loaded = await loadStarterCourier();
        if (cancelled || request !== loadRequestRef.current) {
          disposeObject3D(loaded.scene);
          return;
        }
        applyLoadedBundle(loaded);
      } catch (err) {
        if (!cancelled && request === loadRequestRef.current) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled && request === loadRequestRef.current) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (bundleRef.current) {
        disposeObject3D(bundleRef.current.scene);
        bundleRef.current = null;
      }
    };
  }, [applyLoadedBundle]);

  const handleOpenGlbFile = useCallback(
    async (file: File) => {
      const request = ++loadRequestRef.current;
      setLoading(true);
      try {
        const loaded = await loadCharacterFromFile(file);
        if (request !== loadRequestRef.current) { disposeObject3D(loaded.scene); return; }
        applyLoadedBundle(loaded);
        showToast(
          'success',
          `Loaded ${loaded.asset.fileName} (${loaded.asset.clips.length} clip${loaded.asset.clips.length === 1 ? '' : 's'})`,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (request !== loadRequestRef.current) return;
        setLoadError(message);
        showToast('error', message);
      } finally {
        if (request === loadRequestRef.current) setLoading(false);
      }
    },
    [applyLoadedBundle, showToast],
  );

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void handleOpenGlbFile(file);
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleOpenGlbFile(file);
    }
  };

  const selectedClipIndex = useMemo(() => {
    if (!bundle || exportConfig.selectedClipName === null) return null;
    const found = bundle.asset.clips.find(
      (c) => c.name === exportConfig.selectedClipName,
    );
    return found ? found.index : null;
  }, [bundle, exportConfig.selectedClipName]);

  const handleSelectClip = useCallback((clipName: string | null) => {
    setExportConfig((prev) => {
      const targetClip =
        clipName !== null
          ? bundleRef.current?.asset.clips.find((c) => c.name === clipName) ?? null
          : null;
      const nextMode =
        clipName === null || (prev.animationMode === 'machine' && !targetClip?.validForStateMachine)
          ? 'direct'
          : prev.animationMode;
      return {
        ...prev,
        selectedClipName: clipName,
        animationMode: nextMode,
        playing: clipName !== null,
      };
    });
    setPlaybackTime(0);
  }, []);

  const handleTogglePlay = useCallback(() => {
    if (selectedClipIndex === null || playbackDuration <= 0) return;
    setExportConfig((prev) => {
      if (!prev.playing && !prev.looping && playbackTime >= playbackDuration - 1e-3) {
        viewportRef.current?.seek(0);
      }
      return { ...prev, playing: !prev.playing };
    });
  }, [selectedClipIndex, playbackDuration, playbackTime]);

  const handleSeek = useCallback((seconds: number) => {
    viewportRef.current?.seek(seconds);
  }, []);

  const handleTimeUpdate = useCallback((time: number, duration: number) => {
    setPlaybackTime(time);
    setPlaybackDuration(duration);
  }, []);

  const handlePlaybackEnded = useCallback(() => {
    setExportConfig((prev) => (prev.playing ? { ...prev, playing: false } : prev));
  }, []);

  const handleCameraChange = useCallback((snapshot: CameraSnapshot) => {
    setExportConfig((prev) => ({ ...prev, viewportCamera: snapshot }));
  }, []);

  const validation = useMemo(() => {
    return validateExportConfig(
      exportConfig,
      bundle
        ? {
            bytes: bundle.asset.bytes,
            clips: bundle.asset.clips,
            blockingErrors: bundle.asset.report.blockingErrors,
          }
        : null,
    );
  }, [exportConfig, bundle]);

  const tomlPreview = useMemo(() => {
    if (!bundle) return '';
    return generateSceneToml(
      exportConfig,
      bundle.asset.bounds,
      bundle.asset.clips,
    );
  }, [exportConfig, bundle]);

  const handleExportZip = useCallback(() => {
    if (!bundle) return;
    try {
      const latestCam = viewportRef.current?.getCameraSnapshot() ?? exportConfig.viewportCamera;
      const effectiveConfig: ExportConfig = {
        ...exportConfig,
        viewportCamera: latestCam,
      };

      const pkg = buildExportZip(effectiveConfig, {
        bytes: bundle.asset.bytes,
        bounds: bundle.asset.bounds,
        sourceCredit: bundle.asset.sourceCredit,
        clips: bundle.asset.clips,
        blockingErrors: bundle.asset.report.blockingErrors,
      });

      const blobBytes = new Uint8Array(pkg.zipBytes.byteLength);
      blobBytes.set(pkg.zipBytes);
      const blob = new Blob([blobBytes], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = pkg.archiveFileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      const kb = (pkg.zipBytes.byteLength / 1024).toFixed(1);
      showToast('success', `Exported ${pkg.archiveFileName} (${kb} KB)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast('error', msg);
    }
  }, [bundle, exportConfig, showToast]);

  const handleCopyText = useCallback(
    async (label: string, text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast('info', `Copied ${label}`);
      } catch {
        showToast('error', `Clipboard write unavailable for ${label}`);
      }
    },
    [showToast],
  );

  // Desktop creative-tool keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target) || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        viewportRef.current?.frame('three-quarter');
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        setViewportOptions((prev) => ({ ...prev, showSkeleton: !prev.showSkeleton }));
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        setViewportOptions((prev) => ({ ...prev, showBounds: !prev.showBounds }));
      } else if (e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        setViewportOptions((prev) => ({ ...prev, showGrid: !prev.showGrid }));
      } else if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        setViewportOptions((prev) => ({ ...prev, wireframe: !prev.wireframe }));
      } else if (e.key === '[' || e.key === ',') {
        e.preventDefault();
        if (playbackDuration > 0) {
          viewportRef.current?.seek(Math.max(0, playbackTime - 1 / 60));
        }
      } else if (e.key === ']' || e.key === '.') {
        e.preventDefault();
        if (playbackDuration > 0) {
          viewportRef.current?.seek(Math.min(playbackDuration, playbackTime + 1 / 60));
        }
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        fileInputRef.current?.click();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, playbackDuration, playbackTime]);

  const asset = bundle?.asset ?? null;
  const selectedNode = asset && selectedNodeId ? asset.nodeIndex[selectedNodeId] ?? null : null;

  return (
    <div
      className="studio-shell"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".glb"
        className="sr-only"
        onChange={handleFileInputChange}
      />

      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-lockup">
            <svg
              className="brand-mark"
              viewBox="0 0 24 24"
              width="18"
              height="18"
              aria-hidden="true"
            >
              <path
                d="M12 2.5L20.5 7.25V16.75L12 21.5L3.5 16.75V7.25L12 2.5Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <circle cx="12" cy="9.5" r="2" fill="currentColor" />
              <path
                d="M12 11.5V16.5M8.75 13.25L12 11.75L15.25 13.25"
                stroke="#e6edf3"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            <span className="brand-title">Kardyn Character Studio</span>
          </div>

          {asset && (
            <div className="active-file-pill">
              <span className="mono">{asset.fileName}</span>
              <span className="pill-divider" />
              <span className="pill-sub">
                {asset.report.rigKind === 'skinned'
                  ? `${asset.report.skinJointCount} bones`
                  : asset.report.rigKind === 'articulated'
                    ? `${asset.report.articulatedJointCount} joints`
                    : 'static'}
              </span>
            </div>
          )}
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn-toolbar"
            onClick={() => fileInputRef.current?.click()}
            title="Open local self-contained .glb file (O)"
          >
            <FolderOpen size={14} />
            <span>Open GLB</span>
          </button>

          {(!asset || !asset.sourceCredit.isStarter) && (
            <button
              type="button"
              className="btn-toolbar"
              onClick={() => void handleLoadStarter()}
              title="Reload the bundled Kardyn courier starter rig"
            >
              <RotateCcw size={13} />
              <span>Load Courier</span>
            </button>
          )}

          <button
            type="button"
            className="btn-toolbar btn-toolbar-accent"
            onClick={handleExportZip}
            disabled={!asset || !validation.valid}
            title="Export scene.toml and GLB as a Kardyn v0.12.0 ZIP package"
          >
            <Download size={14} />
            <span>Export ZIP</span>
          </button>
        </div>
      </header>

      <main className="workbench">
        <InspectorPanel
          asset={asset}
          selectedNodeId={selectedNodeId}
          selectedClipName={exportConfig.selectedClipName}
          onSelectNode={setSelectedNodeId}
          onSelectClip={handleSelectClip}
          onCopyText={handleCopyText}
        />

        <section className="stage-column" aria-label="3D character stage">
          <div className="viewport-frame">
            <CharacterViewport
              ref={viewportRef}
              bundle={bundle}
              position={exportConfig.position}
              scale={exportConfig.scale}
              rotationYDeg={exportConfig.rotationYDeg}
              selectedClipIndex={selectedClipIndex}
              playing={exportConfig.playing}
              looping={exportConfig.looping}
              speed={exportConfig.speed}
              selectedNodeId={selectedNodeId}
              options={viewportOptions}
              onTimeUpdate={handleTimeUpdate}
              onPlaybackEnded={handlePlaybackEnded}
              onSelectNode={setSelectedNodeId}
              onCameraChange={handleCameraChange}
            />

            {asset && (
              <div className="hud-top-left mono">
                <span>{asset.report.totalTriangles.toLocaleString()} tris</span>
                <span className="hud-sep">·</span>
                <span>{asset.meshes.length} meshes</span>
                <span className="hud-sep">·</span>
                <span>{asset.clips.length} clips</span>
              </div>
            )}

            <div className="viewport-toolbar" aria-label="Viewport framing and overlay controls">
              <div className="vp-group">
                {VIEW_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="vp-btn"
                    onClick={() => viewportRef.current?.frame(preset.id)}
                    title={`Frame ${preset.label} view`}
                  >
                    {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="vp-btn vp-btn-icon"
                  onClick={() => viewportRef.current?.frame('three-quarter')}
                  title="Reframe character (F)"
                  aria-label="Frame character"
                >
                  <Maximize2 size={13} />
                </button>
              </div>

              <div className="vp-group">
                <button
                  type="button"
                  className={`vp-btn vp-btn-icon ${viewportOptions.showSkeleton ? 'is-active' : ''}`}
                  onClick={() =>
                    setViewportOptions((p) => ({ ...p, showSkeleton: !p.showSkeleton }))
                  }
                  title="Toggle skeleton / rig overlay (S)"
                  aria-label="Toggle skeleton overlay"
                >
                  <Bone size={13} />
                </button>
                <button
                  type="button"
                  className={`vp-btn vp-btn-icon ${viewportOptions.showBounds ? 'is-active' : ''}`}
                  onClick={() =>
                    setViewportOptions((p) => ({ ...p, showBounds: !p.showBounds }))
                  }
                  title="Toggle bounding box (B)"
                  aria-label="Toggle bounding box"
                >
                  <Box size={13} />
                </button>
                <button
                  type="button"
                  className={`vp-btn vp-btn-icon ${viewportOptions.showGrid ? 'is-active' : ''}`}
                  onClick={() =>
                    setViewportOptions((p) => ({ ...p, showGrid: !p.showGrid }))
                  }
                  title="Toggle studio ground grid (G)"
                  aria-label="Toggle ground grid"
                >
                  <Grid3x3 size={13} />
                </button>
                <button
                  type="button"
                  className={`vp-btn vp-btn-icon ${viewportOptions.wireframe ? 'is-active' : ''}`}
                  onClick={() =>
                    setViewportOptions((p) => ({ ...p, wireframe: !p.wireframe }))
                  }
                  title="Toggle wireframe overlay (W)"
                  aria-label="Toggle wireframe"
                >
                  <Triangle size={13} />
                </button>
              </div>
            </div>

            {selectedNode && (
              <div className="hud-selected-node mono">
                <span className="hud-dot" />
                <span>{selectedNode.name}</span>
                <span className="hud-node-kind">{selectedNode.kind}</span>
                <button
                  type="button"
                  className="hud-clear"
                  onClick={() => setSelectedNodeId(null)}
                  aria-label="Clear node selection"
                >
                  <X size={11} />
                </button>
              </div>
            )}

            <div className="hud-bottom-hint">
              Drag orbit · Right-drag pan · Scroll zoom · F frame · S rig · Space play
            </div>

            {loading && (
              <div className="viewport-loading-pill">Loading character asset...</div>
            )}

            {loadError && (
              <div className="error-banner" role="alert">
                <AlertCircle size={15} />
                <span>{loadError}</span>
                <button
                  type="button"
                  className="error-dismiss"
                  onClick={() => setLoadError(null)}
                  aria-label="Dismiss error"
                >
                  <X size={13} />
                </button>
              </div>
            )}
          </div>

          <TimelineBar
            clips={asset?.clips ?? []}
            selectedClipName={exportConfig.selectedClipName}
            playing={exportConfig.playing}
            looping={exportConfig.looping}
            speed={exportConfig.speed}
            currentTime={playbackTime}
            duration={playbackDuration}
            onSelectClip={handleSelectClip}
            onTogglePlay={handleTogglePlay}
            onToggleLoop={() =>
              setExportConfig((prev) => ({ ...prev, looping: !prev.looping }))
            }
            onSpeedChange={(speed) => setExportConfig((prev) => ({ ...prev, speed }))}
            onSeek={handleSeek}
          />
        </section>

        <ExportPanel
          asset={asset}
          config={exportConfig}
          validation={validation}
          tomlPreview={tomlPreview}
          onChange={setExportConfig}
          onSelectClip={handleSelectClip}
          onExportZip={handleExportZip}
          onCopyText={handleCopyText}
        />
      </main>

      <footer className="statusbar">
        <div className="statusbar-left">
          <span className="status-item mono">Target: Kardyn v0.12.0</span>
          <span className="status-sep" />
          <span className="status-item">
            {asset?.sourceCredit.isStarter
              ? `Starter rig: ${asset.sourceCredit.label} (${asset.sourceCredit.origin})`
              : asset
                ? `Local asset: ${asset.fileName}`
                : 'No asset loaded'}
          </span>
        </div>
        <div className="statusbar-right mono">
          <span>Offline · Self-contained GLB</span>
        </div>
      </footer>

      {isDragging && (
        <div className="drop-overlay" aria-live="polite">
          <div className="drop-overlay-card">
            <Upload size={26} className="mint-icon" />
            <div className="drop-overlay-title">Drop self-contained .glb character</div>
            <div className="drop-overlay-sub">
              Inspects meshes, skeleton/joints, and animation clips locally in memory
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status">
          {toast.kind === 'success' && <CheckCircle2 size={14} />}
          {toast.kind === 'error' && <AlertCircle size={14} />}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
