import * as THREE from 'three'
import { DEFAULT_LOOK, type Look } from './look'
import { DEFAULT_SCENE_BACKGROUND } from './viewportTheme'
import { frameShot, type Shot } from './shots'
import type { Operation, SceneDocument, Vec3 } from '../types'

export type StudioPresetId =
  | 'product-turntable'
  | 'isometric-clay'
  | 'dramatic-key'
  | 'soft-editorial'

/** Exact isometric elevation angle: atan(1 / sqrt(2)) ≈ 35.2643897° */
export const ISOMETRIC_ELEVATION_DEG =
  Math.round(THREE.MathUtils.radToDeg(Math.atan(1 / Math.SQRT2)) * 1000) / 1000

export interface DirectionalRigSpec {
  color: string
  intensity: number
  elevation: number
  azimuth: number
}

export interface StudioRigLights {
  fill: DirectionalRigSpec
  rim: DirectionalRigSpec
  hemisphereSky?: string
  hemisphereGround?: string
  hemisphereIntensity?: number
}

export interface StudioCameraSpec {
  azimuth: number
  elevation: number
  fov: number
  fill: number
}

export interface StudioPreset {
  id: StudioPresetId
  name: string
  tagline: string
  description: string
  backdrop: string
  swatches: [string, string, string]
  grid: boolean
  camera: StudioCameraSpec
  look: Partial<NonNullable<SceneDocument['settings']['look']>>
  lights: StudioRigLights
  defaults: {
    turntable: boolean
    turntableSpeedDeg: number
    clayOverride: boolean
  }
}

export interface StudioStageState {
  activePresetId: StudioPresetId | null
  clayOverride: boolean
  turntableEnabled: boolean
  turntableSpeedDeg: number
  stageRotationDeg: number
  exposure: number
}

export const DEFAULT_STUDIO_STAGE_STATE: StudioStageState = {
  activePresetId: null,
  clayOverride: false,
  turntableEnabled: false,
  turntableSpeedDeg: 20,
  stageRotationDeg: 0,
  exposure: DEFAULT_LOOK.exposure,
}

export const DEFAULT_RESET_CAMERA: Shot = {
  position: [7, 4.5, 8],
  target: [0, 1, 0],
  fov: 45,
}

export const STUDIO_PRESETS: readonly StudioPreset[] = [
  {
    id: 'product-turntable',
    name: 'Product Turntable',
    tagline: '3-point neutral sweep · turntable',
    description: 'Clean neutral studio sweep with balanced key, cool fill, crisp rim highlight, and smooth optional turntable rotation.',
    backdrop: '#eceff3',
    swatches: ['#eceff3', '#fffaf2', '#dce8f8'],
    grid: false,
    camera: {
      azimuth: 35,
      elevation: 18,
      fov: 38,
      fill: 0.78,
    },
    look: {
      environment: 'studio',
      sunElevation: 44,
      sunAzimuth: 55,
      sunIntensity: 2.8,
      sunColor: '#fffaf2',
      environmentIntensity: 0.85,
      shadows: 'soft',
      fog: 0,
      exposure: 1.05,
      ambientOcclusion: 0.85,
      bloom: 0,
      focusDistance: 0,
      saturation: 1.0,
      contrast: 1.02,
      warmth: 0,
      vignette: 0.08,
    },
    lights: {
      fill: { color: '#dce8f8', intensity: 0.95, elevation: 25, azimuth: 225 },
      rim: { color: '#ffffff', intensity: 1.35, elevation: 32, azimuth: 195 },
      hemisphereSky: '#f6f8fb',
      hemisphereGround: '#c4cad2',
      hemisphereIntensity: 0.42,
    },
    defaults: {
      turntable: true,
      turntableSpeedDeg: 20,
      clayOverride: false,
    },
  },
  {
    id: 'isometric-clay',
    name: 'Isometric Clay',
    tagline: '35.264° / 45° · matte clay override',
    description: 'Orthographic-like narrow-FOV isometric framing with a toggleable matte clay material override and soft ambient occlusion.',
    backdrop: '#dfe3e8',
    swatches: ['#dfe3e8', '#d8d4cc', '#b8c0cc'],
    grid: true,
    camera: {
      azimuth: 45,
      elevation: ISOMETRIC_ELEVATION_DEG,
      fov: 18,
      fill: 0.76,
    },
    look: {
      environment: 'studio',
      sunElevation: 56,
      sunAzimuth: 38,
      sunIntensity: 2.1,
      sunColor: '#fffdf8',
      environmentIntensity: 1.25,
      shadows: 'soft',
      fog: 0,
      exposure: 1.0,
      ambientOcclusion: 1.45,
      bloom: 0,
      focusDistance: 0,
      saturation: 0.85,
      contrast: 1.04,
      warmth: -0.02,
      vignette: 0.05,
    },
    lights: {
      fill: { color: '#d6dee8', intensity: 1.15, elevation: 30, azimuth: 215 },
      rim: { color: '#eef2f7', intensity: 0.55, elevation: 40, azimuth: 180 },
      hemisphereSky: '#ffffff',
      hemisphereGround: '#aeb5bf',
      hemisphereIntensity: 0.65,
    },
    defaults: {
      turntable: false,
      turntableSpeedDeg: 18,
      clayOverride: true,
    },
  },
  {
    id: 'dramatic-key',
    name: 'Dramatic Key',
    tagline: 'Warm key · cool rim · charcoal',
    description: 'High-contrast warm directional key with a cool edge rim, deep charcoal backdrop, and crisp sculptural shadows.',
    backdrop: '#14161a',
    swatches: ['#14161a', '#ffd199', '#7ab4ff'],
    grid: false,
    camera: {
      azimuth: 28,
      elevation: 14,
      fov: 34,
      fill: 0.82,
    },
    look: {
      environment: 'studio',
      sunElevation: 34,
      sunAzimuth: 68,
      sunIntensity: 4.4,
      sunColor: '#ffd199',
      environmentIntensity: 0.32,
      shadows: 'sharp',
      fog: 0,
      exposure: 0.95,
      ambientOcclusion: 1.15,
      bloom: 0.15,
      focusDistance: 0,
      saturation: 1.08,
      contrast: 1.22,
      warmth: 0.12,
      vignette: 0.32,
    },
    lights: {
      fill: { color: '#4d6488', intensity: 0.28, elevation: 15, azimuth: 250 },
      rim: { color: '#7ab4ff', intensity: 2.2, elevation: 28, azimuth: 210 },
      hemisphereSky: '#3b4a66',
      hemisphereGround: '#101218',
      hemisphereIntensity: 0.18,
    },
    defaults: {
      turntable: false,
      turntableSpeedDeg: 16,
      clayOverride: false,
    },
  },
  {
    id: 'soft-editorial',
    name: 'Soft Editorial',
    tagline: 'Warm daylight · paper-cream',
    description: 'Diffused warm daylight key with a broad soft fill, paper-cream backdrop, and calm editorial camera framing.',
    backdrop: '#f5efe4',
    swatches: ['#f5efe4', '#fff1d9', '#e5d5bc'],
    grid: false,
    camera: {
      azimuth: 24,
      elevation: 20,
      fov: 42,
      fill: 0.74,
    },
    look: {
      environment: 'studio',
      sunElevation: 52,
      sunAzimuth: 48,
      sunIntensity: 2.3,
      sunColor: '#fff1d9',
      environmentIntensity: 1.1,
      shadows: 'soft',
      fog: 0,
      exposure: 1.08,
      ambientOcclusion: 0.75,
      bloom: 0,
      focusDistance: 0,
      saturation: 0.94,
      contrast: 0.96,
      warmth: 0.14,
      vignette: 0.06,
    },
    lights: {
      fill: { color: '#f7e8d4', intensity: 1.25, elevation: 32, azimuth: 220 },
      rim: { color: '#fff7eb', intensity: 0.65, elevation: 24, azimuth: 185 },
      hemisphereSky: '#fff9ef',
      hemisphereGround: '#d8cbb7',
      hemisphereIntensity: 0.55,
    },
    defaults: {
      turntable: false,
      turntableSpeedDeg: 15,
      clayOverride: false,
    },
  },
] as const

export function getStudioPreset(id: StudioPresetId): StudioPreset {
  const preset = STUDIO_PRESETS.find(item => item.id === id)
  if (!preset) throw new Error(`Unknown studio preset: ${id}`)
  return preset
}

/** Compute the framed camera shot for a preset around the given world bounds. */
export function computePresetCamera(
  preset: StudioPreset,
  bounds: THREE.Box3 | null,
  aspect = 16 / 9,
): Shot {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 16 / 9
  const sphere =
    bounds && !bounds.isEmpty()
      ? bounds.getBoundingSphere(new THREE.Sphere())
      : new THREE.Sphere(new THREE.Vector3(0, 0.8, 0), 2.2)
  return frameShot(
    {
      azimuth: preset.camera.azimuth,
      elevation: preset.camera.elevation,
      fov: preset.camera.fov,
      fill: preset.camera.fill,
    },
    sphere,
    safeAspect,
    preset.camera.fov,
  )
}

/** Orbit a camera's position horizontally around its target by deltaDeg degrees. */
export function orbitCameraByAngle(
  camera: { position: Vec3; target: Vec3; fov?: number },
  deltaDeg: number,
): Shot {
  const rad = THREE.MathUtils.degToRad(deltaDeg)
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const dx = camera.position[0] - camera.target[0]
  const dy = camera.position[1] - camera.target[1]
  const dz = camera.position[2] - camera.target[2]
  const rx = dx * cos + dz * sin
  const rz = -dx * sin + dz * cos
  const round = (n: number) => Math.round(n * 10000) / 10000
  return {
    position: [
      round(camera.target[0] + rx),
      round(camera.target[1] + dy),
      round(camera.target[2] + rz),
    ],
    target: [...camera.target] as Vec3,
    fov: camera.fov ?? 45,
  }
}

/** Build atomic scene operations to apply a studio preset to the active SceneDocument. */
export function presetSceneOperations(
  preset: StudioPreset,
  camera: Shot,
): Operation[] {
  return [
    {
      op: 'settings',
      settings: {
        background: preset.backdrop,
        grid: preset.grid,
        camera: {
          position: [...camera.position] as Vec3,
          target: [...camera.target] as Vec3,
          fov: camera.fov,
        },
        look: {
          ...preset.look,
          studioPreset: preset.id,
          clayOverride: preset.defaults.clayOverride,
        },
      },
    },
  ]
}

/** Build atomic scene operations for the 1-click "Reset Camera & Stage" button. */
export function resetStageOperations(
  camera: Shot = DEFAULT_RESET_CAMERA,
): Operation[] {
  const resetLook: NonNullable<SceneDocument['settings']['look']> = {
    environment: DEFAULT_LOOK.environment,
    sunElevation: DEFAULT_LOOK.sunElevation,
    sunAzimuth: DEFAULT_LOOK.sunAzimuth,
    sunIntensity: DEFAULT_LOOK.sunIntensity,
    environmentIntensity: DEFAULT_LOOK.environmentIntensity,
    haze: DEFAULT_LOOK.haze,
    clouds: DEFAULT_LOOK.clouds,
    shadows: DEFAULT_LOOK.shadows,
    fog: DEFAULT_LOOK.fog,
    exposure: DEFAULT_LOOK.exposure,
    ambientOcclusion: DEFAULT_LOOK.ambientOcclusion,
    bloom: DEFAULT_LOOK.bloom,
    focusDistance: DEFAULT_LOOK.focusDistance,
    aperture: DEFAULT_LOOK.aperture,
    lightShafts: DEFAULT_LOOK.lightShafts,
    saturation: DEFAULT_LOOK.saturation,
    contrast: DEFAULT_LOOK.contrast,
    warmth: DEFAULT_LOOK.warmth,
    vignette: DEFAULT_LOOK.vignette,
    stars: DEFAULT_LOOK.stars,
    studioPreset: null,
    clayOverride: false,
  }
  return [
    {
      op: 'settings',
      settings: {
        background: DEFAULT_SCENE_BACKGROUND,
        grid: true,
        camera: {
          position: [...camera.position] as Vec3,
          target: [...camera.target] as Vec3,
          fov: camera.fov,
        },
        look: resetLook,
      },
    },
  ]
}

/** Create the shared matte clay material used by the Isometric Clay override toggle. */
export function createClayMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    name: 'Pure3D Isometric Clay',
    color: new THREE.Color('#d8d4cc'),
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.DoubleSide,
  })
  return material
}

/** Compute a unit direction vector from elevation & azimuth in degrees. */
export function rigLightDirection(elevation: number, azimuth: number): THREE.Vector3 {
  return new THREE.Vector3().setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(90 - elevation),
    THREE.MathUtils.degToRad(azimuth),
  )
}

/** Resolve effective Look with live exposure override applied cleanly. */
export function withExposure(look: Look, exposure: number): Look {
  const clamped = Math.min(5, Math.max(0.05, Number.isFinite(exposure) ? exposure : look.exposure))
  return { ...look, exposure: clamped }
}
