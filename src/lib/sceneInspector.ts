import * as THREE from 'three'
import type { SceneDocument } from '../types'

export const MAX_INSPECT_FILE_BYTES = 128 * 1024 * 1024 // 128 MiB
export const MAX_GLTF_JSON_BYTES = 32 * 1024 * 1024 // 32 MiB
export const MAX_USDA_TEXT_BYTES = 16 * 1024 * 1024 // 16 MiB
export const MAX_ZIP_ENTRIES = 10_000
export const MAX_TREE_NODES = 2_000
const MAX_GLB_CHUNKS = 64
const MAX_TREE_DEPTH = 128

const GLB_MAGIC = 0x46546c67 // 'glTF'
const GLB_CHUNK_JSON = 0x4e4f534a // 'JSON'
const GLB_CHUNK_BIN = 0x004e4942 // 'BIN\0'
const ZIP_EOCD_SIG = 0x06054b50
const ZIP_CD_SIG = 0x02014b50
const ZIP_LOCAL_SIG = 0x04034b50

export type AssetFormat = 'glTF 2.0' | 'GLB' | 'USDZ' | 'USDA' | 'Pure3D Scene'

export interface InspectedMaterial {
  index: number
  name: string
  baseColor: string
  metallic: number | null
  roughness: number | null
  alphaMode?: string
  doubleSided?: boolean
  textures: string[]
}

export interface InspectedNode {
  id: string
  name: string
  kind: string
  meshIndex?: number
  children: InspectedNode[]
}

export interface InspectedBounds {
  min: [number, number, number]
  max: [number, number, number]
  size: [number, number, number]
  center: [number, number, number]
}

export interface InspectedAssetEntry {
  path: string
  size: number
  compressionMethod: number
  kind: 'usda' | 'usdc' | 'texture' | 'other'
}

export interface SceneInspectionIssue {
  severity: 'warning' | 'error'
  code: string
  message: string
  action?: string
}

export interface SceneInspectionReport {
  sourceName: string
  format: AssetFormat
  fileSizeBytes: number | null
  generator?: string
  version?: string
  meshCount: number
  vertexCount: number
  triangleCount: number
  materialCount: number
  materials: InspectedMaterial[]
  textureCount: number
  animationCount: number
  animationNames: string[]
  bounds: InspectedBounds | null
  hierarchy: InspectedNode[]
  assets: InspectedAssetEntry[]
  issues: SceneInspectionIssue[]
  canLoadIntoViewport: boolean
  notes: string[]
}

export class SceneInspectionError extends Error {
  readonly code: string
  readonly action: string

  constructor(code: string, message: string, action: string) {
    super(message)
    this.name = 'SceneInspectionError'
    this.code = code
    this.action = action
  }
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return 'Live scene'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function assertInspectFileSize(name: string, sizeBytes: number): void {
  if (sizeBytes === 0) {
    throw new SceneInspectionError(
      'EMPTY_FILE',
      `"${name}" is empty (0 bytes).`,
      'Choose a non-empty .gltf, .glb, .usdz, or .usda file.',
    )
  }
  const lower = name.toLowerCase()
  const limit = lower.endsWith('.usda')
    ? MAX_USDA_TEXT_BYTES
    : lower.endsWith('.gltf')
    ? MAX_GLTF_JSON_BYTES
    : MAX_INSPECT_FILE_BYTES
  if (sizeBytes > limit) {
    throw new SceneInspectionError(
      'FILE_TOO_LARGE',
      `"${name}" (${formatBytes(sizeBytes)}) exceeds the ${formatBytes(limit)} inspection limit.`,
      `Reduce the file size below ${formatBytes(limit)} before inspecting.`,
    )
  }
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function boxToBounds(box: THREE.Box3): InspectedBounds | null {
  if (box.isEmpty()) return null
  const values = [
    box.min.x,
    box.min.y,
    box.min.z,
    box.max.x,
    box.max.y,
    box.max.z,
  ]
  if (!values.every(Number.isFinite)) return null
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  return {
    min: [round3(box.min.x), round3(box.min.y), round3(box.min.z)],
    max: [round3(box.max.x), round3(box.max.y), round3(box.max.z)],
    size: [round3(size.x), round3(size.y), round3(size.z)],
    center: [round3(center.x), round3(center.y), round3(center.z)],
  }
}

function linearRgbToHex(rgb: readonly number[]): string {
  const r = Number.isFinite(rgb[0]) ? Math.min(1, Math.max(0, rgb[0])) : 1
  const g = Number.isFinite(rgb[1]) ? Math.min(1, Math.max(0, rgb[1])) : 1
  const b = Number.isFinite(rgb[2]) ? Math.min(1, Math.max(0, rgb[2])) : 1
  const color = new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace)
  return `#${color.getHexString()}`
}

function srgbTupleToHex(rgb: readonly number[]): string {
  const r = Number.isFinite(rgb[0]) ? Math.min(1, Math.max(0, rgb[0])) : 0.8
  const g = Number.isFinite(rgb[1]) ? Math.min(1, Math.max(0, rgb[1])) : 0.8
  const b = Number.isFinite(rgb[2]) ? Math.min(1, Math.max(0, rgb[2])) : 0.8
  const toByte = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0')
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asNonNegativeInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return null
  return value
}

function asVec3(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length < 3) return null
  const [x, y, z] = value
  if (
    typeof x === 'number' &&
    typeof y === 'number' &&
    typeof z === 'number' &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(z)
  ) {
    return [x, y, z]
  }
  return null
}

function decodedDataUriByteLength(uri: string): number | null {
  if (!uri.startsWith('data:')) return null
  const comma = uri.indexOf(',')
  if (comma < 0) return null
  const meta = uri.slice(5, comma)
  const payload = uri.slice(comma + 1)
  if (/;base64$/i.test(meta)) {
    const clean = payload.replace(/\s+/g, '')
    if (clean.length === 0) return 0
    if (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null
    const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
    return (clean.length / 4) * 3 - pad
  }
  try {
    return new TextEncoder().encode(decodeURIComponent(payload)).byteLength
  } catch {
    return null
  }
}

const GLTF_COMPONENT_BYTES: Record<number, number> = {
  5120: 1, // BYTE
  5121: 1, // UNSIGNED_BYTE
  5122: 2, // SHORT
  5123: 2, // UNSIGNED_SHORT
  5125: 4, // UNSIGNED_INT
  5126: 4, // FLOAT
}

const GLTF_TYPE_COMPONENTS: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
}

function accessorElementBytes(componentType: unknown, type: unknown): number | null {
  if (typeof componentType !== 'number' || typeof type !== 'string') return null
  const compSize = GLTF_COMPONENT_BYTES[componentType]
  const compCount = GLTF_TYPE_COMPONENTS[type]
  if (!compSize || !compCount) return null
  return compSize * compCount
}

/**
 * Parse a glTF/GLB via Three's GLTFLoader with a dedicated LoadingManager that tracks
 * and revokes any Blob URLs created for embedded textures if decoding fails or completes.
 */
export async function parseGltfSafely(
  data: ArrayBuffer | string,
): Promise<{
  scene: THREE.Group
  scenes: THREE.Group[]
  animations: THREE.AnimationClip[]
  parser: { getDependencies: (type: string) => Promise<unknown[]> }
  revokePendingUrls: () => void
}> {
  const trackedBlobUrls = new Set<string>()
  const manager = new THREE.LoadingManager()
  manager.setURLModifier(url => {
    if (url.startsWith('blob:')) trackedBlobUrls.add(url)
    return url
  })
  const revokePendingUrls = () => {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      for (const url of trackedBlobUrls) {
        try {
          URL.revokeObjectURL(url)
        } catch {
          // ignore already-revoked URLs
        }
      }
    }
    trackedBlobUrls.clear()
  }
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  try {
    const loaded = await new GLTFLoader(manager).parseAsync(data, '')
    return {
      scene: loaded.scene,
      scenes: loaded.scenes ?? [loaded.scene],
      animations: loaded.animations ?? [],
      parser: loaded.parser,
      revokePendingUrls,
    }
  } catch (error) {
    revokePendingUrls()
    throw error
  }
}

function primitiveTriangles(count: number, mode: number): number {
  if (count <= 0) return 0
  if (mode === 4) return Math.floor(count / 3) // TRIANGLES
  if (mode === 5 || mode === 6) return count >= 3 ? count - 2 : 0 // TRIANGLE_STRIP / TRIANGLE_FAN
  return 0
}

function nodeMatrixFromGltf(node: Record<string, unknown>): THREE.Matrix4 {
  const matrix = new THREE.Matrix4()
  if (Array.isArray(node.matrix) && node.matrix.length === 16 && node.matrix.every(n => typeof n === 'number' && Number.isFinite(n))) {
    matrix.fromArray(node.matrix as number[])
    return matrix
  }
  const t = asVec3(node.translation) ?? [0, 0, 0]
  const s = asVec3(node.scale) ?? [1, 1, 1]
  const q =
    Array.isArray(node.rotation) &&
    node.rotation.length === 4 &&
    node.rotation.every(n => typeof n === 'number' && Number.isFinite(n))
      ? new THREE.Quaternion(
          node.rotation[0] as number,
          node.rotation[1] as number,
          node.rotation[2] as number,
          node.rotation[3] as number,
        ).normalize()
      : new THREE.Quaternion()
  matrix.compose(
    new THREE.Vector3(t[0], t[1], t[2]),
    q,
    new THREE.Vector3(s[0], s[1], s[2]),
  )
  return matrix
}

interface GltfInspectContext {
  format: 'GLB' | 'glTF 2.0'
  sourceName: string
  fileSizeBytes: number
  binChunkByteLength?: number
  extraIssues?: SceneInspectionIssue[]
}

export function inspectGLTFJson(
  json: unknown,
  context: GltfInspectContext,
): SceneInspectionReport {
  if (!isPlainObject(json)) {
    throw new SceneInspectionError(
      'INVALID_GLTF_ROOT',
      'glTF root must be a JSON object.',
      'Check that the file is a valid glTF 2.0 JSON document or binary .glb container.',
    )
  }

  const issues: SceneInspectionIssue[] = [...(context.extraIssues ?? [])]
  const notes: string[] = []
  const asset = isPlainObject(json.asset) ? json.asset : null
  const version = typeof asset?.version === 'string' ? asset.version : undefined
  const generator = typeof asset?.generator === 'string' ? asset.generator : undefined

  if (!version) {
    issues.push({
      severity: 'error',
      code: 'MISSING_GLTF_VERSION',
      message: 'Missing required glTF asset.version field.',
      action: 'Re-export the asset as glTF 2.0 or binary GLB.',
    })
  } else if (!version.startsWith('2.')) {
    issues.push({
      severity: 'error',
      code: 'UNSUPPORTED_GLTF_VERSION',
      message: `Unsupported glTF version "${version}". Only glTF 2.0 is supported.`,
      action: 'Convert the file to glTF 2.0 / GLB before loading.',
    })
  }

  const accessors = Array.isArray(json.accessors) ? json.accessors : []
  const meshes = Array.isArray(json.meshes) ? json.meshes : []
  const rawMaterials = Array.isArray(json.materials) ? json.materials : []
  const rawTextures = Array.isArray(json.textures) ? json.textures : []
  const rawImages = Array.isArray(json.images) ? json.images : []
  const rawBuffers = Array.isArray(json.buffers) ? json.buffers : []
  const rawAnimations = Array.isArray(json.animations) ? json.animations : []
  const rawNodes = Array.isArray(json.nodes) ? json.nodes : []
  const rawScenes = Array.isArray(json.scenes) ? json.scenes : []
  const rawSkins = Array.isArray(json.skins) ? json.skins : []

  // Detect external URI resources
  const externalResources: string[] = []
  let hasExternalBuffer = false
  for (const buf of rawBuffers) {
    if (isPlainObject(buf) && typeof buf.uri === 'string' && buf.uri.length > 0 && !buf.uri.startsWith('data:')) {
      externalResources.push(buf.uri)
      hasExternalBuffer = true
    }
  }
  for (const img of rawImages) {
    if (isPlainObject(img) && typeof img.uri === 'string' && img.uri.length > 0 && !img.uri.startsWith('data:')) {
      externalResources.push(img.uri)
    }
  }
  if (externalResources.length > 0) {
    const sample = externalResources.slice(0, 3).join(', ')
    const extra = externalResources.length > 3 ? ` (+${externalResources.length - 3} more)` : ''
    issues.push({
      severity: 'error',
      code: 'EXTERNAL_RESOURCES',
      message: `References external ${hasExternalBuffer ? 'buffer/asset' : 'image'} file(s): ${sample}${extra}.`,
      action: 'Pack external buffers and textures into a self-contained .glb or inline data URIs to load in the viewport.',
    })
  }

  // Validate buffer byteLengths (GLB BIN & inline data URIs), bufferViews, and accessors
  const effectiveBufferLengths: Array<number | null> = rawBuffers.map((buf, bufIdx) => {
    if (!isPlainObject(buf)) return null
    const declared = asNonNegativeInt(buf.byteLength)
    if (declared === null) return null
    if (context.format === 'GLB' && bufIdx === 0 && !buf.uri) {
      const binLen = context.binChunkByteLength ?? 0
      if (declared > binLen) {
        issues.push({
          severity: 'error',
          code: 'GLB_BUFFER_TRUNCATED',
          message: `glTF buffer #0 declares ${declared} bytes, exceeding embedded GLB BIN chunk (${binLen} bytes).`,
          action: 'Re-export the binary .glb file.',
        })
        return binLen
      }
      // Enforce declared byteLength (do not allow views to read into trailing 4-byte BIN padding)
      return declared
    }
    if (typeof buf.uri === 'string' && buf.uri.startsWith('data:')) {
      const decodedLen = decodedDataUriByteLength(buf.uri)
      if (decodedLen === null || declared > decodedLen) {
        issues.push({
          severity: 'error',
          code: 'INVALID_DATA_URI_BUFFER',
          message: `Inline data URI buffer #${bufIdx} is malformed or shorter than declared ${declared} bytes.`,
          action: 'Re-export the glTF file with valid embedded base64 buffers.',
        })
        return decodedLen ?? 0
      }
      return declared
    }
    return declared
  })

  const rawBufferViews = Array.isArray(json.bufferViews) ? json.bufferViews : []
  const validatedViews: Array<{ byteLength: number; byteStride: number | null } | null> = []
  let bufferViewFailed = false
  for (let i = 0; i < rawBufferViews.length; i++) {
    const bv = rawBufferViews[i]
    if (!isPlainObject(bv)) {
      validatedViews.push(null)
      continue
    }
    const bufIndex = asNonNegativeInt(bv.buffer)
    const byteOffset = bv.byteOffset === undefined ? 0 : asNonNegativeInt(bv.byteOffset)
    const byteLength = asNonNegativeInt(bv.byteLength)
    const byteStride = bv.byteStride === undefined ? null : asNonNegativeInt(bv.byteStride)
    if (bufIndex === null || bufIndex >= rawBuffers.length || byteOffset === null || byteLength === null) {
      if (!bufferViewFailed) {
        bufferViewFailed = true
        issues.push({
          severity: 'error',
          code: 'INVALID_BUFFER_VIEW',
          message: `glTF bufferView #${i} has an invalid buffer index or byte range.`,
          action: 'Re-export the model from a glTF 2.0 compliant tool.',
        })
      }
      validatedViews.push(null)
      continue
    }
    const availableLen = effectiveBufferLengths[bufIndex] ?? null
    if (availableLen !== null && (byteOffset > availableLen || byteLength > availableLen - byteOffset)) {
      if (!bufferViewFailed) {
        bufferViewFailed = true
        issues.push({
          severity: 'error',
          code: 'BUFFER_VIEW_OUT_OF_BOUNDS',
          message: `glTF bufferView #${i} (offset ${byteOffset}, length ${byteLength}) exceeds available buffer length (${availableLen} bytes).`,
          action: 'The binary buffer appears truncated or misaligned; re-export the asset.',
        })
      }
      validatedViews.push(null)
      continue
    }
    validatedViews.push({ byteLength, byteStride })
  }

  // Validate accessor & sparse-accessor bounds against their bufferViews
  for (let i = 0; i < accessors.length; i++) {
    const acc = accessors[i]
    if (!isPlainObject(acc)) continue
    const count = asNonNegativeInt(acc.count)
    const elemBytes = accessorElementBytes(acc.componentType, acc.type)
    if (count === null || elemBytes === null) {
      issues.push({
        severity: 'error',
        code: 'INVALID_ACCESSOR',
        message: `glTF accessor #${i} has an invalid count, componentType, or type.`,
        action: 'Re-export the model from a glTF 2.0 compliant tool.',
      })
      break
    }
    if (acc.bufferView !== undefined) {
      const bvIdx = asNonNegativeInt(acc.bufferView)
      const accOffset = acc.byteOffset === undefined ? 0 : asNonNegativeInt(acc.byteOffset)
      const viewInfo = bvIdx !== null && bvIdx < validatedViews.length ? validatedViews[bvIdx] : null
      if (bvIdx === null || accOffset === null || !viewInfo) {
        issues.push({
          severity: 'error',
          code: 'INVALID_ACCESSOR_VIEW',
          message: `glTF accessor #${i} references an invalid bufferView or byteOffset.`,
          action: 'Re-export the asset with valid accessor buffer views.',
        })
        break
      }
      const stride = viewInfo.byteStride ?? elemBytes
      const requiredBytes = count === 0 ? 0 : stride * (count - 1) + elemBytes
      if (stride < elemBytes || accOffset > viewInfo.byteLength || requiredBytes > viewInfo.byteLength - accOffset) {
        issues.push({
          severity: 'error',
          code: 'ACCESSOR_OUT_OF_BOUNDS',
          message: `glTF accessor #${i} requires ${requiredBytes} bytes at offset ${accOffset}, exceeding bufferView length (${viewInfo.byteLength} bytes).`,
          action: 'The binary buffer or accessor offsets are corrupted; re-export the asset.',
        })
        break
      }
    }
    if (isPlainObject(acc.sparse)) {
      const sp = acc.sparse
      const spCount = asNonNegativeInt(sp.count)
      const spIndices = isPlainObject(sp.indices) ? sp.indices : null
      const spValues = isPlainObject(sp.values) ? sp.values : null
      const idxBytes = spIndices && typeof spIndices.componentType === 'number' ? GLTF_COMPONENT_BYTES[spIndices.componentType] ?? null : null
      const idxViewIdx = spIndices ? asNonNegativeInt(spIndices.bufferView) : null
      const idxOff = spIndices ? (spIndices.byteOffset === undefined ? 0 : asNonNegativeInt(spIndices.byteOffset)) : null
      const valViewIdx = spValues ? asNonNegativeInt(spValues.bufferView) : null
      const valOff = spValues ? (spValues.byteOffset === undefined ? 0 : asNonNegativeInt(spValues.byteOffset)) : null
      const idxView = idxViewIdx !== null && idxViewIdx < validatedViews.length ? validatedViews[idxViewIdx] : null
      const valView = valViewIdx !== null && valViewIdx < validatedViews.length ? validatedViews[valViewIdx] : null
      if (
        spCount === null ||
        spCount > count ||
        !idxBytes ||
        idxOff === null ||
        valOff === null ||
        !idxView ||
        !valView ||
        idxOff > idxView.byteLength ||
        spCount * idxBytes > idxView.byteLength - idxOff ||
        valOff > valView.byteLength ||
        spCount * elemBytes > valView.byteLength - valOff
      ) {
        issues.push({
          severity: 'error',
          code: 'SPARSE_ACCESSOR_OUT_OF_BOUNDS',
          message: `glTF accessor #${i} has out-of-bounds sparse indices or values.`,
          action: 'Re-export the asset with valid sparse accessor buffers.',
        })
        break
      }
    }
  }

  // Detect required extensions that standard GLTFLoader cannot decode without extra decoders
  const unsupportedExtensions = new Set([
    'KHR_draco_mesh_compression',
    'EXT_meshopt_compression',
    'KHR_texture_basisu',
  ])
  if (Array.isArray(json.extensionsRequired)) {
    const blocked = json.extensionsRequired.filter(
      (ext): ext is string => typeof ext === 'string' && unsupportedExtensions.has(ext),
    )
    if (blocked.length > 0) {
      issues.push({
        severity: 'warning',
        code: 'REQUIRED_COMPRESSION_EXTENSION',
        message: `Requires compressed extension(s): ${blocked.join(', ')}.`,
        action: 'Re-export without Draco/Meshopt/KTX2 compression for direct viewport loading.',
      })
    }
  }

  // Parse meshes, vertices, triangles, and local bounding boxes
  let vertexCount = 0
  let triangleCount = 0
  let primitiveCount = 0
  let hasMorphTargets = false
  const meshBoxes: Array<THREE.Box3 | null> = []

  for (let m = 0; m < meshes.length; m++) {
    const mesh = meshes[m]
    if (!isPlainObject(mesh) || !Array.isArray(mesh.primitives)) {
      meshBoxes.push(null)
      continue
    }
    const meshBox = new THREE.Box3()
    for (const prim of mesh.primitives) {
      if (!isPlainObject(prim)) continue
      primitiveCount += 1
      if (Array.isArray(prim.targets) && prim.targets.length > 0) hasMorphTargets = true
      const attrs = isPlainObject(prim.attributes) ? prim.attributes : null
      const posIdx = attrs ? asNonNegativeInt(attrs.POSITION) : null
      let posCount = 0
      if (posIdx !== null && posIdx < accessors.length && isPlainObject(accessors[posIdx])) {
        const posAcc = accessors[posIdx] as Record<string, unknown>
        posCount = asNonNegativeInt(posAcc.count) ?? 0
        vertexCount += posCount
        const min = asVec3(posAcc.min)
        const max = asVec3(posAcc.max)
        if (min && max) {
          meshBox.expandByPoint(new THREE.Vector3(min[0], min[1], min[2]))
          meshBox.expandByPoint(new THREE.Vector3(max[0], max[1], max[2]))
        }
      }
      const mode = typeof prim.mode === 'number' && Number.isInteger(prim.mode) ? prim.mode : 4
      const idxAccIndex = asNonNegativeInt(prim.indices)
      let indexCount = posCount
      if (idxAccIndex !== null && idxAccIndex < accessors.length && isPlainObject(accessors[idxAccIndex])) {
        indexCount = asNonNegativeInt((accessors[idxAccIndex] as Record<string, unknown>).count) ?? 0
      }
      triangleCount += primitiveTriangles(indexCount, mode)
    }
    meshBoxes.push(meshBox.isEmpty() ? null : meshBox)
  }

  if (primitiveCount > meshes.length) {
    notes.push(`${meshes.length} meshes (${primitiveCount} primitives)`)
  }
  if (rawSkins.length > 0 || hasMorphTargets || rawAnimations.length > 0) {
    const features: string[] = []
    if (rawSkins.length > 0) features.push(`${rawSkins.length} skin${rawSkins.length === 1 ? '' : 's'}`)
    if (hasMorphTargets) features.push('morph targets')
    if (rawAnimations.length > 0) features.push(`${rawAnimations.length} animation${rawAnimations.length === 1 ? '' : 's'}`)
    notes.push(`Contains ${features.join(', ')} — previewable in viewport; editable mesh import supports static geometry.`)
  }
  if (context.binChunkByteLength !== undefined) {
    notes.push(`Embedded binary buffer: ${formatBytes(context.binChunkByteLength)}`)
  }

  // Parse materials
  const materials: InspectedMaterial[] = rawMaterials.map((raw, index) => {
    const mat = isPlainObject(raw) ? raw : {}
    const pbr = isPlainObject(mat.pbrMetallicRoughness) ? mat.pbrMetallicRoughness : null
    const baseColorFactor =
      pbr && Array.isArray(pbr.baseColorFactor) && pbr.baseColorFactor.length >= 3
        ? (pbr.baseColorFactor as number[])
        : [1, 1, 1]
    const textures: string[] = []
    if (pbr && isPlainObject(pbr.baseColorTexture)) textures.push('baseColor')
    if (pbr && isPlainObject(pbr.metallicRoughnessTexture)) textures.push('metallicRoughness')
    if (isPlainObject(mat.normalTexture)) textures.push('normal')
    if (isPlainObject(mat.occlusionTexture)) textures.push('occlusion')
    if (isPlainObject(mat.emissiveTexture)) textures.push('emissive')

    const unlit = isPlainObject(mat.extensions) && 'KHR_materials_unlit' in mat.extensions
    const metallic =
      unlit
        ? 0
        : pbr && typeof pbr.metallicFactor === 'number' && Number.isFinite(pbr.metallicFactor)
        ? round3(Math.min(1, Math.max(0, pbr.metallicFactor)))
        : pbr
        ? 1
        : null
    const roughness =
      unlit
        ? 1
        : pbr && typeof pbr.roughnessFactor === 'number' && Number.isFinite(pbr.roughnessFactor)
        ? round3(Math.min(1, Math.max(0, pbr.roughnessFactor)))
        : pbr
        ? 1
        : null

    return {
      index,
      name: typeof mat.name === 'string' && mat.name.trim() ? mat.name.trim() : `Material ${index + 1}`,
      baseColor: linearRgbToHex(baseColorFactor),
      metallic,
      roughness,
      alphaMode: typeof mat.alphaMode === 'string' ? mat.alphaMode : 'OPAQUE',
      doubleSided: mat.doubleSided === true,
      textures,
    }
  })

  // Walk hierarchy + compute world bounds with cycle & node-count protection
  const worldBox = new THREE.Box3()
  let visitedTotal = 0
  let truncatedHierarchy = false

  const buildNode = (
    nodeIndex: number,
    parentMatrix: THREE.Matrix4,
    ancestors: Set<number>,
    depth: number,
  ): InspectedNode | null => {
    if (nodeIndex < 0 || nodeIndex >= rawNodes.length) return null
    if (ancestors.has(nodeIndex)) {
      issues.push({
        severity: 'warning',
        code: 'CYCLIC_NODE_GRAPH',
        message: `Cycle detected at glTF node #${nodeIndex}; cycle branch skipped.`,
        action: 'Repair the scene hierarchy in your 3D exporter.',
      })
      return null
    }
    if (visitedTotal >= MAX_TREE_NODES || depth > MAX_TREE_DEPTH) {
      truncatedHierarchy = true
      return null
    }
    visitedTotal += 1
    const raw = rawNodes[nodeIndex]
    const nodeObj = isPlainObject(raw) ? raw : {}
    const local = nodeMatrixFromGltf(nodeObj)
    const world = new THREE.Matrix4().multiplyMatrices(parentMatrix, local)

    const meshIndex = asNonNegativeInt(nodeObj.mesh)
    if (meshIndex !== null && meshIndex < meshBoxes.length) {
      const localBox = meshBoxes[meshIndex]
      if (localBox) {
        const transformed = localBox.clone().applyMatrix4(world)
        worldBox.union(transformed)
      }
    }

    const kind =
      meshIndex !== null
        ? 'mesh'
        : asNonNegativeInt(nodeObj.camera) !== null
        ? 'camera'
        : asNonNegativeInt(nodeObj.skin) !== null
        ? 'skeleton'
        : 'group'

    const nextAncestors = new Set(ancestors)
    nextAncestors.add(nodeIndex)
    const children: InspectedNode[] = []
    if (Array.isArray(nodeObj.children)) {
      for (const childRef of nodeObj.children) {
        const idx = asNonNegativeInt(childRef)
        if (idx === null) continue
        const child = buildNode(idx, world, nextAncestors, depth + 1)
        if (child) children.push(child)
      }
    }

    const fallbackName =
      meshIndex !== null && isPlainObject(meshes[meshIndex]) && typeof meshes[meshIndex].name === 'string' && meshes[meshIndex].name
        ? String(meshes[meshIndex].name)
        : `Node ${nodeIndex}`

    return {
      id: `gltf-node-${nodeIndex}`,
      name: typeof nodeObj.name === 'string' && nodeObj.name.trim() ? nodeObj.name.trim() : fallbackName,
      kind,
      ...(meshIndex !== null ? { meshIndex } : {}),
      children,
    }
  }

  const hierarchy: InspectedNode[] = []
  const sceneIdx = asNonNegativeInt(json.scene) ?? 0
  const activeScene =
    rawScenes.length > 0 && isPlainObject(rawScenes[sceneIdx])
      ? (rawScenes[sceneIdx] as Record<string, unknown>)
      : rawScenes.length > 0 && isPlainObject(rawScenes[0])
      ? (rawScenes[0] as Record<string, unknown>)
      : null

  const identity = new THREE.Matrix4()
  if (activeScene && Array.isArray(activeScene.nodes)) {
    for (const rootRef of activeScene.nodes) {
      const idx = asNonNegativeInt(rootRef)
      if (idx === null) continue
      const built = buildNode(idx, identity, new Set(), 0)
      if (built) hierarchy.push(built)
    }
  } else if (rawNodes.length > 0) {
    // Infer root nodes (not referenced as children)
    const childIndices = new Set<number>()
    for (const raw of rawNodes) {
      if (isPlainObject(raw) && Array.isArray(raw.children)) {
        for (const c of raw.children) {
          const idx = asNonNegativeInt(c)
          if (idx !== null) childIndices.add(idx)
        }
      }
    }
    for (let i = 0; i < rawNodes.length; i++) {
      if (!childIndices.has(i)) {
        const built = buildNode(i, identity, new Set(), 0)
        if (built) hierarchy.push(built)
      }
    }
  }

  // Fallback to raw local mesh bounds if nodes didn't reference meshes
  if (worldBox.isEmpty()) {
    for (const box of meshBoxes) {
      if (box) worldBox.union(box)
    }
  }

  if (truncatedHierarchy) {
    notes.push(`Hierarchy display capped at ${MAX_TREE_NODES} nodes.`)
  }

  const animationNames = rawAnimations.map((anim, i) =>
    isPlainObject(anim) && typeof anim.name === 'string' && anim.name.trim()
      ? anim.name.trim()
      : `Animation ${i + 1}`,
  )

  const textureCount = Math.max(rawTextures.length, rawImages.length)
  const assets: InspectedAssetEntry[] = externalResources.map(uri => ({
    path: uri,
    size: 0,
    compressionMethod: 0,
    kind: /\.(png|jpe?g|webp|ktx2|exr|hdr)$/i.test(uri) ? 'texture' : 'other',
  }))

  const hasFatalError = issues.some(issue => issue.severity === 'error')
  const hasCompressionBlocker = issues.some(issue => issue.code === 'REQUIRED_COMPRESSION_EXTENSION')

  return {
    sourceName: context.sourceName,
    format: context.format,
    fileSizeBytes: context.fileSizeBytes,
    generator,
    version,
    meshCount: meshes.length,
    vertexCount,
    triangleCount,
    materialCount: materials.length,
    materials,
    textureCount,
    animationCount: rawAnimations.length,
    animationNames,
    bounds: boxToBounds(worldBox),
    hierarchy,
    assets,
    issues,
    canLoadIntoViewport: !hasFatalError && !hasCompressionBlocker,
    notes,
  }
}

export interface ParsedGlbContainer {
  json: unknown
  jsonByteLength: number
  binChunkByteLength?: number
  warnings: SceneInspectionIssue[]
}

export function parseGlbChunks(
  buffer: ArrayBuffer,
  sourceName = 'model.glb',
): ParsedGlbContainer {
  if (buffer.byteLength === 0) {
    throw new SceneInspectionError(
      'EMPTY_FILE',
      `"${sourceName}" is empty (0 bytes).`,
      'Select a valid binary .glb file.',
    )
  }
  if (buffer.byteLength > MAX_INSPECT_FILE_BYTES) {
    throw new SceneInspectionError(
      'FILE_TOO_LARGE',
      `"${sourceName}" (${formatBytes(buffer.byteLength)}) exceeds the ${formatBytes(MAX_INSPECT_FILE_BYTES)} inspection limit.`,
      'Decimate or compress the model below 128 MB before inspecting.',
    )
  }
  if (buffer.byteLength < 12) {
    throw new SceneInspectionError(
      'TRUNCATED_GLB_HEADER',
      `"${sourceName}" is too small (${buffer.byteLength} bytes) to contain a 12-byte GLB header.`,
      'Verify the file finished downloading or re-export as binary GLB.',
    )
  }

  const view = new DataView(buffer)
  const magic = view.getUint32(0, true)
  if (magic !== GLB_MAGIC) {
    throw new SceneInspectionError(
      'INVALID_GLB_MAGIC',
      `"${sourceName}" does not begin with the glTF binary header ("glTF").`,
      'Make sure the file is a binary .glb (not plain JSON .gltf or an HTML error page).',
    )
  }

  const version = view.getUint32(4, true)
  if (version !== 2) {
    throw new SceneInspectionError(
      'UNSUPPORTED_GLB_VERSION',
      `"${sourceName}" uses GLB version ${version}; only GLB version 2 is supported.`,
      'Convert the asset to glTF 2.0 / GLB v2.',
    )
  }

  const declaredLength = view.getUint32(8, true)
  if (declaredLength < 20) {
    throw new SceneInspectionError(
      'TRUNCATED_GLB_LENGTH',
      `"${sourceName}" declares an invalid total length of ${declaredLength} bytes (minimum 20 bytes).`,
      'Re-export the GLB file from your authoring tool.',
    )
  }
  if (declaredLength > buffer.byteLength) {
    throw new SceneInspectionError(
      'TRUNCATED_GLB_BODY',
      `"${sourceName}" is truncated: header declares ${formatBytes(declaredLength)} but file has ${formatBytes(buffer.byteLength)}.`,
      'Re-export or re-download the complete .glb file.',
    )
  }

  const warnings: SceneInspectionIssue[] = []
  if (declaredLength < buffer.byteLength) {
    warnings.push({
      severity: 'warning',
      code: 'GLB_TRAILING_BYTES',
      message: `Contains ${buffer.byteLength - declaredLength} trailing byte(s) past the declared GLB length.`,
      action: 'Re-exporting from Pure3D will produce a clean binary container.',
    })
  }

  let offset = 12
  let jsonBytes: Uint8Array | null = null
  let binChunkByteLength: number | undefined
  let chunkIndex = 0

  while (offset < declaredLength) {
    if (chunkIndex >= MAX_GLB_CHUNKS) {
      throw new SceneInspectionError(
        'TOO_MANY_GLB_CHUNKS',
        `"${sourceName}" contains more than ${MAX_GLB_CHUNKS} GLB chunks.`,
        'Re-export the asset as a standard 2-chunk (JSON + BIN) GLB v2 file.',
      )
    }
    if (declaredLength - offset < 8) {
      throw new SceneInspectionError(
        'TRUNCATED_GLB_CHUNK_HEADER',
        `Truncated GLB chunk header at byte offset ${offset}.`,
        'The binary file appears damaged; re-export as GLB v2.',
      )
    }
    const chunkLength = view.getUint32(offset, true)
    const chunkType = view.getUint32(offset + 4, true)
    const payloadOffset = offset + 8

    if (chunkLength > declaredLength - payloadOffset) {
      throw new SceneInspectionError(
        'TRUNCATED_GLB_CHUNK_PAYLOAD',
        `GLB chunk #${chunkIndex} declares ${chunkLength} bytes at offset ${payloadOffset}, exceeding declared length ${declaredLength}.`,
        'The GLB file is truncated or corrupt; re-export the asset.',
      )
    }

    if (chunkIndex === 0) {
      if (chunkType !== GLB_CHUNK_JSON) {
        throw new SceneInspectionError(
          'MISSING_GLB_JSON_CHUNK',
          `First GLB chunk must be JSON (0x4e4f534a), found 0x${chunkType.toString(16)}.`,
          'Re-export using a glTF 2.0 compliant exporter.',
        )
      }
      if (chunkLength === 0 || chunkLength > MAX_GLTF_JSON_BYTES) {
        throw new SceneInspectionError(
          'INVALID_GLB_JSON_SIZE',
          `GLB JSON chunk size (${chunkLength} bytes) is out of safe bounds.`,
          'Verify the GLB file is not corrupted.',
        )
      }
      jsonBytes = new Uint8Array(buffer, payloadOffset, chunkLength)
    } else if (chunkType === GLB_CHUNK_JSON) {
      throw new SceneInspectionError(
        'DUPLICATE_GLB_JSON_CHUNK',
        `Duplicate GLB JSON chunk found at byte offset ${offset}.`,
        'GLB files may contain only one JSON chunk; re-export the asset cleanly.',
      )
    } else if (chunkType === GLB_CHUNK_BIN) {
      if (binChunkByteLength !== undefined) {
        throw new SceneInspectionError(
          'DUPLICATE_GLB_BIN_CHUNK',
          `Duplicate GLB BIN chunk found at byte offset ${offset}.`,
          'GLB files may contain at most one BIN chunk; re-export the asset cleanly.',
        )
      }
      binChunkByteLength = chunkLength
    }

    if (chunkLength % 4 !== 0) {
      warnings.push({
        severity: 'warning',
        code: 'GLB_CHUNK_UNALIGNED',
        message: `GLB chunk #${chunkIndex} length (${chunkLength}) is not 4-byte aligned.`,
      })
    }

    offset = payloadOffset + chunkLength
    chunkIndex += 1
  }

  if (!jsonBytes) {
    throw new SceneInspectionError(
      'MISSING_GLB_JSON_CHUNK',
      `"${sourceName}" contains no JSON chunk.`,
      'Re-export as a valid GLB version 2 file.',
    )
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: false }).decode(jsonBytes))
  } catch (error) {
    throw new SceneInspectionError(
      'INVALID_GLB_JSON',
      `Failed to parse GLB JSON chunk: ${error instanceof Error ? error.message : String(error)}.`,
      'The embedded JSON metadata is malformed; re-export the GLB file.',
    )
  }

  return {
    json: parsed,
    jsonByteLength: jsonBytes.byteLength,
    binChunkByteLength,
    warnings,
  }
}

export function inspectGLB(
  buffer: ArrayBuffer,
  sourceName = 'model.glb',
): SceneInspectionReport {
  const container = parseGlbChunks(buffer, sourceName)
  return inspectGLTFJson(container.json, {
    format: 'GLB',
    sourceName,
    fileSizeBytes: buffer.byteLength,
    binChunkByteLength: container.binChunkByteLength,
    extraIssues: container.warnings,
  })
}

/**
 * Enforce self-contained glTF/GLB policy at the viewport preview loader boundary.
 * Rejects duplicate standard GLB chunks, out-of-bounds bufferViews, and any external
 * non-data URI buffers or images before GLTFLoader parses the payload.
 */
export function assertSelfContainedPreviewAsset(
  data: ArrayBuffer | string,
  sourceName = 'model.glb',
): SceneInspectionReport {
  const report =
    typeof data === 'string'
      ? inspectGLTF(data, sourceName)
      : data.byteLength >= 4 && new DataView(data).getUint32(0, true) === GLB_MAGIC
      ? inspectGLB(data, sourceName)
      : inspectGLTF(new TextDecoder('utf-8', { fatal: false }).decode(data), sourceName, data.byteLength)

  const blocker = report.issues.find(issue => issue.severity === 'error')
  if (blocker) {
    throw new SceneInspectionError(
      blocker.code,
      blocker.message,
      blocker.action ?? 'Ensure the glTF/GLB file is valid and self-contained.',
    )
  }
  return report
}

export function inspectGLTF(
  textOrJson: string | Record<string, unknown>,
  sourceName = 'model.gltf',
  fileSizeBytes?: number,
): SceneInspectionReport {
  let parsed: unknown
  let byteLength = fileSizeBytes ?? 0

  if (typeof textOrJson === 'string') {
    byteLength = fileSizeBytes ?? new TextEncoder().encode(textOrJson).byteLength
    if (byteLength === 0) {
      throw new SceneInspectionError(
        'EMPTY_FILE',
        `"${sourceName}" is empty.`,
        'Select a valid .gltf JSON file.',
      )
    }
    if (byteLength > MAX_GLTF_JSON_BYTES) {
      throw new SceneInspectionError(
        'FILE_TOO_LARGE',
        `"${sourceName}" (${formatBytes(byteLength)}) exceeds the ${formatBytes(MAX_GLTF_JSON_BYTES)} JSON inspection limit.`,
        'Convert large glTF JSON assets to binary .glb for faster inspection.',
      )
    }
    try {
      parsed = JSON.parse(textOrJson)
    } catch (error) {
      throw new SceneInspectionError(
        'INVALID_GLTF_JSON',
        `Invalid glTF JSON in "${sourceName}": ${error instanceof Error ? error.message : String(error)}.`,
        'Verify the file is UTF-8 glTF 2.0 JSON (or rename binary files to .glb).',
      )
    }
  } else {
    parsed = textOrJson
  }

  return inspectGLTFJson(parsed, {
    format: 'glTF 2.0',
    sourceName,
    fileSizeBytes: byteLength,
  })
}

function extractBalancedBlock(source: string, openIndex: number, openChar: string, closeChar: string): string | null {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]!
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === openChar) depth += 1
    else if (ch === closeChar) {
      depth -= 1
      if (depth === 0) return source.slice(openIndex + 1, i)
    }
  }
  return null
}

function parseTuple3List(block: string): Array<[number, number, number]> {
  const tuples: Array<[number, number, number]> = []
  const regex = /\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*\)/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(block)) !== null) {
    const x = Number(match[1])
    const y = Number(match[2])
    const z = Number(match[3])
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      tuples.push([x, y, z])
    }
  }
  return tuples
}

function parseIntList(block: string): number[] {
  const result: number[] = []
  const regex = /\b(\d+)\b/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(block)) !== null) {
    const n = Number(match[1])
    if (Number.isSafeInteger(n)) result.push(n)
  }
  return result
}

function classifyUsdKind(usdType: string): string {
  const t = usdType.toLowerCase()
  if (t === 'mesh' || t === 'cube' || t === 'sphere' || t === 'cylinder' || t === 'cone' || t === 'capsule') return 'mesh'
  if (t === 'xform') return 'xform'
  if (t === 'scope') return 'scope'
  if (t === 'material') return 'material'
  if (t === 'shader') return 'shader'
  if (t === 'camera') return 'camera'
  if (t.includes('light')) return 'light'
  return t || 'prim'
}

export function inspectUSDA(
  text: string,
  sourceName = 'scene.usda',
  fileSizeBytes?: number,
): SceneInspectionReport {
  const byteLength = fileSizeBytes ?? new TextEncoder().encode(text).byteLength
  if (byteLength === 0) {
    throw new SceneInspectionError(
      'EMPTY_FILE',
      `"${sourceName}" is empty.`,
      'Select a valid ASCII .usda file.',
    )
  }
  if (byteLength > MAX_USDA_TEXT_BYTES) {
    throw new SceneInspectionError(
      'FILE_TOO_LARGE',
      `"${sourceName}" (${formatBytes(byteLength)}) exceeds the ${formatBytes(MAX_USDA_TEXT_BYTES)} ASCII USDA limit.`,
      'Use a smaller .usda file or package binary geometry in .glb.',
    )
  }

  const issues: SceneInspectionIssue[] = []
  const notes: string[] = []
  const trimmed = text.trimStart()
  const headerMatch = /^#usda\s+([^\r\n]+)/i.exec(trimmed)
  const version = headerMatch?.[1]?.trim()
  if (!headerMatch) {
    issues.push({
      severity: 'warning',
      code: 'MISSING_USDA_HEADER',
      message: 'Missing standard "#usda 1.0" header line.',
      action: 'Verify the file is ASCII USD (.usda) and not binary Crate (.usdc).',
    })
  }

  const upAxisMatch = /\bupAxis\s*=\s*"([^"]+)"/.exec(text)
  const metersMatch = /\bmetersPerUnit\s*=\s*([0-9.eE+-]+)/.exec(text)
  const defaultPrimMatch = /\bdefaultPrim\s*=\s*"([^"]+)"/.exec(text)
  if (upAxisMatch) notes.push(`Up axis: ${upAxisMatch[1]}`)
  if (metersMatch) notes.push(`Meters per unit: ${metersMatch[1]}`)
  if (defaultPrimMatch) notes.push(`Default prim: ${defaultPrimMatch[1]}`)

  // Walk prim definitions & brace hierarchy
  const hierarchy: InspectedNode[] = []
  const stack: Array<{ node: InspectedNode; braceDepth: number; usdType: string; bodyStart: number }> = []
  const materialBodies: Array<{ name: string; body: string }> = []
  const meshBodies: Array<{ name: string; usdType: string; body: string }> = []

  let braceDepth = 0
  let nodeCounter = 0
  let inDoubleString = false
  let inLineComment = false
  const primHeaderRegex = /(?:^|[\r\n])\s*(?:def|over|class)\s+(?:([A-Za-z_]\w*)\s+)?"([^"]+)"[^{]*\{/g

  // Build sorted list of prim openings with character indices
  const primStarts: Array<{ openBraceIndex: number; usdType: string; name: string }> = []
  let primMatch: RegExpExecArray | null
  while ((primMatch = primHeaderRegex.exec(text)) !== null) {
    const openBraceIndex = primMatch.index + primMatch[0].length - 1
    primStarts.push({
      openBraceIndex,
      usdType: primMatch[1] ?? 'Prim',
      name: primMatch[2] ?? 'Unnamed',
    })
  }
  const primByOpenIndex = new Map(primStarts.map(p => [p.openBraceIndex, p]))

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inLineComment) {
      if (ch === '\n') inLineComment = false
      continue
    }
    if (inDoubleString) {
      if (ch === '\\') {
        i += 1
        continue
      }
      if (ch === '"') inDoubleString = false
      continue
    }
    if (ch === '#') {
      inLineComment = true
      continue
    }
    if (ch === '"') {
      inDoubleString = true
      continue
    }
    if (ch === '{') {
      braceDepth += 1
      const prim = primByOpenIndex.get(i)
      if (prim && nodeCounter < MAX_TREE_NODES) {
        nodeCounter += 1
        const kind = classifyUsdKind(prim.usdType)
        const node: InspectedNode = {
          id: `usd-prim-${nodeCounter}`,
          name: prim.name,
          kind,
          children: [],
        }
        const parent = stack[stack.length - 1]
        if (parent) parent.node.children.push(node)
        else hierarchy.push(node)
        stack.push({ node, braceDepth, usdType: prim.usdType, bodyStart: i + 1 })
      }
    } else if (ch === '}') {
      const top = stack[stack.length - 1]
      if (top && top.braceDepth === braceDepth) {
        stack.pop()
        const body = text.slice(top.bodyStart, i)
        if (top.node.kind === 'mesh') {
          meshBodies.push({ name: top.node.name, usdType: top.usdType, body })
        } else if (top.node.kind === 'material') {
          materialBodies.push({ name: top.node.name, body })
        }
      }
      braceDepth = Math.max(0, braceDepth - 1)
    }
  }

  // Extract mesh telemetry (points, faceVertexCounts, extent)
  let vertexCount = 0
  let triangleCount = 0
  const boundsBox = new THREE.Box3()

  for (const mesh of meshBodies) {
    const pointsMatch = /\bpoint3f\[\]\s+points\s*=\s*\[/.exec(mesh.body)
    if (pointsMatch) {
      const block = extractBalancedBlock(mesh.body, pointsMatch.index + pointsMatch[0].length - 1, '[', ']')
      if (block) {
        const pts = parseTuple3List(block)
        vertexCount += pts.length
        for (const [x, y, z] of pts) boundsBox.expandByPoint(new THREE.Vector3(x, y, z))
      }
    }
    const countsMatch = /\bint\[\]\s+faceVertexCounts\s*=\s*\[/.exec(mesh.body)
    if (countsMatch) {
      const block = extractBalancedBlock(mesh.body, countsMatch.index + countsMatch[0].length - 1, '[', ']')
      if (block) {
        for (const count of parseIntList(block)) {
          if (count >= 3) triangleCount += count - 2
        }
      }
    }
    const extentMatch = /\bfloat3\[\]\s+extent\s*=\s*\[/.exec(mesh.body)
    if (extentMatch) {
      const block = extractBalancedBlock(mesh.body, extentMatch.index + extentMatch[0].length - 1, '[', ']')
      if (block) {
        const ext = parseTuple3List(block)
        for (const [x, y, z] of ext) boundsBox.expandByPoint(new THREE.Vector3(x, y, z))
      }
    }
    // Primitive USD shapes without explicit points (Cube, Sphere, etc.)
    if (!pointsMatch && !extentMatch && mesh.usdType.toLowerCase() !== 'mesh') {
      const sizeMatch = /\bdouble\s+size\s*=\s*([0-9.eE+-]+)/.exec(mesh.body)
      const radiusMatch = /\bdouble\s+radius\s*=\s*([0-9.eE+-]+)/.exec(mesh.body)
      const half = sizeMatch ? Number(sizeMatch[1]) / 2 : radiusMatch ? Number(radiusMatch[1]) : 1
      if (Number.isFinite(half) && half > 0) {
        boundsBox.expandByPoint(new THREE.Vector3(-half, -half, -half))
        boundsBox.expandByPoint(new THREE.Vector3(half, half, half))
      }
    }
  }

  // Extract materials & referenced textures
  const referencedAssets = new Set<string>()
  const assetRefRegex = /@([^@\r\n]+)@/g
  let refMatch: RegExpExecArray | null
  while ((refMatch = assetRefRegex.exec(text)) !== null) {
    const assetPath = refMatch[1]!.trim()
    if (assetPath) referencedAssets.add(assetPath)
  }

  const materials: InspectedMaterial[] = materialBodies.map((mat, index) => {
    const diffuseMatch = /inputs:diffuseColor\s*=\s*\(\s*([0-9.eE+-]+)\s*,\s*([0-9.eE+-]+)\s*,\s*([0-9.eE+-]+)\s*\)/.exec(mat.body)
    const metallicMatch = /inputs:metallic\s*=\s*([0-9.eE+-]+)/.exec(mat.body)
    const roughnessMatch = /inputs:roughness\s*=\s*([0-9.eE+-]+)/.exec(mat.body)
    const opacityMatch = /inputs:opacity\s*=\s*([0-9.eE+-]+)/.exec(mat.body)
    const matTextures: string[] = []
    if (/inputs:diffuseColor\.connect/.test(mat.body)) matTextures.push('diffuseColor')
    if (/inputs:normal\.connect/.test(mat.body)) matTextures.push('normal')
    if (/inputs:roughness\.connect/.test(mat.body)) matTextures.push('roughness')
    if (/inputs:metallic\.connect/.test(mat.body)) matTextures.push('metallic')
    if (/inputs:occlusion\.connect/.test(mat.body)) matTextures.push('occlusion')
    if (/inputs:emissiveColor\.connect/.test(mat.body)) matTextures.push('emissive')

    const baseColor = diffuseMatch
      ? srgbTupleToHex([Number(diffuseMatch[1]), Number(diffuseMatch[2]), Number(diffuseMatch[3])])
      : '#cccccc'
    const opacity = opacityMatch ? Number(opacityMatch[1]) : 1
    return {
      index,
      name: mat.name,
      baseColor,
      metallic: metallicMatch && Number.isFinite(Number(metallicMatch[1])) ? round3(Number(metallicMatch[1])) : 0,
      roughness: roughnessMatch && Number.isFinite(Number(roughnessMatch[1])) ? round3(Number(roughnessMatch[1])) : 0.5,
      alphaMode: Number.isFinite(opacity) && opacity < 1 ? 'BLEND' : 'OPAQUE',
      textures: matTextures,
    }
  })

  // Animations (timeSamples or timeCode range)
  const timeSampleMatches = text.match(/\.timeSamples\s*=/g)
  const startTime = /\bstartTimeCode\s*=\s*([0-9.eE+-]+)/.exec(text)
  const endTime = /\bendTimeCode\s*=\s*([0-9.eE+-]+)/.exec(text)
  const hasTimeRange =
    startTime !== null &&
    endTime !== null &&
    Number(endTime[1]) > Number(startTime[1])
  const animationCount = timeSampleMatches ? timeSampleMatches.length : hasTimeRange ? 1 : 0
  const animationNames = animationCount > 0 ? [`TimeSamples (${startTime?.[1] ?? '0'}–${endTime?.[1] ?? 'end'})`] : []

  const assets: InspectedAssetEntry[] = [...referencedAssets].map(path => ({
    path,
    size: 0,
    compressionMethod: 0,
    kind: classifyAssetPath(path),
  }))

  const textureAssets = assets.filter(a => a.kind === 'texture')
  notes.push('USD inspection is read-only; export to .glb/.gltf to load directly into the Three.js viewport.')

  return {
    sourceName,
    format: 'USDA',
    fileSizeBytes: byteLength,
    version: version ?? '1.0',
    meshCount: meshBodies.length,
    vertexCount,
    triangleCount,
    materialCount: materials.length,
    materials,
    textureCount: textureAssets.length,
    animationCount,
    animationNames,
    bounds: boxToBounds(boundsBox),
    hierarchy,
    assets,
    issues,
    canLoadIntoViewport: false,
    notes,
  }
}

function classifyAssetPath(path: string): InspectedAssetEntry['kind'] {
  const lower = path.toLowerCase()
  if (lower.endsWith('.usda')) return 'usda'
  if (lower.endsWith('.usdc') || lower.endsWith('.usd')) return 'usdc'
  if (/\.(png|jpe?g|webp|exr|hdr|ktx2|tif|tiff|bmp)$/.test(lower)) return 'texture'
  return 'other'
}

interface ZipEntry {
  path: string
  compressionMethod: number
  compressedSize: number
  uncompressedSize: number
  dataOffset: number
}

function scanZipEntries(buffer: ArrayBuffer, sourceName: string): { entries: ZipEntry[]; warnings: SceneInspectionIssue[] } {
  const len = buffer.byteLength
  if (len < 22) {
    throw new SceneInspectionError(
      'TRUNCATED_USDZ',
      `"${sourceName}" is too small (${len} bytes) to be a valid USDZ archive.`,
      'Verify the .usdz file is complete and not corrupted.',
    )
  }

  const view = new DataView(buffer)
  const warnings: SceneInspectionIssue[] = []
  const decoder = new TextDecoder('utf-8', { fatal: false })

  // Locate End of Central Directory (EOCD) backwards within 65,557 bytes
  const minEocdPos = Math.max(0, len - 65557)
  let eocdPos = -1
  for (let pos = len - 22; pos >= minEocdPos; pos--) {
    if (view.getUint32(pos, true) === ZIP_EOCD_SIG) {
      const commentLen = view.getUint16(pos + 20, true)
      if (pos + 22 + commentLen === len) {
        eocdPos = pos
        break
      }
    }
  }

  const entries: ZipEntry[] = []

  if (eocdPos >= 0) {
    const totalEntries = view.getUint16(eocdPos + 10, true)
    const cdSize = view.getUint32(eocdPos + 12, true)
    const cdOffset = view.getUint32(eocdPos + 16, true)

    if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      throw new SceneInspectionError(
        'UNSUPPORTED_ZIP64',
        `"${sourceName}" uses ZIP64 extensions which exceed standard USDZ package bounds.`,
        'Re-export as a standard uncompressed USDZ package.',
      )
    }
    if (totalEntries > MAX_ZIP_ENTRIES) {
      throw new SceneInspectionError(
        'TOO_MANY_ZIP_ENTRIES',
        `"${sourceName}" lists ${totalEntries} archive entries (limit ${MAX_ZIP_ENTRIES}).`,
        'Verify the archive is not malformed.',
      )
    }
    if (cdOffset > len || cdSize > len - cdOffset) {
      throw new SceneInspectionError(
        'CORRUPT_ZIP_CD',
        `"${sourceName}" central directory (offset ${cdOffset}, size ${cdSize}) exceeds archive size (${len} bytes).`,
        'The USDZ archive appears truncated or corrupted; re-export it.',
      )
    }

    let cursor = cdOffset
    const cdEnd = cdOffset + cdSize
    for (let i = 0; i < totalEntries && cursor < cdEnd; i++) {
      if (cdEnd - cursor < 46) {
        throw new SceneInspectionError(
          'TRUNCATED_ZIP_CD_ENTRY',
          `Truncated central directory entry #${i} in "${sourceName}".`,
          'Re-export the USDZ archive.',
        )
      }
      if (view.getUint32(cursor, true) !== ZIP_CD_SIG) {
        throw new SceneInspectionError(
          'INVALID_ZIP_CD_SIGNATURE',
          `Invalid central directory signature at offset ${cursor} in "${sourceName}".`,
          'The USDZ archive is corrupted; re-export it.',
        )
      }
      const method = view.getUint16(cursor + 10, true)
      const compSize = view.getUint32(cursor + 20, true)
      const uncompSize = view.getUint32(cursor + 24, true)
      const nameLen = view.getUint16(cursor + 28, true)
      const extraLen = view.getUint16(cursor + 30, true)
      const commentLen = view.getUint16(cursor + 32, true)
      const localHeaderOffset = view.getUint32(cursor + 42, true)

      const entryRecordLen = 46 + nameLen + extraLen + commentLen
      if (entryRecordLen > cdEnd - cursor) {
        throw new SceneInspectionError(
          'TRUNCATED_ZIP_CD_NAME',
          `Archive entry #${i} name/metadata extends past the central directory.`,
          'Re-export the USDZ archive.',
        )
      }
      const path = decoder.decode(new Uint8Array(buffer, cursor + 46, nameLen))

      if (localHeaderOffset > len || len - localHeaderOffset < 30) {
        throw new SceneInspectionError(
          'CORRUPT_ZIP_LOCAL_OFFSET',
          `Entry "${path}" points to invalid local header offset ${localHeaderOffset}.`,
          'Re-export the USDZ archive.',
        )
      }
      if (view.getUint32(localHeaderOffset, true) !== ZIP_LOCAL_SIG) {
        throw new SceneInspectionError(
          'INVALID_ZIP_LOCAL_SIGNATURE',
          `Entry "${path}" local header signature mismatch at offset ${localHeaderOffset}.`,
          'Re-export the USDZ archive.',
        )
      }
      const localNameLen = view.getUint16(localHeaderOffset + 26, true)
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true)
      const dataOffset = localHeaderOffset + 30 + localNameLen + localExtraLen
      if (dataOffset > cdOffset || compSize > cdOffset - dataOffset) {
        throw new SceneInspectionError(
          'TRUNCATED_ZIP_ENTRY_DATA',
          `Entry "${path}" data payload extends into or past the central directory of "${sourceName}".`,
          'The USDZ file is truncated or malformed; re-download or re-export it.',
        )
      }

      entries.push({
        path,
        compressionMethod: method,
        compressedSize: compSize,
        uncompressedSize: uncompSize,
        dataOffset,
      })
      cursor += entryRecordLen
    }
    if (entries.length !== totalEntries) {
      throw new SceneInspectionError(
        'TRUNCATED_ZIP_CD',
        `"${sourceName}" central directory ended after ${entries.length} of ${totalEntries} declared entries.`,
        'The USDZ archive appears truncated or corrupted; re-export it.',
      )
    }
  } else if (view.getUint32(0, true) === ZIP_LOCAL_SIG) {
    // Fallback: sequential local file header scan (strictly bounds checked)
    warnings.push({
      severity: 'warning',
      code: 'USDZ_MISSING_EOCD',
      message: 'ZIP End-of-Central-Directory record missing; scanned local file headers.',
      action: 'Re-package the USDZ archive to restore standard central directory headers.',
    })
    let offset = 0
    while (offset + 30 <= len && entries.length < MAX_ZIP_ENTRIES) {
      if (view.getUint32(offset, true) !== ZIP_LOCAL_SIG) break
      const flags = view.getUint16(offset + 6, true)
      const method = view.getUint16(offset + 8, true)
      const compSize = view.getUint32(offset + 18, true)
      const uncompSize = view.getUint32(offset + 22, true)
      const nameLen = view.getUint16(offset + 26, true)
      const extraLen = view.getUint16(offset + 28, true)
      if ((flags & 0x08) !== 0) {
        throw new SceneInspectionError(
          'USDZ_STREAMING_DESCRIPTOR',
          `Archive uses streaming data descriptors without a central directory.`,
          'Re-export as an uncompressed USDZ package.',
        )
      }
      const headerEnd = offset + 30 + nameLen + extraLen
      if (headerEnd > len || compSize > len - headerEnd) {
        throw new SceneInspectionError(
          'TRUNCATED_ZIP_LOCAL_ENTRY',
          `Truncated local ZIP entry at offset ${offset}.`,
          'The USDZ archive appears truncated; re-export it.',
        )
      }
      const path = decoder.decode(new Uint8Array(buffer, offset + 30, nameLen))
      entries.push({
        path,
        compressionMethod: method,
        compressedSize: compSize,
        uncompressedSize: uncompSize,
        dataOffset: headerEnd,
      })
      offset = headerEnd + compSize
    }
  } else {
    throw new SceneInspectionError(
      'INVALID_USDZ_ARCHIVE',
      `"${sourceName}" is not a valid USDZ (ZIP) archive.`,
      'Provide a valid .usdz archive, ASCII .usda file, or .gltf/.glb model.',
    )
  }

  return { entries, warnings }
}

function inspectUsdcHeader(bytes: Uint8Array): { valid: boolean; version?: string } {
  if (bytes.byteLength < 16) return { valid: false }
  const magic = new TextDecoder('ascii').decode(bytes.subarray(0, 8))
  if (magic !== 'PXR-USDC') return { valid: false }
  const major = bytes[8]!
  const minor = bytes[9]!
  const patch = bytes[10]!
  return { valid: true, version: `${major}.${minor}.${patch}` }
}

export function inspectUSDZ(
  buffer: ArrayBuffer,
  sourceName = 'model.usdz',
): SceneInspectionReport {
  if (buffer.byteLength === 0) {
    throw new SceneInspectionError(
      'EMPTY_FILE',
      `"${sourceName}" is empty (0 bytes).`,
      'Select a valid .usdz archive.',
    )
  }
  if (buffer.byteLength > MAX_INSPECT_FILE_BYTES) {
    throw new SceneInspectionError(
      'FILE_TOO_LARGE',
      `"${sourceName}" (${formatBytes(buffer.byteLength)}) exceeds the ${formatBytes(MAX_INSPECT_FILE_BYTES)} inspection limit.`,
      'Reduce texture resolution or package size below 128 MB.',
    )
  }

  const { entries, warnings } = scanZipEntries(buffer, sourceName)
  if (entries.length === 0) {
    throw new SceneInspectionError(
      'EMPTY_USDZ_ARCHIVE',
      `"${sourceName}" contains no files.`,
      'Re-export the USDZ package with at least one .usda or .usdc root layer.',
    )
  }

  const issues: SceneInspectionIssue[] = [...warnings]
  const notes: string[] = []
  const assets: InspectedAssetEntry[] = entries.map(entry => ({
    path: entry.path,
    size: entry.uncompressedSize || entry.compressedSize,
    compressionMethod: entry.compressionMethod,
    kind: classifyAssetPath(entry.path),
  }))

  const compressedEntries = entries.filter(e => e.compressionMethod !== 0)
  if (compressedEntries.length > 0) {
    issues.push({
      severity: 'warning',
      code: 'USDZ_COMPRESSED_ENTRIES',
      message: `${compressedEntries.length} archive entr${compressedEntries.length === 1 ? 'y uses' : 'ies use'} compression; Pixar USDZ spec requires uncompressed (Store) entries.`,
      action: 'Repackage with Store (method 0) and 64-byte alignment for iOS/macOS Quick Look compatibility.',
    })
  }

  const textureEntries = assets.filter(a => a.kind === 'texture')
  const usdaEntries = entries.filter(e => e.path.toLowerCase().endsWith('.usda'))
  const usdcEntries = entries.filter(
    e => e.path.toLowerCase().endsWith('.usdc') || e.path.toLowerCase().endsWith('.usd'),
  )

  // Prefer an uncompressed .usda layer for rich geometry/hierarchy inspection
  const readableUsda = usdaEntries.find(e => e.compressionMethod === 0 && e.compressedSize <= MAX_USDA_TEXT_BYTES)
  if (readableUsda) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(
      new Uint8Array(buffer, readableUsda.dataOffset, readableUsda.compressedSize),
    )
    const usdaReport = inspectUSDA(text, readableUsda.path, readableUsda.compressedSize)
    const mergedNotes = [
      `Archive contains ${entries.length} file${entries.length === 1 ? '' : 's'} (parsed root layer: ${readableUsda.path})`,
      ...usdaReport.notes.filter(n => !n.startsWith('USD inspection')),
      'USDZ viewport rendering requires converting to .glb/.gltf; archive inventory and metadata are shown below.',
    ]
    return {
      ...usdaReport,
      sourceName,
      format: 'USDZ',
      fileSizeBytes: buffer.byteLength,
      textureCount: Math.max(usdaReport.textureCount, textureEntries.length),
      assets,
      issues: [...issues, ...usdaReport.issues],
      canLoadIntoViewport: false,
      notes: mergedNotes,
    }
  }

  // Handle binary Crate (.usdc / .usd) or compressed .usda gracefully without crashing
  let version = 'USDZ'
  const hierarchy: InspectedNode[] = []

  for (let i = 0; i < usdcEntries.length; i++) {
    const entry = usdcEntries[i]!
    let label = entry.path
    if (entry.compressionMethod === 0 && entry.compressedSize >= 16) {
      const header = inspectUsdcHeader(
        new Uint8Array(buffer, entry.dataOffset, Math.min(16, entry.compressedSize)),
      )
      if (header.valid && header.version) {
        version = `Crate v${header.version}`
        label = `${entry.path} (${version})`
      } else {
        // Could be ASCII .usd layer!
        if (entry.compressedSize <= MAX_USDA_TEXT_BYTES) {
          const maybeText = new TextDecoder('utf-8', { fatal: false }).decode(
            new Uint8Array(buffer, entry.dataOffset, Math.min(32, entry.compressedSize)),
          )
          if (maybeText.trimStart().startsWith('#usda')) {
            const fullText = new TextDecoder('utf-8', { fatal: false }).decode(
              new Uint8Array(buffer, entry.dataOffset, entry.compressedSize),
            )
            const usdaReport = inspectUSDA(fullText, entry.path, entry.compressedSize)
            return {
              ...usdaReport,
              sourceName,
              format: 'USDZ',
              fileSizeBytes: buffer.byteLength,
              textureCount: Math.max(usdaReport.textureCount, textureEntries.length),
              assets,
              issues: [...issues, ...usdaReport.issues],
              canLoadIntoViewport: false,
              notes: [
                `Archive contains ${entries.length} file${entries.length === 1 ? '' : 's'} (parsed ASCII .usd layer: ${entry.path})`,
                ...usdaReport.notes.filter(n => !n.startsWith('USD inspection')),
                'USDZ viewport rendering requires converting to .glb/.gltf; archive inventory and metadata are shown below.',
              ],
            }
          }
        }
      }
    }
    hierarchy.push({
      id: `usdz-layer-${i}`,
      name: label,
      kind: 'layer',
      children: [],
    })
  }

  if (textureEntries.length > 0) {
    hierarchy.push({
      id: 'usdz-textures',
      name: `Textures (${textureEntries.length})`,
      kind: 'scope',
      children: textureEntries.slice(0, 100).map((tex, idx) => ({
        id: `usdz-tex-${idx}`,
        name: tex.path,
        kind: 'texture',
        children: [],
      })),
    })
  }

  if (usdcEntries.length > 0) {
    notes.push(
      `Binary Crate USD layer detected (${version}). Archive inventory and ${textureEntries.length} texture asset(s) inspected safely; export to ASCII .usda or .glb for full mesh/vertex telemetry.`,
    )
  } else if (usdaEntries.length > 0) {
    issues.push({
      severity: 'warning',
      code: 'COMPRESSED_USDA_LAYER',
      message: `Found ${usdaEntries.length} compressed .usda layer(s) that cannot be read uncompressed.`,
      action: 'Re-export the USDZ package using uncompressed Store entries.',
    })
  } else {
    issues.push({
      severity: 'warning',
      code: 'NO_USD_LAYER_FOUND',
      message: 'ZIP archive does not contain a .usda, .usdc, or .usd root layer.',
      action: 'Confirm this file is a valid USDZ 3D package.',
    })
  }

  return {
    sourceName,
    format: 'USDZ',
    fileSizeBytes: buffer.byteLength,
    version,
    meshCount: 0,
    vertexCount: 0,
    triangleCount: 0,
    materialCount: 0,
    materials: [],
    textureCount: textureEntries.length,
    animationCount: 0,
    animationNames: [],
    bounds: null,
    hierarchy,
    assets,
    issues,
    canLoadIntoViewport: false,
    notes,
  }
}

export function inspectAssetFile(
  name: string,
  data: ArrayBuffer | string,
): SceneInspectionReport {
  const lower = name.toLowerCase()
  if (typeof data === 'string') {
    if (lower.endsWith('.usda') || data.trimStart().startsWith('#usda')) {
      return inspectUSDA(data, name)
    }
    if (lower.endsWith('.gltf') || data.trimStart().startsWith('{')) {
      return inspectGLTF(data, name)
    }
    throw new SceneInspectionError(
      'UNSUPPORTED_TEXT_FORMAT',
      `Unsupported text asset "${name}".`,
      'Drop or choose a .gltf, .glb, .usdz, or .usda file.',
    )
  }

  if (data.byteLength === 0) {
    throw new SceneInspectionError(
      'EMPTY_FILE',
      `"${name}" is empty (0 bytes).`,
      'Choose a non-empty .gltf, .glb, .usdz, or .usda file.',
    )
  }

  // Magic-byte sniffing first, then extension routing
  const view = new DataView(data)
  if (data.byteLength >= 4) {
    const sig = view.getUint32(0, true)
    if (sig === GLB_MAGIC) return inspectGLB(data, name)
    if (sig === ZIP_LOCAL_SIG || lower.endsWith('.usdz')) return inspectUSDZ(data, name)
  }

  if (lower.endsWith('.glb')) return inspectGLB(data, name)
  if (lower.endsWith('.usdz')) return inspectUSDZ(data, name)

  if (lower.endsWith('.gltf')) {
    if (data.byteLength > MAX_GLTF_JSON_BYTES) {
      throw new SceneInspectionError(
        'FILE_TOO_LARGE',
        `"${name}" (${formatBytes(data.byteLength)}) exceeds the ${formatBytes(MAX_GLTF_JSON_BYTES)} glTF JSON limit.`,
        'Convert the model to binary .glb.',
      )
    }
    return inspectGLTF(new TextDecoder('utf-8', { fatal: false }).decode(data), name, data.byteLength)
  }

  if (lower.endsWith('.usda')) {
    if (data.byteLength > MAX_USDA_TEXT_BYTES) {
      throw new SceneInspectionError(
        'FILE_TOO_LARGE',
        `"${name}" (${formatBytes(data.byteLength)}) exceeds the ${formatBytes(MAX_USDA_TEXT_BYTES)} USDA limit.`,
        'Use a smaller .usda file.',
      )
    }
    return inspectUSDA(new TextDecoder('utf-8', { fatal: false }).decode(data), name, data.byteLength)
  }

  if (lower.endsWith('.usdc')) {
    const header = inspectUsdcHeader(new Uint8Array(data, 0, Math.min(16, data.byteLength)))
    if (header.valid) {
      return {
        sourceName: name,
        format: 'USDZ',
        fileSizeBytes: data.byteLength,
        version: `Crate v${header.version}`,
        meshCount: 0,
        vertexCount: 0,
        triangleCount: 0,
        materialCount: 0,
        materials: [],
        textureCount: 0,
        animationCount: 0,
        animationNames: [],
        bounds: null,
        hierarchy: [{ id: 'usdc-root', name: `${name} (Crate v${header.version})`, kind: 'layer', children: [] }],
        assets: [{ path: name, size: data.byteLength, compressionMethod: 0, kind: 'usdc' }],
        issues: [],
        canLoadIntoViewport: false,
        notes: [
          `Binary Pixar Crate file (v${header.version}). Export as ASCII .usda or .glb to inspect geometry & materials.`,
        ],
      }
    }
  }

  throw new SceneInspectionError(
    'UNSUPPORTED_FORMAT',
    `Unsupported file format "${name}".`,
    'Select a .glb, .gltf, .usdz, or .usda file to inspect.',
  )
}

function isHelperNode(node: THREE.Object3D): boolean {
  if (node.userData?.helper) return true
  if (
    node instanceof THREE.GridHelper ||
    node instanceof THREE.AxesHelper ||
    node instanceof THREE.BoxHelper
  ) {
    return true
  }
  return false
}

export function inspectThreeScene(
  rootOrRoots: THREE.Object3D | readonly THREE.Object3D[],
  sourceName = 'Active Scene',
  sceneDoc?: SceneDocument,
  extraAnimations?: readonly THREE.AnimationClip[],
): SceneInspectionReport {
  const roots = Array.isArray(rootOrRoots) ? rootOrRoots : [rootOrRoots]
  for (const r of roots) r.updateMatrixWorld(true)

  let meshCount = 0
  let vertexCount = 0
  let triangleCount = 0
  const boundsBox = new THREE.Box3()
  const materialMap = new Map<THREE.Material, InspectedMaterial>()
  const uniqueTextures = new Set<THREE.Texture>()

  const registerMaterial = (mat: THREE.Material) => {
    if (materialMap.has(mat)) return
    const index = materialMap.size
    const std = mat as THREE.MeshStandardMaterial
    const textures: string[] = []
    const textureSlots: Array<[string, keyof THREE.MeshStandardMaterial]> = [
      ['baseColor', 'map'],
      ['normal', 'normalMap'],
      ['roughness', 'roughnessMap'],
      ['metalness', 'metalnessMap'],
      ['ao', 'aoMap'],
      ['emissive', 'emissiveMap'],
    ]
    for (const [slotName, prop] of textureSlots) {
      const tex = std[prop]
      if (tex instanceof THREE.Texture) {
        textures.push(slotName)
        uniqueTextures.add(tex)
      }
    }

    const baseColor =
      std.color instanceof THREE.Color ? `#${std.color.getHexString()}` : '#cccccc'
    const metallic = typeof std.metalness === 'number' && Number.isFinite(std.metalness) ? round3(std.metalness) : null
    const roughness = typeof std.roughness === 'number' && Number.isFinite(std.roughness) ? round3(std.roughness) : null
    const alphaMode = std.transparent ? 'BLEND' : std.alphaTest > 0 ? 'MASK' : 'OPAQUE'

    materialMap.set(mat, {
      index,
      name: mat.name?.trim() || `${mat.type.replace(/^Mesh/, '').replace(/Material$/, '') || 'Material'} ${index + 1}`,
      baseColor,
      metallic,
      roughness,
      alphaMode,
      doubleSided: mat.side === THREE.DoubleSide,
      textures,
    })
  }

  let visitedNodes = 0
  const buildHierarchy = (node: THREE.Object3D, depth: number): InspectedNode | null => {
    if (isHelperNode(node) || visitedNodes >= MAX_TREE_NODES || depth > MAX_TREE_DEPTH) return null
    visitedNodes += 1

    if (node instanceof THREE.Mesh) {
      meshCount += 1
      const geom = node.geometry as THREE.BufferGeometry | undefined
      const posAttr = geom?.getAttribute?.('position')
      const instanceFactor = node instanceof THREE.InstancedMesh ? Math.max(0, node.count) : 1
      if (geom && posAttr) {
        vertexCount += posAttr.count * instanceFactor
        const idxCount = geom.index ? geom.index.count : posAttr.count
        triangleCount += Math.floor(idxCount / 3) * instanceFactor
      }
      if (node.visible) {
        boundsBox.expandByObject(node)
      }
      const mats = Array.isArray(node.material) ? node.material : node.material ? [node.material] : []
      for (const m of mats) registerMaterial(m)
    }

    const children: InspectedNode[] = []
    for (const child of node.children) {
      const built = buildHierarchy(child, depth + 1)
      if (built) children.push(built)
    }

    const label =
      (typeof node.userData?.label === 'string' && node.userData.label.trim()) ||
      node.name?.trim() ||
      node.type
    const kind =
      node instanceof THREE.InstancedMesh
        ? 'instanced'
        : node instanceof THREE.Mesh
        ? 'mesh'
        : (node as THREE.Light).isLight
        ? 'light'
        : (node as THREE.Camera).isCamera
        ? 'camera'
        : 'group'

    return {
      id: (typeof node.userData?.pure3dId === 'string' && node.userData.pure3dId) || node.uuid,
      name: label,
      kind,
      children,
    }
  }

  const hierarchy: InspectedNode[] = []
  for (const r of roots) {
    for (const child of r.children) {
      const built = buildHierarchy(child, 0)
      if (built) hierarchy.push(built)
    }
  }

  const animationNames: string[] = []
  if (sceneDoc) {
    const animatedObjects = new Set(sceneDoc.keyframes.map(k => k.objectId))
    for (const id of animatedObjects) {
      const obj = sceneDoc.objects.find(o => o.id === id)
      animationNames.push(`${obj?.name ?? id} track`)
    }
    if (sceneDoc.cameraKeys && sceneDoc.cameraKeys.length > 0) {
      animationNames.push(`Camera path (${sceneDoc.cameraKeys.length} shots)`)
    }
  }
  if (extraAnimations) {
    for (const clip of extraAnimations) {
      animationNames.push(clip.name || 'Animation clip')
    }
  }

  const materials = [...materialMap.values()]
  const textureCount = Math.max(uniqueTextures.size, sceneDoc?.textureAssets.length ?? 0)

  return {
    sourceName: sceneDoc?.title?.trim() || sourceName,
    format: 'Pure3D Scene',
    fileSizeBytes: null,
    version: sceneDoc ? `v${sceneDoc.version}` : undefined,
    meshCount,
    vertexCount,
    triangleCount,
    materialCount: materials.length,
    materials,
    textureCount,
    animationCount: animationNames.length,
    animationNames,
    bounds: boxToBounds(boundsBox),
    hierarchy,
    assets: [],
    issues: [],
    canLoadIntoViewport: false,
    notes: [],
  }
}
