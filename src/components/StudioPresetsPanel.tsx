import {
  SidebarSectionLabel,
  ToolbarControl,
} from '@purescience/platform-ui/components/common/containers/AppChrome'
import { ToggleSwitch } from '@purescience/platform-ui/components/common/inputs/ToggleSwitch'
import { RotateCcw, RotateCw, Play, Pause, Sun, Layers } from 'lucide-react'
import {
  STUDIO_PRESETS,
  type StudioPresetId,
  type StudioStageState,
} from '../lib/studioPresets'
import type { ViewportAPI } from './SceneViewport'
import type { SceneStore } from '../lib/SceneStore'

export function StudioPresetsPanel({
  store,
  viewport,
  studioState,
  onStudioStateChange,
  run,
}: {
  store: SceneStore
  viewport: React.RefObject<ViewportAPI | null>
  studioState: StudioStageState
  onStudioStateChange: (next: StudioStageState) => void
  run: (action: () => unknown) => void
}) {
  const applyPreset = (presetId: StudioPresetId) =>
    run(() => {
      const next = viewport.current?.applyStudioPreset?.(presetId)
      if (next) onStudioStateChange(next)
    })

  const resetStage = () =>
    run(() => {
      const next = viewport.current?.resetStage?.()
      if (next) onStudioStateChange(next)
    })

  const updateControls = (patch: Partial<StudioStageState>) => {
    const next = viewport.current?.setStudioControls?.(patch)
    if (next) onStudioStateChange(next)
  }

  const commitExposure = (exposure: number) => {
    run(() => {
      store.edit([{ op: 'settings', settings: { look: { exposure } } }])
    })
  }

  return (
    <div className="studio-panel">
      <div className="studio-panel-header">
        <p className="muted studio-intro">
          Apply studio lighting, stage backdrop, and camera framing in one click.
        </p>
        <ToolbarControl
          type="button"
          className="studio-reset-btn"
          aria-label="Reset Camera & Stage"
          title="Restore default camera, lighting, and backdrop"
          onClick={resetStage}
        >
          <RotateCcw size={13} aria-hidden="true" />
          <span>Reset camera &amp; stage</span>
        </ToolbarControl>
      </div>

      <SidebarSectionLabel>Camera &amp; Lighting Presets</SidebarSectionLabel>
      <div className="studio-preset-grid" role="group" aria-label="Studio lighting presets">
        {STUDIO_PRESETS.map(preset => {
          const active = studioState.activePresetId === preset.id
          return (
            <button
              key={preset.id}
              type="button"
              className="studio-preset-card"
              aria-pressed={active}
              onClick={() => applyPreset(preset.id)}
            >
              <div className="studio-preset-top">
                <span className="studio-preset-name">{preset.name}</span>
                <span className="studio-swatches" aria-hidden="true">
                  {preset.swatches.map((hex, idx) => (
                    <span
                      key={`${preset.id}-sw-${idx}`}
                      className="studio-swatch"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </span>
              </div>
              <span className="studio-preset-tagline">{preset.tagline}</span>
              <span className="studio-preset-meta">
                FOV {preset.camera.fov}° · {preset.look.shadows ?? 'soft'} shadows
              </span>
            </button>
          )
        })}
      </div>

      <SidebarSectionLabel>Live Stage Controls</SidebarSectionLabel>

      <div className="studio-control-block">
        <div className="studio-slider-row">
          <label htmlFor="studio-exposure-slider" className="studio-slider-label">
            <Sun size={12} aria-hidden="true" />
            <span>Exposure</span>
          </label>
          <span className="studio-slider-value">{studioState.exposure.toFixed(2)}</span>
        </div>
        <input
          id="studio-exposure-slider"
          className="studio-range"
          type="range"
          min={0.2}
          max={2.5}
          step={0.05}
          value={studioState.exposure}
          aria-label="Live exposure"
          onChange={e => updateControls({ exposure: Number(e.target.value) })}
          onMouseUp={e => commitExposure(Number(e.currentTarget.value))}
          onTouchEnd={e => commitExposure(Number(e.currentTarget.value))}
          onKeyUp={e => commitExposure(Number(e.currentTarget.value))}
        />
      </div>

      <div className="studio-control-block">
        <div className="studio-slider-row">
          <label htmlFor="studio-rotation-slider" className="studio-slider-label">
            <RotateCw size={12} aria-hidden="true" />
            <span>Turntable angle</span>
          </label>
          <span className="studio-slider-value">
            {Math.round(studioState.stageRotationDeg)}°
          </span>
        </div>
        <input
          id="studio-rotation-slider"
          className="studio-range"
          type="range"
          min={0}
          max={360}
          step={1}
          value={Math.round(studioState.stageRotationDeg)}
          aria-label="Turntable angle"
          onChange={e =>
            updateControls({ stageRotationDeg: Number(e.target.value) })
          }
        />
      </div>

      <div className="studio-toggle-row">
        <ToggleSwitch
          className="toggle-setting"
          label="Auto turntable spin"
          aria-label="Auto turntable spin"
          checked={studioState.turntableEnabled}
          onChange={turntableEnabled => updateControls({ turntableEnabled })}
        />
        {/* Always mounted, so turning the spin on or off never moves the controls below it. */}
        <div
          className="studio-control-block studio-speed-block"
          aria-disabled={!studioState.turntableEnabled}
        >
          <div className="studio-slider-row">
            <label htmlFor="studio-speed-slider" className="studio-slider-label">
              {studioState.turntableEnabled ? (
                <Play size={12} aria-hidden="true" />
              ) : (
                <Pause size={12} aria-hidden="true" />
              )}
              <span>Spin speed</span>
            </label>
            <span className="studio-slider-value">
              {studioState.turntableEnabled
                ? `${studioState.turntableSpeedDeg}°/s`
                : 'Paused'}
            </span>
          </div>
          <input
            id="studio-speed-slider"
            className="studio-range"
            type="range"
            min={-90}
            max={90}
            step={2}
            disabled={!studioState.turntableEnabled}
            value={studioState.turntableSpeedDeg}
            aria-label="Turntable speed"
            onChange={e =>
              updateControls({ turntableSpeedDeg: Number(e.target.value) })
            }
          />
        </div>
      </div>

      <div className="studio-toggle-row">
        <ToggleSwitch
          className="toggle-setting"
          label="Matte clay override"
          aria-label="Matte clay override"
          checked={studioState.clayOverride}
          onChange={clayOverride => {
            updateControls({ clayOverride })
            run(() => {
              store.edit([{ op: 'settings', settings: { look: { clayOverride } } }])
            })
          }}
        />
        <p className="muted studio-toggle-hint">
          <Layers size={11} aria-hidden="true" />
          <span>Non-destructive matte clay shader for form and silhouette checks.</span>
        </p>
      </div>
    </div>
  )
}
