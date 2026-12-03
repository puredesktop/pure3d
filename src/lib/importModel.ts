import * as THREE from 'three'
import { makeObject } from './scene'
import { nodeTransform, disposeScene } from './threeScene'
import { objectSchema } from './schemas.mjs'
import { textureFromMap } from './textures'
import {
  assertSelfContainedPreviewAsset,
  parseGlbChunks,
  parseGltfSafely,
} from './sceneInspector'
import type { SceneDocument, SceneObject } from '../types'

export type ImportedModel = SceneObject[] & {
  textureAssets: SceneDocument['textureAssets']
  /** Texture maps other than base colour that the model had and the scene does not keep (normalMap, roughnessMap…). */
  droppedMaps: Set<string>
}

function assertSelfContainedGltfJson(json: {
  buffers?: { uri?: string }[]
  images?: { uri?: string }[]
  skins?: unknown[]
  animations?: unknown[]
  meshes?: { primitives: { targets?: unknown[] }[] }[]
}, kind: 'GLB' | 'glTF') {
  for (const resource of [...(json.buffers ?? []), ...(json.images ?? [])])
    if (resource.uri && !resource.uri.startsWith('data:'))
      throw new Error(
        `${kind} must be self-contained; external resource URLs are unsupported`,
      )
  if (
    json.skins?.length ||
    json.animations?.length ||
    json.meshes?.some(m =>
      m.primitives.some(p => p.targets?.length),
    )
  )
    throw new Error(
      `Import supports static ${kind} geometry. Rigs, morphs and existing animation clips are unsupported.`,
    )
}

export function assertSelfContainedGLB(data: ArrayBuffer) {
  const view = new DataView(data)
  if (
    view.byteLength < 20 ||
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== data.byteLength ||
    view.getUint32(16, true) !== 0x4e4f534a
  )
    throw new Error('Invalid GLB version 2 file')
  const { json } = parseGlbChunks(data, 'model.glb')
  if (!json || typeof json !== 'object' || Array.isArray(json))
    throw new Error('Invalid GLB version 2 file')
  assertSelfContainedGltfJson(
    json as Parameters<typeof assertSelfContainedGltfJson>[0],
    'GLB',
  )
  assertSelfContainedPreviewAsset(data, 'model.glb')
}

export function assertSelfContainedGLTF(text: string) {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('Invalid glTF JSON file')
  }
  if (!json || typeof json !== 'object' || Array.isArray(json))
    throw new Error('Invalid glTF version 2 file')
  const doc = json as { asset?: { version?: string } }
  if (!doc.asset?.version?.startsWith('2.'))
    throw new Error('Invalid glTF version 2 file')
  assertSelfContainedGltfJson(
    json as Parameters<typeof assertSelfContainedGltfJson>[0],
    'glTF',
  )
  assertSelfContainedPreviewAsset(text, 'model.gltf')
}
export function objectsFromModel(
  root: THREE.Object3D,
  label: string,
): ImportedModel {
  const objects = [] as unknown as ImportedModel
  const assets = new Map<
    THREE.Texture,
    { asset: SceneDocument['textureAssets'][number]; binding: ReturnType<typeof textureFromMap>['binding'] }
  >()
  Object.defineProperty(objects, 'textureAssets', { value: [], enumerable: false })
  const droppedMaps = new Set<string>()
  Object.defineProperty(objects, 'droppedMaps', { value: droppedMaps, enumerable: false })
  const visit = (node: THREE.Object3D, parentId: string | null) => {
    if (node instanceof THREE.InstancedMesh) {
      throw new Error(
        'Instanced meshes (EXT_mesh_gpu_instancing) cannot be converted to editable meshes; use viewport preview instead.',
      )
    }
    if (
      node instanceof THREE.SkinnedMesh ||
      node instanceof THREE.Line ||
      node instanceof THREE.Points
    )
      throw new Error('Only triangle meshes and groups can be imported')
    const object = makeObject('group', node.name || label)
    object.parentId = parentId
    object.visible = node.visible
    object.transform = nodeTransform(node)
    objects.push(object)
    if (node instanceof THREE.Mesh) {
      const materials: THREE.Material[] = Array.isArray(node.material)
        ? node.material
        : [node.material]
      // Scenes keep base-color maps only: normal, roughness and other maps are left out (and counted).
      for (const material of materials)
        for (const [key, value] of Object.entries(material))
          if (value instanceof THREE.Texture && key !== 'map') droppedMaps.add(key)
      const source = node.geometry as THREE.BufferGeometry
      const geometries =
        materials.length > 1
          ? source.groups.map(group => ({
              start: group.start,
              count: group.count,
              material: materials[group.materialIndex ?? 0],
            }))
          : [
              {
                start: 0,
                count:
                  source.index?.count ?? source.getAttribute('position').count,
                material: materials[0],
              },
            ]
      for (const group of geometries) {
        const mesh = makeObject(
          'group',
          materials.length > 1
            ? `${object.name} part ${objects.length}`
            : object.name,
        )
        const positions = source.getAttribute('position')
        const vertices: number[] = []
        const sourceUV = source.getAttribute('uv')
        const uv: number[] = []
        for (let i = group.start; i < group.start + group.count; i++) {
          const index = source.index ? source.index.getX(i) : i
          vertices.push(
            positions.getX(index),
            positions.getY(index),
            positions.getZ(index),
          )
          if (sourceUV) uv.push(sourceUV.getX(index), sourceUV.getY(index))
        }
        mesh.kind = 'mesh'
        mesh.geometry = {
          positions: vertices,
          indices: null,
          ...(sourceUV ? { uv } : {}),
        }
        mesh.parentId = object.id
        const mat = group.material as THREE.MeshStandardMaterial
        const imported = mat.map
          ? assets.get(mat.map) ?? (() => {
              const texture = textureFromMap(mat.map!)
              const asset = { id: crypto.randomUUID(), dataUrl: texture.dataUrl }
              const entry = { asset, binding: texture.binding }
              assets.set(mat.map!, entry)
              objects.textureAssets.push(asset)
              return entry
            })()
          : null
        mesh.material = {
          color: mat.color ? `#${mat.color.getHexString()}` : '#7b9dcc',
          metalness: mat.metalness ?? 0,
          roughness: mat.roughness ?? 0.5,
          opacity: mat.opacity ?? 1,
          wireframe: false,
          ...(imported ? { texture: { assetId: imported.asset.id, ...imported.binding } } : {}),
        }
        objects.push(objectSchema.parse(mesh))
      }
    }
    node.children.forEach(child => visit(child, object.id))
  }
  visit(root, null)
  if (!objects.some(o => o.kind === 'mesh'))
    throw new Error('The file has no triangle meshes')
  return objects
}
export async function importModel(
  data: ArrayBuffer | string,
  extension: string,
  label = 'Imported model',
): Promise<ImportedModel> {
  let root: THREE.Object3D
  let disposeRoots: THREE.Object3D[] = []
  let textures: Promise<unknown[]> | undefined
  let revokeUrls: (() => void) | undefined
  if (extension === 'obj' && typeof data === 'string') {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js')
    root = new OBJLoader().parse(data)
    disposeRoots = [root]
  } else if (extension === 'stl' && data instanceof ArrayBuffer) {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js')
    root = new THREE.Mesh(
      new STLLoader().parse(data),
      new THREE.MeshStandardMaterial(),
    )
    disposeRoots = [root]
  } else if (extension === 'glb' && data instanceof ArrayBuffer) {
    assertSelfContainedGLB(data)
    const loaded = await parseGltfSafely(data)
    root = loaded.scene
    disposeRoots = loaded.scenes
    textures = loaded.parser.getDependencies('texture')
    revokeUrls = loaded.revokePendingUrls
  } else if (extension === 'gltf') {
    const text =
      typeof data === 'string'
        ? data
        : new TextDecoder('utf-8').decode(new Uint8Array(data))
    assertSelfContainedGLTF(text)
    const loaded = await parseGltfSafely(text)
    root = loaded.scene
    disposeRoots = loaded.scenes
    textures = loaded.parser.getDependencies('texture')
    revokeUrls = loaded.revokePendingUrls
  } else throw new Error('Choose an OBJ, STL or static self-contained GLB/glTF file')
  let decodedTextures: unknown[] = []
  try {
    if (textures) {
      decodedTextures = await textures
      if (decodedTextures.some(texture => !texture))
        throw new Error(
          'A GLB texture could not be decoded; the model was not imported',
        )
    }
    return objectsFromModel(root, label)
  } finally {
    revokeUrls?.()
    for (const sceneRoot of disposeRoots) disposeScene(sceneRoot)
    for (const tex of decodedTextures) {
      if (tex instanceof THREE.Texture) {
        tex.dispose()
        if (typeof ImageBitmap !== 'undefined' && tex.image instanceof ImageBitmap) {
          tex.image.close()
        }
      }
    }
  }
}
