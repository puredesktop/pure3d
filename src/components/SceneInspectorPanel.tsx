import { useCallback, useEffect, useRef, useState } from 'react'
import {
  SidebarSectionLabel,
  ToolbarControl,
} from '@purescience/platform-ui/components/common/containers/AppChrome'
import {
  AlertTriangle,
  Box,
  CircleCheck,
  ChevronDown,
  ChevronRight,
  Eye,
  FileUp,
  Folder,
  Import,
  Layers,
  OctagonX,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import {
  SceneInspectionError,
  assertInspectFileSize,
  formatBytes,
  inspectAssetFile,
  type InspectedNode,
  type SceneInspectionIssue,
  type SceneInspectionReport,
} from '../lib/sceneInspector'
import { importModel } from '../lib/importModel'
import type { SceneStore } from '../lib/SceneStore'
import type { ViewportAPI } from './SceneViewport'
import { useSceneState } from '../hooks/useSceneState'

const LIVE_INSPECT_STATE = ['scene'] as const

export interface PendingInspectedFile {
  name: string
  data: ArrayBuffer | string
}

export function SceneInspectorPanel({
  store,
  viewport,
  pendingFile,
  onClearPendingFile,
  run,
}: {
  store: SceneStore
  viewport: React.RefObject<ViewportAPI | null>
  pendingFile?: PendingInspectedFile | null
  onClearPendingFile?: () => void
  run: (action: () => unknown) => void
}) {
  const { scene } = useSceneState(store, LIVE_INSPECT_STATE)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [sourceMode, setSourceMode] = useState<'live' | 'file'>('live')
  const [report, setReport] = useState<SceneInspectionReport | null>(null)
  const [loadedPayload, setLoadedPayload] = useState<PendingInspectedFile | null>(null)
  const [errorState, setErrorState] = useState<{
    message: string
    action: string
  } | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [loadingViewport, setLoadingViewport] = useState(false)
  const [previewActive, setPreviewActive] = useState(false)

  const refreshLive = useCallback(() => {
    setErrorState(null)
    setSourceMode('live')
    const live = viewport.current?.inspectLiveScene?.() ?? null
    setReport(live)
    setPreviewActive(viewport.current?.hasGltfPreview?.() ?? false)
  }, [viewport])

  const inspectFilePayload = useCallback((payload: PendingInspectedFile) => {
    setSourceMode('file')
    setLoadedPayload(payload)
    setErrorState(null)
    try {
      const parsed = inspectAssetFile(payload.name, payload.data)
      setReport(parsed)
    } catch (err) {
      setReport(null)
      if (err instanceof SceneInspectionError) {
        setErrorState({ message: err.message, action: err.action })
      } else {
        setErrorState({
          message: err instanceof Error ? err.message : String(err),
          action: 'Try a valid .glb, .gltf, .usdz, or .usda file.',
        })
      }
    }
  }, [])

  // Refresh active scene telemetry when in live mode and scene updates
  useEffect(() => {
    if (sourceMode === 'live') {
      refreshLive()
    }
  }, [scene, sourceMode, refreshLive])

  // Inspect externally dropped file (e.g., dropped onto viewport)
  useEffect(() => {
    if (!pendingFile) return
    inspectFilePayload(pendingFile)
    onClearPendingFile?.()
  }, [pendingFile, inspectFilePayload, onClearPendingFile])

  const handleBrowserFile = async (file: File) => {
    try {
      assertInspectFileSize(file.name, file.size)
    } catch (err) {
      setSourceMode('file')
      setReport(null)
      setLoadedPayload(null)
      if (err instanceof SceneInspectionError) {
        setErrorState({ message: err.message, action: err.action })
      } else {
        setErrorState({
          message: err instanceof Error ? err.message : String(err),
          action: 'Choose a smaller supported file.',
        })
      }
      return
    }
    const lower = file.name.toLowerCase()
    const isText = lower.endsWith('.gltf') || lower.endsWith('.usda')
    const data = isText ? await file.text() : await file.arrayBuffer()
    inspectFilePayload({ name: file.name, data })
  }

  const handleLoadIntoViewport = () => {
    if (!loadedPayload || !viewport.current?.loadGltfPreview) return
    setLoadingViewport(true)
    setErrorState(null)
    void viewport.current
      .loadGltfPreview(loadedPayload.data, loadedPayload.name)
      .then(() => {
        setPreviewActive(true)
      })
      .catch(err => {
        setErrorState({
          message: err instanceof Error ? err.message : String(err),
          action: 'Ensure the .glb/.gltf is self-contained with valid geometry and textures.',
        })
      })
      .finally(() => {
        setLoadingViewport(false)
      })
  }

  const handleImportEditable = () => {
    if (!loadedPayload) return
    const ext = loadedPayload.name.split('.').pop()?.toLowerCase() ?? ''
    if (ext !== 'glb' && ext !== 'gltf') return
    run(async () => {
      const epoch = store.getDocumentEpoch()
      const objects = await importModel(loadedPayload.data, ext, loadedPayload.name)
      if (store.getDocumentEpoch() !== epoch) {
        throw new Error('The scene changed while preparing this asset; nothing was applied')
      }
      store.edit([
        ...objects.textureAssets.map(asset => ({
          op: 'addTextureAsset' as const,
          asset,
        })),
        ...objects.map(object => ({ op: 'add' as const, object })),
      ])
      store.workspace({ selectedId: objects[0]!.id })
      refreshLive()
    })
  }

  const handleClearPreview = () => {
    viewport.current?.clearGltfPreview?.()
    setPreviewActive(false)
    if (sourceMode === 'live') refreshLive()
  }

  const ext = loadedPayload?.name.split('.').pop()?.toLowerCase() ?? ''
  const isGltfFile = sourceMode === 'file' && (ext === 'glb' || ext === 'gltf')

  return (
    <div className="quick-inspector">
      <div className="qi-source-bar" role="tablist" aria-label="Inspection source">
        <button
          type="button"
          role="tab"
          aria-selected={sourceMode === 'live'}
          className="qi-source-tab"
          onClick={refreshLive}
        >
          Active Scene
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sourceMode === 'file'}
          className="qi-source-tab"
          onClick={() => {
            if (loadedPayload) inspectFilePayload(loadedPayload)
            else fileInputRef.current?.click()
          }}
        >
          Asset File
        </button>
        <ToolbarControl
          type="button"
          aria-label="Refresh scene telemetry"
          title="Refresh telemetry"
          onClick={() =>
            sourceMode === 'live'
              ? refreshLive()
              : loadedPayload && inspectFilePayload(loadedPayload)
          }
        >
          <RefreshCw size={13} />
        </ToolbarControl>
      </div>

      <div
        className={`qi-dropzone${dragOver ? ' is-dragover' : ''}`}
        onDragOver={e => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={e => {
          // Crossing the zone's own text and button is not leaving it, so the highlight holds still.
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
          setDragOver(false)
        }}
        onDrop={e => {
          e.preventDefault()
          setDragOver(false)
          const file = e.dataTransfer.files?.[0]
          if (file) void handleBrowserFile(file)
        }}
      >
        <FileUp size={16} aria-hidden="true" />
        <div className="qi-dropzone-copy">
          <strong>Inspect glTF / GLB / USDZ</strong>
          <span>Drop a file or pick locally for instant telemetry</span>
        </div>
        <button
          type="button"
          className="qi-pick-btn"
          onClick={() => fileInputRef.current?.click()}
        >
          Choose file
        </button>
        <input
          ref={fileInputRef}
          hidden
          type="file"
          accept=".glb,.gltf,.usdz,.usda"
          aria-label="Inspect glTF or USDZ file"
          onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void handleBrowserFile(file)
          }}
        />
      </div>

      {previewActive && (
        <div className="qi-preview-banner">
          <span>glTF preview showing in the viewport</span>
          <button
            type="button"
            className="qi-inline-action"
            onClick={handleClearPreview}
          >
            <Trash2 size={12} aria-hidden="true" />
            <span>Clear</span>
          </button>
        </div>
      )}

      {errorState && (
        <div className="qi-issue-card is-error" role="alert">
          <div className="qi-issue-head">
            <AlertTriangle size={14} aria-hidden="true" />
            <strong>Inspection failed</strong>
          </div>
          <p className="qi-issue-msg">{errorState.message}</p>
          <p className="qi-issue-action">{errorState.action}</p>
          <div className="qi-issue-buttons">
            <button
              type="button"
              className="qi-inline-action"
              onClick={() => fileInputRef.current?.click()}
            >
              Choose another file
            </button>
            <button
              type="button"
              className="qi-inline-action"
              onClick={refreshLive}
            >
              Inspect active scene
            </button>
          </div>
        </div>
      )}

      {report && (
        <div className="qi-report">
          <div className="qi-summary-card">
            <div className="qi-summary-title">
              <strong title={report.sourceName}>{report.sourceName}</strong>
              <span className="qi-format-badge">{report.format}</span>
            </div>
            <div className="qi-summary-meta">
              <span>{formatBytes(report.fileSizeBytes)}</span>
              {report.version && <span>v{report.version.replace(/^v/i, '')}</span>}
              {report.generator && (
                <span className="qi-generator" title={report.generator}>
                  {report.generator}
                </span>
              )}
            </div>
            {isGltfFile && (
              <div className="qi-load-actions">
                <button
                  type="button"
                  className="qi-primary-btn"
                  disabled={!report.canLoadIntoViewport || loadingViewport}
                  onClick={handleLoadIntoViewport}
                >
                  <Eye size={13} aria-hidden="true" />
                  <span>{loadingViewport ? 'Loading…' : 'Load into Viewport'}</span>
                </button>
                {report.canLoadIntoViewport && report.animationCount === 0 && (
                  <button
                    type="button"
                    className="qi-secondary-btn"
                    onClick={handleImportEditable}
                  >
                    <Import size={13} aria-hidden="true" />
                    <span>Import Editable</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {report.issues.length > 0 ? (
            <section className="qi-section qi-issues" aria-label="Flagged issues">
              <p className="qi-issues-summary">
                {issueSummary(report.issues)}
              </p>
              {sortIssues(report.issues).map((issue, idx) => (
                <div
                  key={`${issue.code}-${idx}`}
                  className={`qi-issue-card ${issue.severity === 'error' ? 'is-error' : 'is-warning'}`}
                  role={issue.severity === 'error' ? 'alert' : 'status'}
                >
                  <div className="qi-issue-head">
                    {issue.severity === 'error' ? (
                      <OctagonX size={13} aria-hidden="true" />
                    ) : (
                      <AlertTriangle size={13} aria-hidden="true" />
                    )}
                    <strong>{issue.severity === 'error' ? 'Blocker' : 'Warning'}</strong>
                  </div>
                  <p className="qi-issue-msg">{issue.message}</p>
                  {issue.action && (
                    <p className="qi-issue-action">
                      <span className="qi-issue-fix">Fix</span>
                      <span>{issue.action}</span>
                    </p>
                  )}
                </div>
              ))}
            </section>
          ) : (
            <p className="qi-issues-clear" role="status">
              <CircleCheck size={13} aria-hidden="true" />
              <span>No issues found</span>
            </p>
          )}

          <div className="qi-stats-grid" aria-label="Scene telemetry counts">
            <StatCell label="Meshes" value={report.meshCount} />
            <StatCell label="Vertices" value={report.vertexCount} />
            <StatCell label="Triangles" value={report.triangleCount} />
            <StatCell label="Materials" value={report.materialCount} />
            <StatCell label="Textures" value={report.textureCount} />
            <StatCell label="Animations" value={report.animationCount} />
          </div>

          {report.bounds && (
            <section className="qi-section">
              <SidebarSectionLabel>Bounding Box</SidebarSectionLabel>
              <div className="qi-bounds-grid">
                <div>
                  <span className="qi-bounds-k">Size (m)</span>
                  <span className="qi-bounds-v">
                    {report.bounds.size[0]} × {report.bounds.size[1]} × {report.bounds.size[2]}
                  </span>
                </div>
                <div>
                  <span className="qi-bounds-k">Min</span>
                  <span className="qi-bounds-v">
                    ({report.bounds.min.join(', ')})
                  </span>
                </div>
                <div>
                  <span className="qi-bounds-k">Max</span>
                  <span className="qi-bounds-v">
                    ({report.bounds.max.join(', ')})
                  </span>
                </div>
              </div>
            </section>
          )}

          {report.materials.length > 0 && (
            <section className="qi-section">
              <SidebarSectionLabel>
                Materials ({report.materials.length})
              </SidebarSectionLabel>
              <ul className="qi-material-list">
                {report.materials.map(mat => (
                  <li key={`${mat.index}-${mat.name}`} className="qi-material-row">
                    <span
                      className="qi-swatch"
                      style={{ backgroundColor: mat.baseColor }}
                      title={mat.baseColor}
                    />
                    <div className="qi-material-body">
                      <span className="qi-material-name" title={mat.name}>
                        {mat.name}
                      </span>
                      <span className="qi-material-pbr">
                        {mat.baseColor}
                        {mat.metallic !== null && ` · M ${mat.metallic}`}
                        {mat.roughness !== null && ` · R ${mat.roughness}`}
                        {mat.textures.length > 0 && ` · ${mat.textures.join(', ')}`}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {report.assets.length > 0 && (
            <section className="qi-section">
              <SidebarSectionLabel>
                Asset Inventory ({report.assets.length})
              </SidebarSectionLabel>
              <ul className="qi-asset-list">
                {report.assets.slice(0, 60).map((asset, idx) => (
                  <li key={`${asset.path}-${idx}`} className="qi-asset-row">
                    <span className="qi-asset-path" title={asset.path}>
                      {asset.path}
                    </span>
                    <span className="qi-asset-meta">
                      {asset.kind}
                      {asset.size > 0 ? ` · ${formatBytes(asset.size)}` : ''}
                      {asset.compressionMethod !== 0 ? ' · compressed' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="qi-section">
            <SidebarSectionLabel>Scene Graph</SidebarSectionLabel>
            {report.hierarchy.length > 0 ? (
              <div className="qi-tree" role="tree" aria-label="Scene graph hierarchy">
                {report.hierarchy.map(node => (
                  <HierarchyNodeRow key={node.id} node={node} depth={0} />
                ))}
              </div>
            ) : (
              <p className="muted">No scene graph nodes found.</p>
            )}
          </section>

          {report.notes.length > 0 && (
            <section className="qi-section">
              <SidebarSectionLabel>Notes</SidebarSectionLabel>
              <ul className="qi-notes-list">
                {report.notes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  )
}

// Blockers first, so what stops a load is read before what only needs care.
function sortIssues(issues: SceneInspectionIssue[]): SceneInspectionIssue[] {
  return [...issues].sort(
    (a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'),
  )
}

function issueSummary(issues: SceneInspectionIssue[]): string {
  const blockers = issues.filter(issue => issue.severity === 'error').length
  const warnings = issues.length - blockers
  const parts: string[] = []
  if (blockers) parts.push(`${blockers} ${blockers === 1 ? 'blocker' : 'blockers'}`)
  if (warnings) parts.push(`${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`)
  return parts.join(' · ')
}

function StatCell({ label, value }: { label: string; value: number }) {
  return (
    <div className="qi-stat">
      <span className="qi-stat-value">{value.toLocaleString()}</span>
      <span className="qi-stat-label">{label}</span>
    </div>
  )
}

function HierarchyNodeRow({
  node,
  depth,
}: {
  node: InspectedNode
  depth: number
}) {
  const [expanded, setExpanded] = useState(depth < 2)
  const hasChildren = node.children.length > 0
  // Indent stops growing past eight levels, so a deep graph never pushes a narrow panel sideways.
  const indent = 6 + Math.min(depth, 8) * 12
  return (
    <div role="treeitem" aria-expanded={hasChildren ? expanded : undefined}>
      <div
        className="qi-tree-row"
        style={{ paddingLeft: indent }}
      >
        {hasChildren ? (
          <button
            type="button"
            className="qi-tree-toggle"
            aria-label={expanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
            onClick={() => setExpanded(open => !open)}
          >
            {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          </button>
        ) : (
          <span className="qi-tree-spacer" aria-hidden="true" />
        )}
        {node.kind === 'mesh' || node.kind === 'instanced' ? (
          <Box size={11} aria-hidden="true" />
        ) : node.kind === 'material' ? (
          <Layers size={11} aria-hidden="true" />
        ) : (
          <Folder size={11} aria-hidden="true" />
        )}
        <span className="qi-tree-name" title={node.name}>
          {node.name}
        </span>
        <span className="qi-tree-kind">{node.kind}</span>
      </div>
      {hasChildren && expanded && (
        <div role="group">
          {node.children.map(child => (
            <HierarchyNodeRow key={child.id} node={child} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  )
}
