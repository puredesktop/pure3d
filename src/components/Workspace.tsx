import {
  useCallback,
  useEffect,
  memo,
  useRef,
  useState,
} from 'react'
import {
  EditorToolbar,
  ToolbarControl,
  SidebarRow,
  SidebarSectionLabel,
} from '@purescience/platform-ui/components/common/containers/AppChrome'
import { AppFrame } from '@purescience/platform-bridge/components/AppFrame'
import { PureAppWordmark } from '@purescience/platform-ui/components/chrome/PureAppWordmark'
import { useDocumentHotkeys } from '@purescience/platform-ui/bridge/react/useDocumentHotkeys'
import { TextField } from '@purescience/platform-ui/components/common/inputs/TextField'
import {
  DocumentHeaderActions,
  DocumentSwitcher,
} from '@purescience/platform-ui/components/common/documents'
import type { DocumentSwitcherActionRequest } from '@purescience/platform-ui/components/common/documents/DocumentSwitcher'
import {
  duplicatePlatformDocument,
  promotePlatformDocument,
  renamePlatformDocument,
} from '@purescience/platform-ui/bridge/documents'
import { deletePlatformFile } from '@purescience/platform-ui/bridge/fs'
import {
  Box,
  Circle,
  Cylinder,
  Triangle,
  Donut,
  Square,
  Folder,
  Plus,
  Undo2,
  Redo2,
  Move,
  Rotate3D,
  Scaling,
  Scan,
  SlidersHorizontal,
  EyeOff,
  X,
  FilePlus2,
  MousePointer2,
  RefreshCw,
  Waypoints,
  Mountain,
  Trees,
  TreeDeciduous,
  Gem,
  Waves,
  Squircle,
  House,
  Sailboat,
  Fence,
  Lamp,
  Package,
  Armchair,
  Shapes,
  Lightbulb,
  Presentation,
  ListTree,
  Camera,
  ScanSearch,
} from 'lucide-react'
import { GENERATORS } from '../lib/generatorSpecs.mjs'
import { Choice } from './Controls'
import { CompactShots } from './CompactShots'
import { Inspector, type InspectorTab } from './Inspector'
import type { PendingInspectedFile } from './SceneInspectorPanel'
import { Timeline } from './Timeline'
import { VideoExport } from './VideoExport'
import { SceneViewport, type ViewportAPI } from './SceneViewport'
import type { SceneStore } from '../lib/SceneStore'
import {
  DEFAULT_STUDIO_STAGE_STATE,
  type StudioStageState,
} from '../lib/studioPresets'
import { resolveLook } from '../lib/look'
import { assertInspectFileSize } from '../lib/sceneInspector'
import { useSceneState } from '../hooks/useSceneState'
import { starterScene, makeObject, parseScene } from '../lib/scene'
import { importModel } from '../lib/importModel'
import {
  importWorkspaceModel,
  exportWorkspaceModel,
  produceExport,
  toggleVertexEditing,
  type ExportFormat,
} from '../lib/workflows'
import {
  isStandaloneDevMode,
  updateCurrentWorkspaceTab,
  openPlatformFileDialog,
  savePlatformFolderDialog,
  download,
} from '../bridge/platformBridge'
import { createToolHandlers, useAppAgentTools } from '../hooks/useAppAgentTools'
import { useCompactInRoom } from '../hooks/useCompactInRoom'
import { useSceneDocument } from '../hooks/useSceneDocument'
import type { ResourceOpenEvent } from '@purescience/platform-ui/bridge/types'
import type { SceneObject } from '../types'
import { agentRefs, objectRefs, withOpen } from '../lib/agentRefs'
import { handleWorkspaceHotkey } from '../lib/workspaceHotkeys'

const SHAPES = [
  'box',
  'sphere',
  'cylinder',
  'cone',
  'torus',
  'plane',
  'group',
  'roundedBox',
  'terrain',
  'scatter',
  'tree',
  'rock',
  'water',
  'building',
  'boat',
  'dock',
  'fence',
  'lantern',
  'crate',
  'barrel',
  'bench',
  'model',
  'light',
  'backdrop',
] as const
const shapeLabel = (kind: string) => GENERATORS[kind]?.label ?? kind[0].toUpperCase() + kind.slice(1)
const SCENE_SUFFIXES = ['.pure3d']
const WORKSPACE_STATE = [
  'scene',
  'history',
  'selectedId',
  'selectedVertex',
  'mode',
  'inspector',
  'cameraPreview',
] as const
const OUTLINE_STATE = ['scene', 'selectedId'] as const
const icons = {
  box: Box,
  sphere: Circle,
  cylinder: Cylinder,
  cone: Triangle,
  torus: Donut,
  plane: Square,
  group: Folder,
  mesh: Triangle,
  terrain: Mountain,
  scatter: Trees,
  tree: TreeDeciduous,
  rock: Gem,
  water: Waves,
  roundedBox: Squircle,
  building: House,
  boat: Sailboat,
  dock: Waypoints,
  fence: Fence,
  lantern: Lamp,
  crate: Package,
  barrel: Cylinder,
  bench: Armchair,
  model: Shapes,
  light: Lightbulb,
  backdrop: Presentation,
}
const basename = (title: string) =>
  title
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/[. ]+$/g, '')
    .trim() || 'Scene'

export function Workspace({
  store,
  ready,
  resource,
  clearResource,
}: {
  store: SceneStore
  ready: boolean
  resource: ResourceOpenEvent | null
  clearResource: () => void
}) {
  const state = useSceneState(store, WORKSPACE_STATE)
  const viewport = useRef<ViewportAPI | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState('')
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const standalone = isStandaloneDevMode()
  const compact = useCompactInRoom()
  const compactRef = useRef(compact)
  // Both side panels start closed so the stage has the most room. Scene objects opens from its toolbar button; the
  // inspector opens from its button, or by itself the first time something is selected unless it was set by hand.
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('properties')
  const [studioState, setStudioState] = useState<StudioStageState>(() => ({
    ...DEFAULT_STUDIO_STAGE_STATE,
    exposure: resolveLook(store.getContentSnapshot()).exposure,
  }))
  const [pendingInspectFile, setPendingInspectFile] = useState<PendingInspectedFile | null>(null)
  const [fileDragOver, setFileDragOver] = useState(false)
  const inspectorSetByHand = useRef(false)
  compactRef.current = compact
  const document = useSceneDocument(store, ready, { held: useCallback(() => compactRef.current, []) })
  const {
    doc,
    open: openScene,
    create: createScene,
    save: saveScene,
    lifecycle,
  } = document
  useAppAgentTools(
    ready,
    createToolHandlers(store, document, viewport, resource),
  )
  const onError = useCallback(
    (e: unknown) => setMessage(e instanceof Error ? e.message : String(e)),
    [],
  )
  const run = useCallback(
    (action: () => unknown) => {
      setMessage('')
      try {
        Promise.resolve(action()).catch(onError)
      } catch (e) {
        onError(e)
      }
    },
    [onError],
  )
  const add = (kind: SceneObject['kind']) =>
    run(() => {
      const object = makeObject(kind)
      object.name = kind[0].toUpperCase() + kind.slice(1)
      store.edit([{ op: 'add', object }])
      store.workspace({ selectedId: object.id })
    })
  const openPath = useCallback(
    async (path: string) => {
      if (path.toLowerCase().endsWith('.pure3d')) await openScene(path)
      else await importWorkspaceModel(store, path)
    },
    [openScene, store],
  )
  const open = () =>
    run(async () => {
      if (standalone) fileInput.current?.click()
      else {
        const path = await openPlatformFileDialog()
        if (path) await openPath(path)
      }
    })
  const saveAs = () =>
    run(async () => {
      const current = store.getSnapshot()
      if (standalone) {
        download(
          JSON.stringify(store.getDocument(true), null, 2),
          `${basename(current.scene.title)}.pure3d`,
          'application/json',
        )
      } else {
        const folder = await savePlatformFolderDialog()
        if (folder) {
          await saveScene(`${folder}/${basename(current.scene.title)}.pure3d`)
        }
      }
    })
  const exportFile = (format: ExportFormat) =>
    run(async () => {
      const current = store.getSnapshot()
      const name = `${basename(current.scene.title)}.${format}`
      let folder: string | null = null
      if (!standalone) {
        folder = await savePlatformFolderDialog()
        if (!folder) return
      }
      if (folder)
        await exportWorkspaceModel(
          store,
          `${folder}/${name}`,
          format,
          viewport.current,
        )
      else {
        const result = await produceExport(current, format, viewport.current)
        download(result.data, name, result.mimeType)
      }
    })
  // The inspector starts closed, held or not, so the stage has the room.
  useEffect(() => {
    if (compact) store.workspace({ playing: false, cameraPreview: false, selectedVertex: null })
    else store.workspace({ inspector: false })
  }, [store, compact])
  // The first selection opens the inspector (on a frame wide enough for it), unless it was opened or closed by hand.
  useEffect(() => {
    if (!state.selectedId || compact || inspectorSetByHand.current) return
    inspectorSetByHand.current = true
    if (window.innerWidth >= 1000) store.workspace({ inspector: true })
  }, [store, compact, state.selectedId])
  // Keep studio controls in sync with scene document look changes (Undo/Redo, LookInspector, reopen).
  useEffect(() => {
    const resolved = resolveLook(state.scene)
    setStudioState(prev =>
      prev.exposure === resolved.exposure &&
      prev.activePresetId === resolved.studioPreset &&
      prev.clayOverride === resolved.clayOverride
        ? prev
        : {
            ...prev,
            exposure: resolved.exposure,
            activePresetId: resolved.studioPreset,
            clayOverride: resolved.clayOverride,
          },
    )
  }, [state.scene])
  const toggleInspectorTab = (tab: InspectorTab) => {
    inspectorSetByHand.current = true
    if (state.inspector && inspectorTab === tab) {
      store.workspace({ inspector: false })
    } else {
      setInspectorTab(tab)
      store.workspace({ inspector: true })
    }
  }
  const clearPendingInspectFile = useCallback(() => setPendingInspectFile(null), [])
  useEffect(() => {
    // A held copy has no tab of its own to name.
    if (!ready || !doc.path || compact) return
    let cancelled = false
    void updateCurrentWorkspaceTab({
      title: state.scene.title,
      resource: { path: doc.path },
    })
      .then(result => {
        if (!result.updated)
          throw new Error('The workspace tab could not be bound to this scene')
      })
      .catch(error => {
        if (!cancelled) onError(error)
      })
    return () => {
      cancelled = true
    }
  }, [ready, doc.path, state.scene.title, onError, compact])
  useEffect(() => {
    if (resource) {
      void openPath(resource.path).catch(onError).finally(clearResource)
    }
  }, [resource, clearResource, openPath, onError])
  useEffect(() => {
    const hotkey = (event: KeyboardEvent) =>
      handleWorkspaceHotkey(event, store, viewport.current, run, compactRef.current)
    window.addEventListener('keydown', hotkey)
    return () => window.removeEventListener('keydown', hotkey)
  }, [run, store])
  const newScene = () =>
    run(async () => {
      setSwitcherOpen(false)
      if (standalone) {
        lifecycle.reset()
        store.replace(starterScene())
      } else await createScene()
    })
  useDocumentHotkeys({
    onSave: () => { if (!compact) { if (standalone) saveAs(); else run(() => saveScene()) } },
    onNew: () => { if (!compact) newScene() },
    onOpen: () => { if (!compact) { if (standalone) open(); else setSwitcherOpen(true) } },
  })
  const documentAction = async (request: DocumentSwitcherActionRequest) => {
    const { action, item, title, targetDir, suffix } = request
    const bound = item.path === doc.path
    if (bound) await lifecycle.flush({ throwOnError: true })
    if (action === 'duplicate') {
      await duplicatePlatformDocument({ path: item.path, suffix })
    } else if (action === 'rename') {
      if (bound) await lifecycle.rename(title!)
      else
        await renamePlatformDocument({
          path: item.path,
          title: title!,
          suffix,
          appSlug: '3d',
        })
    } else if (action === 'move') {
      if (bound) await lifecycle.promote(doc.title, targetDir)
      else
        await promotePlatformDocument({
          path: item.path,
          title: item.name,
          targetDir,
          suffix,
          appSlug: '3d',
        })
    } else {
      // Detach before deleting so autosave cannot recreate the deleted file.
      if (bound) lifecycle.reset()
      try {
        await deletePlatformFile(item.path)
        if (bound) document.clear()
      } catch (error) {
        if (bound) lifecycle.adopt(item.path)
        throw error
      }
    }
  }
  const fileActions = (
    <Choice
      label="File"
      options={[
        { value: 'new', label: 'New scene' },
        ...(!standalone ? [{ value: 'browse', label: 'Browse scenes…' }] : []),
        { value: 'open', label: 'Choose file / import model…' },
        { value: 'saveAs', label: 'Save scene as…' },
        { value: 'glb', label: 'Export animated GLB…' },
        { value: 'obj', label: 'Export OBJ of current pose…' },
        { value: 'stl', label: 'Export STL of current pose…' },
        { value: 'png', label: 'Export viewport PNG…' },
      ]}
      onChange={action => {
        if (action === 'new') newScene()
        else if (action === 'browse') setSwitcherOpen(true)
        else if (action === 'open') open()
        else if (action === 'saveAs') saveAs()
        else exportFile(action as 'glb' | 'obj' | 'stl' | 'png')
      }}
    />
  )
  return (
    <AppFrame
      {...(compact ? { 'data-compact-room': '' } : undefined)}
      identityAppSlug="3d"
      headerDocumentName={state.scene.title.trim() || doc.path?.replace(/\\/g, '/').split('/').pop()}
      headerActions={
        <>
          <DocumentHeaderActions onOpenSwitcher={() => setSwitcherOpen(true)} />
          {fileActions}
        </>
      }
    >
      {standalone && (
        <div className="standalone-header">
          <PureAppWordmark appName="3D" size="sm" accentName />
          {fileActions}
          <span className="spacer" />
          <span className="muted">Standalone preview</span>
        </div>
      )}
      <div className="scene-titlebar">
        <TextField
          variant="compact"
          className="scene-title"
          aria-label="Scene title"
          key={state.scene.title}
          defaultValue={state.scene.title}
          onBlur={e => {
            const title = e.target.value.trim()
            if (title && title !== state.scene.title)
              run(() => store.edit([{ op: 'settings', title }]))
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
        <span className="save-status" role="status">
          {standalone
            ? 'Download to save'
            : doc.error
            ? 'Save failed'
            : doc.saving
            ? 'Saving…'
            : doc.savedAt || doc.path
            ? 'Saved'
            : 'Autosave on edit'}
        </span>
      </div>
      <EditorToolbar className="scene-toolbar">
        <ToolbarControl
          aria-label="Scene objects"
          title={outlineOpen ? 'Hide the scene objects' : 'Show the scene objects'}
          aria-pressed={outlineOpen}
          onClick={() => setOutlineOpen(open => !open)}
        >
          <ListTree size={15} />
        </ToolbarControl>
        <Choice
          label="Add object"
          options={SHAPES.map(value => ({
            value,
            label: shapeLabel(value),
          }))}
          onChange={kind => add(kind as SceneObject['kind'])}
        />
        <ToolbarControl
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          disabled={!state.canUndo}
          onClick={() => run(() => store.history('undo'))}
        >
          <Undo2 size={15} />
        </ToolbarControl>
        <ToolbarControl
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          disabled={!state.canRedo}
          onClick={() => run(() => store.history('redo'))}
        >
          <Redo2 size={15} />
        </ToolbarControl>
        <span className="toolbar-separator" />
        <ToolbarControl
          aria-label="Edit vertices"
          title="Edit vertices"
          aria-pressed={state.selectedVertex !== null}
          disabled={
            !state.selectedId ||
            state.scene.objects.find(o => o.id === state.selectedId)?.kind ===
              'group'
          }
          onClick={() => run(() => toggleVertexEditing(store))}
        >
          <Waypoints size={15} />
        </ToolbarControl>
        {(
          [
            { mode: 'translate', icon: Move, label: 'Move (W)' },
            { mode: 'rotate', icon: Rotate3D, label: 'Rotate (E)' },
            { mode: 'scale', icon: Scaling, label: 'Scale (R)' },
          ] as const
        ).map(({ mode, icon: Icon, label }) => (
          <ToolbarControl
            key={mode}
            title={label}
            aria-label={label}
            aria-pressed={state.mode === mode}
            onClick={() => store.workspace({ mode })}
          >
            <Icon size={15} />
          </ToolbarControl>
        ))}
        <ToolbarControl
          aria-label="Frame selection"
          title="Frame selection (F)"
          onClick={() => viewport.current?.frame()}
        >
          <Scan size={15} />
        </ToolbarControl>
        <span className="spacer" />
        <div className="compact-selection">
          <Choice
            label={
              state.scene.objects.find(o => o.id === state.selectedId)?.name ??
              'Select object'
            }
            options={state.scene.objects.map(o => ({
              value: o.id,
              label: o.name,
            }))}
            onChange={selectedId => store.workspace({ selectedId })}
          />
        </div>
        <VideoExport store={store} />
        <ToolbarControl
          aria-label="Studio presets"
          title="Camera & Studio Lighting Presets"
          aria-pressed={state.inspector && inspectorTab === 'studio'}
          onClick={() => toggleInspectorTab('studio')}
        >
          <Camera size={15} />
          <span className="toolbar-btn-label">Studio</span>
        </ToolbarControl>
        <ToolbarControl
          aria-label="Scene inspector"
          title="glTF / USDZ Quick Scene Inspector"
          aria-pressed={state.inspector && inspectorTab === 'inspect'}
          onClick={() => toggleInspectorTab('inspect')}
        >
          <ScanSearch size={15} />
          <span className="toolbar-btn-label">Inspect</span>
        </ToolbarControl>
        <ToolbarControl
          aria-label="Toggle inspector"
          aria-pressed={state.inspector}
          onClick={() => {
            inspectorSetByHand.current = true
            store.workspace({ inspector: !state.inspector })
          }}
        >
          <SlidersHorizontal size={15} />
        </ToolbarControl>
      </EditorToolbar>
      {(doc.error || message) && (
        <div className="error-banner" role="alert">
          <span>{doc.error || message}</span>
          <ToolbarControl
            aria-label={doc.error ? 'Retry save' : 'Dismiss error'}
            onClick={() =>
              doc.error ? run(() => saveScene()) : setMessage('')
            }
          >
            {doc.error ? <RefreshCw size={14} /> : <X size={14} />}
          </ToolbarControl>
        </div>
      )}
      <div className="scene-body">
        <aside className="outline" hidden={!outlineOpen}>
          <div className="panel-heading">
            <SidebarSectionLabel>Scene objects</SidebarSectionLabel>
            <span className="muted">{state.scene.objects.length}</span>
          </div>
          {state.scene.objects.length ? (
            <div className="object-list">
              <OutlineRows store={store} />
            </div>
          ) : (
            <div className="outline-empty">
              <Box size={22} />
              <p>No objects yet</p>
              <span>Add a shape to begin.</span>
            </div>
          )}
          <div className="outline-footer">
            <MousePointer2 size={12} />
            <span>Click to select · drag to orbit</span>
          </div>
        </aside>
        <div
          className="viewport-slot"
          {...withOpen(agentRefs({ path: doc.path }, state.scene.title.trim() || 'Scene'))}
          data-file-drop={fileDragOver ? 'true' : undefined}
          onDragOver={e => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            if (!fileDragOver) setFileDragOver(true)
          }}
          onDragLeave={e => {
            // Moving between the stage's own children is not leaving it.
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
            setFileDragOver(false)
          }}
          onDrop={e => {
            setFileDragOver(false)
            const file = e.dataTransfer.files?.[0]
            if (!file) return
            // A file dropped on the stage is never opened by the frame itself.
            e.preventDefault()
            const lower = file.name.toLowerCase()
            if (
              !(
                lower.endsWith('.glb') ||
                lower.endsWith('.gltf') ||
                lower.endsWith('.usdz') ||
                lower.endsWith('.usda')
              )
            ) {
              onError(
                new Error(
                  `${file.name} can't be inspected. Drop a .glb, .gltf, .usdz or .usda file, or use Import for .obj, .stl and .pure3d.`,
                ),
              )
              return
            }
            run(async () => {
              assertInspectFileSize(file.name, file.size)
              const isText = lower.endsWith('.gltf') || lower.endsWith('.usda')
              const data = isText ? await file.text() : await file.arrayBuffer()
              setPendingInspectFile({ name: file.name, data })
              inspectorSetByHand.current = true
              setInspectorTab('inspect')
              store.workspace({ inspector: true })
            })
          }}
        >
          <SceneViewport store={store} api={viewport} onError={onError} lookingOnly={compact} />
          {!state.scene.objects.length && (
            <div className="empty-scene">
              <div className="empty-mark">
                <Box size={32} strokeWidth={1} />
              </div>
              <h2>Your scene starts here</h2>
              <p>
                Build a model from shapes.
                <br />
                Bring it to life with keyframes.
              </p>
              <ToolbarControl onClick={() => add('box')}>
                <Plus size={14} />
                Add your first object
              </ToolbarControl>
              <ToolbarControl onClick={open}>
                <FilePlus2 size={13} />
                Import a model
              </ToolbarControl>
            </div>
          )}
          <div className="viewport-caption">
            <span>
              {state.cameraPreview ? 'Following camera' :
                state.scene.objects.find(o => o.id === state.selectedId)?.name ?? 'Perspective'}
            </span>
            <span>
              {state.selectedVertex !== null
                ? `Vertex ${state.selectedVertex} · click to select · drag arrows to move`
                : 'W move · E rotate · R scale · F frame'}
            </span>
          </div>
        </div>
        {state.inspector && (
          <Inspector
            store={store}
            run={run}
            viewport={viewport}
            activeTab={inspectorTab}
            onTabChange={setInspectorTab}
            studioState={studioState}
            onStudioStateChange={setStudioState}
            pendingInspectFile={pendingInspectFile}
            onClearPendingInspectFile={clearPendingInspectFile}
          />
        )}
      </div>
      <Timeline store={store} run={run} />
      {compact && <CompactShots store={store} viewport={viewport} />}
      <input
        ref={fileInput}
        hidden
        type="file"
        accept=".pure3d,.obj,.stl,.glb,.gltf"
        aria-label="Import local file"
        onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          run(async () => {
            const epoch = store.getDocumentEpoch()
            const extension = file.name.split('.').pop()!.toLowerCase()
            if (extension === 'pure3d') {
              const scene = parseScene(JSON.parse(await file.text()))
              await lifecycle.flush({ throwOnError: true })
              lifecycle.reset()
              store.replace(scene)
              if (ready) lifecycle.markDirty()
            } else {
              const objects = await importModel(
                extension === 'obj' || extension === 'gltf'
                  ? await file.text()
                  : await file.arrayBuffer(),
                extension,
                file.name,
              )
              if (store.getDocumentEpoch() !== epoch) {
                throw new Error(
                  'The scene changed while preparing this asset; nothing was applied',
                )
              }
              store.edit([
                ...objects.textureAssets.map(asset => ({
                  op: 'addTextureAsset' as const,
                  asset,
                })),
                ...objects.map(object => ({ op: 'add' as const, object })),
              ])
              store.workspace({ selectedId: objects[0].id })
            }
          })
        }}
      />
      {!standalone && (
        <DocumentSwitcher
          appSlug="3d"
          suffixes={SCENE_SUFFIXES}
          open={switcherOpen}
          variant="modal"
          itemNoun="scene"
          newLabel="New scene"
          previewStyle="none"
          onClose={() => setSwitcherOpen(false)}
          onOpenDocument={async path => {
            await openScene(path)
            setSwitcherOpen(false)
          }}
          onCreateNew={newScene}
          onImportFile={open}
          performAction={documentAction}
        />
      )}
    </AppFrame>
  )
}

const OutlineRows = memo(function OutlineRows({ store }: { store: SceneStore }) {
  const state = useSceneState(store, OUTLINE_STATE)
  const renderObjects = (parentId: string | null, depth = 0): React.ReactNode =>
    state.scene.objects
      .filter(object => object.parentId === parentId)
      .map(object => {
        const Icon = icons[object.kind]
        return (
          <div key={object.id}>
            <SidebarRow
              {...objectRefs(object.id, object.name)}
              className="object-row"
              aria-current={state.selectedId === object.id ? 'true' : undefined}
              style={{ paddingLeft: 12 + depth * 14 }}
              onClick={() => store.workspace({ selectedId: object.id })}
            >
              <Icon size={14} />
              <span>{object.name}</span>
              {!object.visible && <EyeOff size={12} />}
            </SidebarRow>
            {renderObjects(object.id, depth + 1)}
          </div>
        )
      })
  return <>{renderObjects(null)}</>
})
