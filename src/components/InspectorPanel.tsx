import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bone,
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Film,
  Folder,
  Info,
  Layers,
  Search,
} from 'lucide-react';
import type {
  ClipMetadata,
  HierarchyNode,
  LoadedCharacterAsset,
} from '../types/character';

type InspectorTab = 'hierarchy' | 'clips' | 'details';
type NodeFilter = 'all' | 'rig' | 'meshes';

interface InspectorPanelProps {
  asset: LoadedCharacterAsset | null;
  selectedNodeId: string | null;
  selectedClipName: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onSelectClip: (clipName: string | null) => void;
  onCopyText: (label: string, text: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(seconds: number): string {
  return `${seconds.toFixed(2)}s`;
}

function nodeMatchesFilter(node: HierarchyNode, filter: NodeFilter, query: string): boolean {
  const q = query.trim().toLowerCase();
  const nameMatch = q.length === 0 || node.name.toLowerCase().includes(q);
  const filterMatch =
    filter === 'all' ||
    (filter === 'rig' && (node.kind === 'bone' || node.kind === 'joint' || node.isAnimated)) ||
    (filter === 'meshes' && (node.kind === 'mesh' || node.kind === 'skinned-mesh'));
  return nameMatch && filterMatch;
}

function subtreeHasMatch(node: HierarchyNode, filter: NodeFilter, query: string): boolean {
  if (nodeMatchesFilter(node, filter, query)) return true;
  return node.children.some((child) => subtreeHasMatch(child, filter, query));
}

function collectExpandableIds(nodes: HierarchyNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: HierarchyNode[]) => {
    for (const n of list) {
      if (n.children.length > 0) {
        ids.push(n.id);
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return ids;
}

function NodeKindIcon({ kind }: { kind: HierarchyNode['kind'] }) {
  switch (kind) {
    case 'bone':
      return <Bone size={13} className="node-icon node-icon-bone" />;
    case 'joint':
      return <Crosshair size={13} className="node-icon node-icon-joint" />;
    case 'skinned-mesh':
      return <Layers size={13} className="node-icon node-icon-skinned" />;
    case 'mesh':
      return <Box size={13} className="node-icon node-icon-mesh" />;
    case 'group':
    default:
      return <Folder size={13} className="node-icon node-icon-group" />;
  }
}

export function InspectorPanel({
  asset,
  selectedNodeId,
  selectedClipName,
  onSelectNode,
  onSelectClip,
  onCopyText,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTab>('hierarchy');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<NodeFilter>('all');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [copiedSocket, setCopiedSocket] = useState(false);

  const selectedNode = asset && selectedNodeId ? asset.nodeIndex[selectedNodeId] ?? null : null;

  const allExpandableIds = useMemo(
    () => (asset ? collectExpandableIds(asset.hierarchy) : []),
    [asset],
  );

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const expandAll = () => setCollapsed({});
  const collapseAll = () => {
    const next: Record<string, boolean> = {};
    for (const id of allExpandableIds) next[id] = true;
    setCollapsed(next);
  };

  const handleCopySocket = (name: string) => {
    onCopyText('Bone / node name', name);
    setCopiedSocket(true);
    window.setTimeout(() => setCopiedSocket(false), 1400);
  };

  const renderTreeNodes = (nodes: HierarchyNode[], depth: number) => {
    return nodes.map((node) => {
      if (!subtreeHasMatch(node, filter, search)) return null;

      const selfMatch = nodeMatchesFilter(node, filter, search);
      const hasChildren = node.children.length > 0;
      const forceOpen = search.trim().length > 0 || filter !== 'all';
      const isCollapsed = !forceOpen && Boolean(collapsed[node.id]);
      const isSelected = node.id === selectedNodeId;
      const isDrivenBySelectedClip =
        selectedClipName !== null && node.animatedByClips.includes(selectedClipName);

      return (
        <div key={node.id} className="tree-branch">
          <div
            className={`tree-row ${isSelected ? 'is-selected' : ''} ${!selfMatch ? 'is-dimmed' : ''}`}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            onClick={() => onSelectNode(isSelected ? null : node.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectNode(isSelected ? null : node.id);
              }
            }}
          >
            {hasChildren ? (
              <button
                type="button"
                className="tree-chevron"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCollapse(node.id);
                }}
                aria-label={isCollapsed ? `Expand ${node.name}` : `Collapse ${node.name}`}
              >
                {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              </button>
            ) : (
              <span className="tree-chevron-spacer" />
            )}
            <NodeKindIcon kind={node.kind} />
            <span className="tree-node-name" title={node.name}>
              {node.name}
            </span>
            <span className="tree-badges">
              {node.isCollisionHelper && <span className="micro-badge badge-amber">UCX</span>}
              {isDrivenBySelectedClip && <span className="micro-badge badge-mint">ANIM</span>}
            </span>
          </div>
          {hasChildren && !isCollapsed && (
            <div className="tree-children">{renderTreeNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });
  };

  const rigKindLabel =
    asset?.report.rigKind === 'skinned'
      ? 'Skinned Skeleton'
      : asset?.report.rigKind === 'articulated'
        ? 'Articulated Nodes'
        : 'Static Mesh';

  return (
    <aside className="dock dock-left" aria-label="Character inspector">
      <div className="dock-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'hierarchy'}
          className={`dock-tab ${tab === 'hierarchy' ? 'is-active' : ''}`}
          onClick={() => setTab('hierarchy')}
        >
          Hierarchy
          {asset && <span className="tab-count">{asset.report.nodeCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'clips'}
          className={`dock-tab ${tab === 'clips' ? 'is-active' : ''}`}
          onClick={() => setTab('clips')}
        >
          Clips
          {asset && <span className="tab-count">{asset.clips.length}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'details'}
          className={`dock-tab ${tab === 'details' ? 'is-active' : ''}`}
          onClick={() => setTab('details')}
        >
          Asset
        </button>
      </div>

      {!asset ? (
        <div className="dock-empty">Drop a .glb character or load the starter rig.</div>
      ) : (
        <>
          {tab === 'hierarchy' && (
            <div className="dock-body hierarchy-body">
              <div className="hierarchy-toolbar">
                <div className="search-field">
                  <Search size={13} className="search-icon" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter bones & nodes..."
                    aria-label="Filter hierarchy nodes"
                  />
                </div>
                <div className="hierarchy-filter-row">
                  <div className="segmented-mini">
                    {(['all', 'rig', 'meshes'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={filter === mode ? 'is-active' : ''}
                        onClick={() => setFilter(mode)}
                      >
                        {mode === 'all' ? 'All' : mode === 'rig' ? 'Rig' : 'Meshes'}
                      </button>
                    ))}
                  </div>
                  <div className="tree-expand-actions">
                    <button type="button" onClick={expandAll} title="Expand all nodes">
                      Expand
                    </button>
                    <button type="button" onClick={collapseAll} title="Collapse all nodes">
                      Collapse
                    </button>
                  </div>
                </div>
              </div>

              <div className="tree-scroll">{renderTreeNodes(asset.hierarchy, 0)}</div>

              {selectedNode && (
                <div className="selected-node-card">
                  <div className="selected-node-header">
                    <div className="selected-node-title">
                      <NodeKindIcon kind={selectedNode.kind} />
                      <span className="mono">{selectedNode.name}</span>
                    </div>
                    {selectedNode.usableAsSocket && (
                      <button
                        type="button"
                        className="btn-ghost-xs"
                        onClick={() => handleCopySocket(selectedNode.name)}
                        title="Copy node name for Kardyn parent_bone socket"
                      >
                        {copiedSocket ? <Check size={11} /> : <Copy size={11} />}
                        <span>parent_bone</span>
                      </button>
                    )}
                  </div>
                  <div className="kv-mini-grid">
                    <span>Type</span>
                    <span className="mono">{selectedNode.kind}</span>
                    <span>Local Pos</span>
                    <span className="mono">
                      {selectedNode.localPosition.map((n) => n.toFixed(2)).join(', ')}
                    </span>
                    <span>Local Rot</span>
                    <span className="mono">
                      {selectedNode.localRotationDeg.map((n) => `${n.toFixed(0)}°`).join(', ')}
                    </span>
                    <span>Clips</span>
                    <span className="mono">
                      {selectedNode.animatedByClips.length > 0
                        ? selectedNode.animatedByClips.join(', ')
                        : 'static'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'clips' && (
            <div className="dock-body scroll-body">
              <div className="section-caption">Select a clip to preview pose and include in export</div>
              <div className="clip-list">
                <button
                  type="button"
                  className={`clip-row ${selectedClipName === null ? 'is-selected' : ''}`}
                  onClick={() => onSelectClip(null)}
                >
                  <div className="clip-row-main">
                    <Film size={13} className="clip-icon muted" />
                    <span className="clip-name">None (Rest Pose)</span>
                  </div>
                  <div className="clip-row-meta mono">Bind / Static</div>
                </button>

                {asset.clips.length === 0 ? (
                  <div className="inline-note">
                    This GLB has no animation clips. It previews in rest pose and exports as a static 3D mesh entity.
                  </div>
                ) : (
                  asset.clips.map((clip: ClipMetadata) => {
                    const isSelected = clip.name === selectedClipName;
                    const ticks = Math.max(1, Math.round(clip.duration * 60));
                    return (
                      <button
                        key={`${clip.index}-${clip.name}`}
                        type="button"
                        className={`clip-row ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => onSelectClip(clip.name)}
                      >
                        <div className="clip-row-main">
                          <Film size={13} className={`clip-icon ${isSelected ? 'mint' : ''}`} />
                          <span className="clip-name mono">{clip.name}</span>
                          {(clip.hasDuplicateName || clip.isUnnamed) && (
                            <AlertTriangle
                              size={12}
                              className="icon-amber"
                              aria-label="Clip naming warning"
                            />
                          )}
                        </div>
                        <div className="clip-row-meta mono">
                          <span>{formatDuration(clip.duration)}</span>
                          <span className="meta-dot">·</span>
                          <span>{ticks}t</span>
                          <span className="meta-dot">·</span>
                          <span>{clip.channelCount} ch</span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {tab === 'details' && (
            <div className="dock-body scroll-body">
              <section className="inspector-section">
                <h3 className="section-heading">Mesh & Rig Summary</h3>
                <div className="stat-grid">
                  <div className="stat-tile">
                    <span className="stat-label">Rig Type</span>
                    <span className="stat-value">{rigKindLabel}</span>
                  </div>
                  <div className="stat-tile">
                    <span className="stat-label">File Size</span>
                    <span className="stat-value mono">{formatBytes(asset.report.byteLength)}</span>
                  </div>
                  <div className="stat-tile">
                    <span className="stat-label">Triangles</span>
                    <span className="stat-value mono">{asset.report.totalTriangles.toLocaleString()}</span>
                  </div>
                  <div className="stat-tile">
                    <span className="stat-label">Vertices</span>
                    <span className="stat-value mono">{asset.report.totalVertices.toLocaleString()}</span>
                  </div>
                  <div className="stat-tile">
                    <span className="stat-label">Meshes</span>
                    <span className="stat-value mono">{asset.meshes.length}</span>
                  </div>
                  <div className="stat-tile">
                    <span className="stat-label">Joints / Nodes</span>
                    <span className="stat-value mono">
                      {asset.report.skinJointCount > 0
                        ? `${asset.report.skinJointCount} bones`
                        : `${asset.report.articulatedJointCount} / ${asset.report.nodeCount}`}
                    </span>
                  </div>
                </div>
                <div className="bounds-summary mono">
                  <span>Bounds (m):</span>
                  <span>
                    {asset.bounds.size[0].toFixed(2)}W × {asset.bounds.size[1].toFixed(2)}H ×{' '}
                    {asset.bounds.size[2].toFixed(2)}D
                  </span>
                </div>
              </section>

              <section className="inspector-section">
                <h3 className="section-heading">Kardyn v0.12.0 Checks</h3>
                <div className="diag-list">
                  {asset.report.diagnostics.map((d) => (
                    <div key={d.id} className={`diag-item diag-${d.severity}`}>
                      <span className="diag-icon">
                        {d.severity === 'ok' && <CheckCircle2 size={13} />}
                        {d.severity === 'info' && <Info size={13} />}
                        {d.severity === 'warning' && <AlertTriangle size={13} />}
                        {d.severity === 'error' && <AlertCircle size={13} />}
                      </span>
                      <div className="diag-text">
                        <div className="diag-title">{d.title}</div>
                        <div className="diag-detail">{d.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="inspector-section">
                <h3 className="section-heading">Materials ({asset.report.materials.length})</h3>
                {asset.report.materials.length === 0 ? (
                  <div className="inline-note">Default glTF material</div>
                ) : (
                  <div className="material-list">
                    {asset.report.materials.map((mat) => (
                      <div key={`${mat.index}-${mat.name}`} className="material-row">
                        <span
                          className="color-swatch"
                          style={{ backgroundColor: mat.baseColorHex }}
                          title={mat.baseColorHex}
                        />
                        <div className="material-info">
                          <div className="material-name mono">{mat.name}</div>
                          <div className="material-sub mono">
                            {mat.alphaMode.toLowerCase()} · M {mat.metallicFactor.toFixed(2)} · R{' '}
                            {mat.roughnessFactor.toFixed(2)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="inspector-section">
                <h3 className="section-heading">Meshes ({asset.meshes.length})</h3>
                <div className="mesh-list">
                  {asset.meshes.map((m) => (
                    <div key={`${m.index}-${m.name}`} className="mesh-row">
                      <span className="mesh-name mono" title={m.name}>
                        {m.name}
                      </span>
                      <span className="mesh-meta mono">
                        {m.skinned ? 'skin · ' : ''}
                        {m.triangles.toLocaleString()} tri
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="inspector-section">
                <h3 className="section-heading">Source Credit</h3>
                <div className="source-credit-card">
                  <div className="source-credit-title mono">{asset.sourceCredit.label}</div>
                  <div className="source-credit-origin">{asset.sourceCredit.origin}</div>
                  <div className="source-credit-note">{asset.sourceCredit.note}</div>
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
