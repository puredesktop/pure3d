// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  DEFAULT_RESET_CAMERA,
  ISOMETRIC_ELEVATION_DEG,
  STUDIO_PRESETS,
  computePresetCamera,
  createClayMaterial,
  getStudioPreset,
  orbitCameraByAngle,
  presetSceneOperations,
  resetStageOperations,
  rigLightDirection,
  withExposure,
} from './studioPresets'
import { DEFAULT_LOOK, resolveLook } from './look'
import { DEFAULT_SCENE_BACKGROUND } from './viewportTheme'
import { SceneStore } from './SceneStore'
import { starterScene } from './scene'

describe('Curated Camera & Studio Lighting Presets', () => {
  it('defines all 4 required studio presets with distinct curated lighting and backdrops', () => {
    expect(STUDIO_PRESETS.map(p => p.name)).toEqual([
      'Product Turntable',
      'Isometric Clay',
      'Dramatic Key',
      'Soft Editorial',
    ])

    const product = getStudioPreset('product-turntable')
    expect(product.defaults.turntable).toBe(true)
    expect(product.defaults.clayOverride).toBe(false)
    expect(product.lights.fill.intensity).toBeGreaterThan(0)
    expect(product.lights.rim.intensity).toBeGreaterThan(0)

    const iso = getStudioPreset('isometric-clay')
    expect(iso.camera.azimuth).toBe(45)
    expect(iso.camera.elevation).toBeCloseTo(35.264, 2)
    expect(iso.camera.fov).toBeLessThanOrEqual(22)
    expect(iso.defaults.clayOverride).toBe(true)
    expect(iso.look.ambientOcclusion).toBeGreaterThanOrEqual(1.2)

    const dramatic = getStudioPreset('dramatic-key')
    expect(dramatic.backdrop).toBe('#14161a')
    expect(dramatic.look.shadows).toBe('sharp')
    expect(dramatic.look.sunIntensity).toBeGreaterThan(3.5)
    expect(dramatic.lights.rim.intensity).toBeGreaterThan(1.5)

    const editorial = getStudioPreset('soft-editorial')
    expect(editorial.backdrop).toBe('#f5efe4')
    expect(editorial.look.shadows).toBe('soft')
    expect(editorial.lights.fill.intensity).toBeGreaterThan(1)
  })

  it('computes exact isometric 35.264°/45° framing direction with equal X, Y, Z components', () => {
    expect(ISOMETRIC_ELEVATION_DEG).toBeCloseTo(35.264, 3)
    const iso = getStudioPreset('isometric-clay')
    const bounds = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1))
    const shot = computePresetCamera(iso, bounds, 16 / 9)

    expect(shot.target).toEqual([0, 0, 0])
    expect(shot.fov).toBe(iso.camera.fov)
    const dir = new THREE.Vector3(...shot.position).sub(new THREE.Vector3(...shot.target)).normalize()
    const expected = 1 / Math.sqrt(3)
    expect(dir.x).toBeCloseTo(expected, 3)
    expect(dir.y).toBeCloseTo(expected, 3)
    expect(dir.z).toBeCloseTo(expected, 3)
  })

  it('computes valid framed cameras even when the scene bounds are empty or aspect is invalid', () => {
    for (const preset of STUDIO_PRESETS) {
      const shot = computePresetCamera(preset, new THREE.Box3(), Number.NaN)
      expect(shot.position.every(Number.isFinite)).toBe(true)
      expect(shot.target.every(Number.isFinite)).toBe(true)
      expect(shot.fov).toBe(preset.camera.fov)
      const dist = new THREE.Vector3(...shot.position).distanceTo(new THREE.Vector3(...shot.target))
      expect(dist).toBeGreaterThan(1)
    }
  })

  it('orbits the camera around its target smoothly while preserving distance and elevation', () => {
    const start = { position: [0, 3, 5] as [number, number, number], target: [0, 1, 0] as [number, number, number], fov: 38 }
    const dist0 = new THREE.Vector3(...start.position).distanceTo(new THREE.Vector3(...start.target))

    const q90 = orbitCameraByAngle(start, 90)
    expect(q90.position[0]).toBeCloseTo(5, 3)
    expect(q90.position[1]).toBeCloseTo(3, 3)
    expect(q90.position[2]).toBeCloseTo(0, 3)
    expect(new THREE.Vector3(...q90.position).distanceTo(new THREE.Vector3(...q90.target))).toBeCloseTo(dist0, 3)

    const full360 = orbitCameraByAngle(start, 360)
    expect(full360.position[0]).toBeCloseTo(start.position[0], 3)
    expect(full360.position[1]).toBeCloseTo(start.position[1], 3)
    expect(full360.position[2]).toBeCloseTo(start.position[2], 3)
  })

  it('applies every preset cleanly to SceneStore and resets Camera & Stage atomically with undo support', () => {
    const store = new SceneStore(starterScene('Studio Demo'))
    const bounds = new THREE.Box3(new THREE.Vector3(-2, 0, -2), new THREE.Vector3(2, 2, 2))

    for (const preset of STUDIO_PRESETS) {
      const shot = computePresetCamera(preset, bounds, 16 / 9)
      store.edit(presetSceneOperations(preset, shot))
      const doc = store.getContentSnapshot()
      expect(doc.settings.background).toBe(preset.backdrop)
      expect(doc.settings.grid).toBe(preset.grid)
      expect(doc.settings.camera.fov).toBe(preset.camera.fov)
      const resolved = resolveLook(doc)
      expect(resolved.environment).toBe('studio')
      expect(resolved.sunIntensity).toBe(preset.look.sunIntensity)
      expect(resolved.shadows).toBe(preset.look.shadows)
    }

    // 1-click Reset Camera & Stage
    store.edit(resetStageOperations())
    const resetDoc = store.getContentSnapshot()
    expect(resetDoc.settings.background).toBe(DEFAULT_SCENE_BACKGROUND)
    expect(resetDoc.settings.grid).toBe(true)
    expect(resetDoc.settings.camera).toEqual(DEFAULT_RESET_CAMERA)
    const resetLook = resolveLook(resetDoc)
    expect(resetLook.exposure).toBe(DEFAULT_LOOK.exposure)
    expect(resetLook.sunIntensity).toBe(DEFAULT_LOOK.sunIntensity)
    expect(resetLook.shadows).toBe(DEFAULT_LOOK.shadows)

    // Undo restores the previous preset
    expect(store.getSnapshot().canUndo).toBe(true)
    store.history('undo')
    expect(store.getContentSnapshot().settings.background).toBe('#f5efe4')
  })

  it('creates a matte disposable clay material and clamps live exposure safely', () => {
    const clay = createClayMaterial()
    expect(clay.roughness).toBeGreaterThanOrEqual(0.85)
    expect(clay.metalness).toBe(0)
    expect(clay.side).toBe(THREE.DoubleSide)
    clay.dispose()

    expect(withExposure(DEFAULT_LOOK, 1.8).exposure).toBe(1.8)
    expect(withExposure(DEFAULT_LOOK, -5).exposure).toBe(0.05)
    expect(withExposure(DEFAULT_LOOK, 99).exposure).toBe(5)
    expect(withExposure(DEFAULT_LOOK, Number.NaN).exposure).toBe(DEFAULT_LOOK.exposure)

    const dir = rigLightDirection(45, 90)
    expect(dir.length()).toBeCloseTo(1, 5)
    expect(dir.x).toBeGreaterThan(0.5)
    expect(dir.y).toBeGreaterThan(0.5)
  })
})
