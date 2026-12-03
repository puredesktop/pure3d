import {
  ToolbarControl,
  SidebarSectionLabel,
} from '@purescience/platform-ui/components/common/containers/AppChrome'
import { Copy, Trash2, X, Diamond, Eye, EyeOff } from 'lucide-react'
import { Choice, NumberField, ColorField } from './Controls'
import { TextField } from '@purescience/platform-ui/components/common/inputs/TextField'
import { ToggleSwitch } from '@purescience/platform-ui/components/common/inputs/ToggleSwitch'
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { descendants, pose, transformOperations } from '../lib/scene'
import { MeshInspector } from './MeshInspector'
import { MaterialInspector } from './MaterialInspector'
import { GeneratorInspector, LookInspector } from './LookInspector'
import { StudioPresetsPanel } from './StudioPresetsPanel'
import {
  SceneInspectorPanel,
  type PendingInspectedFile,
} from './SceneInspectorPanel'
import { isGenerated } from '../lib/scene'
import type { SceneStore, WorkspaceState } from '../lib/SceneStore'
import type { SceneObject, Vec3, Operation } from '../types'
import { useSceneState } from '../hooks/useSceneState'
import { objectRefs } from '../lib/agentRefs'
import type { ViewportAPI } from './SceneViewport'
import {
  DEFAULT_STUDIO_STAGE_STATE,
  type StudioStageState,
} from '../lib/studioPresets'

const INSPECTOR_STATE = ['scene', 'selectedId', 'selectedVertex', 'time'] as const

export type InspectorTab = 'properties' | 'studio' | 'inspect'

const INSPECTOR_TABS: readonly InspectorTab[] = ['properties', 'studio', 'inspect']
// One stable empty handle, so the panels' callbacks keep their identity when no viewport is passed.
const EMPTY_VIEWPORT = { current: null } as React.RefObject<ViewportAPI | null>

export function Inspector({
  store,
  run,
  viewport,
  activeTab = 'properties',
  onTabChange,
  studioState = DEFAULT_STUDIO_STAGE_STATE,
  onStudioStateChange,
  pendingInspectFile = null,
  onClearPendingInspectFile,
}: {
  store: SceneStore
  run: (action: () => unknown) => void
  viewport?: React.RefObject<ViewportAPI | null>
  activeTab?: InspectorTab
  onTabChange?: (tab: InspectorTab) => void
  studioState?: StudioStageState
  onStudioStateChange?: (next: StudioStageState) => void
  pendingInspectFile?: PendingInspectedFile | null
  onClearPendingInspectFile?: () => void
}) {
  const state = useSceneState(store, INSPECTOR_STATE)
  const object = state.scene.objects.find(o => o.id === state.selectedId)
  const camera = useSyncExternalStore(
    store.subscribeCamera,
    store.getCameraSnapshot,
  )
  const edit = (ops: Operation[]) => run(() => store.edit(ops))
  const emptyViewportRef = EMPTY_VIEWPORT
  const asideRef = useRef<HTMLElement>(null)
  // Each tab opens at its top: the panel's scroll never carries over from a longer tab.
  useLayoutEffect(() => {
    if (asideRef.current) asideRef.current.scrollTop = 0
  }, [activeTab])
  const onTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onTabChange) return
    const index = INSPECTOR_TABS.indexOf(activeTab)
    const last = INSPECTOR_TABS.length - 1
    const next =
      event.key === 'ArrowRight'
        ? INSPECTOR_TABS[index === last ? 0 : index + 1]
        : event.key === 'ArrowLeft'
        ? INSPECTOR_TABS[index <= 0 ? last : index - 1]
        : event.key === 'Home'
        ? INSPECTOR_TABS[0]
        : event.key === 'End'
        ? INSPECTOR_TABS[last]
        : undefined
    if (!next) return
    event.preventDefault()
    onTabChange(next)
    event.currentTarget
      .querySelector<HTMLButtonElement>(`[data-inspector-tab="${next}"]`)
      ?.focus()
  }
  const headingLabel =
    activeTab === 'studio'
      ? 'Camera & Lighting'
      : activeTab === 'inspect'
      ? 'Scene Inspector'
      : object
      ? 'Object'
      : 'Scene'
  return (
    <aside
      ref={asideRef}
      className="inspector"
      {...(object && activeTab === 'properties' ? objectRefs(object.id, object.name) : {})}
    >
      <div className="inspector-sticky-chrome">
        <div className="panel-heading">
          <SidebarSectionLabel>{headingLabel}</SidebarSectionLabel>
          <ToolbarControl
            aria-label="Close inspector"
            onClick={() => store.workspace({ inspector: false })}
          >
            <X size={14} />
          </ToolbarControl>
        </div>
        {onTabChange && (
          <div
            className="inspector-tabs"
            role="tablist"
            aria-label="Inspector sections"
            onKeyDown={onTabKeyDown}
          >
            {(
              [
                { id: 'properties', label: object ? 'Object' : 'Scene' },
                { id: 'studio', label: 'Studio' },
                { id: 'inspect', label: 'Inspect' },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                tabIndex={activeTab === tab.id ? 0 : -1}
                data-inspector-tab={tab.id}
                className="inspector-tab"
                onClick={() => onTabChange(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {activeTab === 'studio' ? (
        <StudioPresetsPanel
          store={store}
          viewport={viewport ?? emptyViewportRef}
          studioState={studioState}
          onStudioStateChange={onStudioStateChange ?? (() => {})}
          run={run}
        />
      ) : activeTab === 'inspect' ? (
        <SceneInspectorPanel
          store={store}
          viewport={viewport ?? emptyViewportRef}
          pendingFile={pendingInspectFile}
          onClearPendingFile={onClearPendingInspectFile}
          run={run}
        />
      ) : object ? (
        <ObjectInspector
          key={object.id}
          object={object}
          state={state}
          store={store}
          edit={edit}
          run={run}
        />
      ) : (
        <>
          <p className="muted">
            Select an object to edit its geometry and material.
          </p>
          <ColorField
            label="Background"
            value={state.scene.settings.background}
            onChange={background =>
              edit([{ op: 'settings', settings: { background } }])
            }
          />
          <ToggleSwitch
            className="toggle-setting"
            label="Ground grid"
            aria-label="Ground grid"
            checked={state.scene.settings.grid}
            onChange={grid => edit([{ op: 'settings', settings: { grid } }])}
          />
          <LookInspector scene={state.scene} edit={edit} />
          <SidebarSectionLabel>Camera</SidebarSectionLabel>
          {(['position', 'target'] as const).map(property => (
            <div key={property}>
              <p className="field-label">{property}</p>
              <div className="vector-fields">
                {['X', 'Y', 'Z'].map((axis, i) => (
                  <NumberField
                    key={axis}
                    label={`Camera ${property} ${axis}`}
                    displayLabel={axis}
                    inline
                    value={camera[property][i]}
                    onChange={n => {
                      const vector = [...camera[property]] as Vec3
                      vector[i] = n
                      store.setCamera({ ...camera, [property]: vector })
                      store.persistCamera()
                    }}
                  />
                ))}
              </div>
            </div>
          ))}
        </>
      )}
    </aside>
  )
}
function ObjectInspector({
  object,
  state,
  store,
  edit,
  run,
}: {
  object: SceneObject
  state: WorkspaceState
  store: SceneStore
  edit: (ops: Operation[]) => void
  run: (action: () => unknown) => void
}) {
  const transform = pose(state.scene, object, state.time)
  const excluded = descendants(state.scene, object.id)
  const update = (patch: Extract<Operation, { op: 'update' }>['patch']) =>
    edit([{ op: 'update', id: object.id, patch }])
  return (
    <>
      <TextField
        variant="compact"
        className="object-name"
        aria-label="Object name"
        key={object.name}
        defaultValue={object.name}
        onBlur={e => {
          if (e.target.value.trim() && e.target.value !== object.name)
            update({ name: e.target.value.trim() })
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      <div className="row">
        <span className="muted">{object.kind}</span>
        <span className="spacer" />
        <ToolbarControl
          title="Duplicate object"
          aria-label="Duplicate object"
          onClick={() =>
            edit([
              { op: 'duplicate', id: object.id, newId: crypto.randomUUID() },
            ])
          }
        >
          <Copy size={14} />
        </ToolbarControl>
        <ToolbarControl
          aria-label={object.visible ? 'Hide object' : 'Show object'}
          onClick={() => update({ visible: !object.visible })}
        >
          {object.visible ? <Eye size={14} /> : <EyeOff size={14} />}
        </ToolbarControl>
        <ToolbarControl
          aria-label="Delete object"
          onClick={() => edit([{ op: 'delete', id: object.id }])}
        >
          <Trash2 size={14} />
        </ToolbarControl>
      </div>
      <Choice
        label={`Parent: ${
          state.scene.objects.find(o => o.id === object.parentId)?.name ??
          'Scene'
        }`}
        options={[
          { value: '', label: 'Scene root' },
          ...state.scene.objects
            .filter(o => !excluded.has(o.id))
            .map(o => ({ value: o.id, label: o.name })),
        ]}
        onChange={id => update({ parentId: id || null })}
      />
      <SidebarSectionLabel>Transform</SidebarSectionLabel>
      {(['position', 'rotation', 'scale'] as const).map(property => (
        <div key={property} className="transform-group">
          <div className="row">
            <span className="field-label">{property}</span>
            <span className="transform-unit">
              {property === 'position'
                ? 'm'
                : property === 'rotation'
                ? '°'
                : '×'}
            </span>
            <span className="spacer" />
            <ToolbarControl
              aria-label={`Key ${property}`}
              title={`Key ${property} at ${state.time.toFixed(2)}s`}
              onClick={() =>
                edit([
                  {
                    op: 'keyframe',
                    keyframe: {
                      objectId: object.id,
                      property,
                      time: Math.min(
                        Math.round(state.time * state.scene.settings.fps) /
                          state.scene.settings.fps,
                        state.scene.settings.duration,
                      ),
                      value: transform[property],
                      easing: 'linear',
                    },
                  },
                ])
              }
            >
              <Diamond size={12} />
            </ToolbarControl>
          </div>
          <div className="vector-fields">
            {['X', 'Y', 'Z'].map((axis, i) => (
              <NumberField
                key={axis}
                label={`${property} ${axis}`}
                displayLabel={axis}
                inline
                value={
                  property === 'rotation'
                    ? (transform[property][i] * 180) / Math.PI
                    : transform[property][i]
                }
                step={property === 'rotation' ? 5 : 0.1}
                min={property === 'scale' ? 0.0001 : undefined}
                onChange={n => {
                  const value = [...transform[property]] as Vec3
                  value[i] = property === 'rotation' ? (n * Math.PI) / 180 : n
                  edit(
                    transformOperations(
                      state.scene,
                      object.id,
                      { [property]: value },
                      state.time,
                    ),
                  )
                }}
              />
            ))}
          </div>
        </div>
      ))}
      {isGenerated(object.kind) && <GeneratorInspector object={object} scene={state.scene} edit={edit} />}
      {object.kind !== 'group' && !isGenerated(object.kind) && (
        <>
          <MeshInspector
            object={object}
            store={store}
            state={state}
            run={run}
          />
        </>
      )}
      <MaterialInspector object={object} store={store} run={run} />
    </>
  )
}
