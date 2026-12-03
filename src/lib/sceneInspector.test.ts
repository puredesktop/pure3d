// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  SceneInspectionError,
  assertInspectFileSize,
  assertSelfContainedPreviewAsset,
  formatBytes,
  inspectAssetFile,
  inspectGLB,
  inspectGLTF,
  inspectThreeScene,
  inspectUSDA,
  inspectUSDZ,
} from './sceneInspector'
import { emptyScene, makeObject } from './scene'
import { exportScene } from './threeScene'
import { importModel, objectsFromModel } from './importModel'

/** Build a valid minimal ZIP archive (Store or custom compression method) for USDZ testing. */
function buildZip(
  files: Array<{ name: string; data: Uint8Array; method?: number }>,
  options: { omitEocd?: boolean } = {},
): ArrayBuffer {
  const encoder = new TextEncoder()
  const localParts: Uint8Array[] = []
  const cdParts: Uint8Array[] = []
  let offset = 0

  for (const file of files) {
    const nameBytes = encoder.encode(file.name)
    const method = file.method ?? 0
    const local = new Uint8Array(30 + nameBytes.length + file.data.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0, true)
    lv.setUint16(8, method, true)
    lv.setUint32(18, file.data.length, true)
    lv.setUint32(22, file.data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    local.set(nameBytes, 30)
    local.set(file.data, 30 + nameBytes.length)
    localParts.push(local)

    const cd = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(cd.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0, true)
    cv.setUint16(10, method, true)
    cv.setUint32(20, file.data.length, true)
    cv.setUint32(24, file.data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    cd.set(nameBytes, 46)
    cdParts.push(cd)

    offset += local.length
  }

  const cdOffset = offset
  const cdSize = cdParts.reduce((sum, p) => sum + p.length, 0)
  const eocd = new Uint8Array(options.omitEocd ? 0 : 22)
  if (!options.omitEocd) {
    const ev = new DataView(eocd.buffer)
    ev.setUint32(0, 0x06054b50, true)
    ev.setUint16(8, files.length, true)
    ev.setUint16(10, files.length, true)
    ev.setUint32(12, cdSize, true)
    ev.setUint32(16, cdOffset, true)
  }

  const total = offset + (options.omitEocd ? 0 : cdSize + eocd.length)
  const out = new Uint8Array(total)
  let cursor = 0
  for (const part of localParts) {
    out.set(part, cursor)
    cursor += part.length
  }
  if (!options.omitEocd) {
    for (const part of cdParts) {
      out.set(part, cursor)
      cursor += part.length
    }
    out.set(eocd, cursor)
  }
  return out.buffer
}

function buildGlbFromJson(jsonObj: unknown, bin?: Uint8Array): ArrayBuffer {
  const rawJson = new TextEncoder().encode(JSON.stringify(jsonObj))
  const paddedJsonLen = Math.ceil(rawJson.length / 4) * 4
  const jsonChunk = new Uint8Array(paddedJsonLen)
  jsonChunk.fill(0x20)
  jsonChunk.set(rawJson)

  const paddedBinLen = bin ? Math.ceil(bin.length / 4) * 4 : 0
  const totalLength = 12 + 8 + paddedJsonLen + (bin ? 8 + paddedBinLen : 0)
  const out = new Uint8Array(totalLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, totalLength, true)
  view.setUint32(12, paddedJsonLen, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.set(jsonChunk, 20)

  if (bin) {
    const binStart = 20 + paddedJsonLen
    view.setUint32(binStart, paddedBinLen, true)
    view.setUint32(binStart + 4, 0x004e4942, true)
    out.set(bin, binStart + 8)
  }
  return out.buffer
}

describe('GLB & glTF 2.0 inspection', () => {
  it('inspects an actual exported GLB with geometry, PBR material, bounds, animations, and hierarchy', async () => {
    const scene = emptyScene('Inspectable Box')
    const box = makeObject('box', 'Hero Cube')
    box.material = { color: '#cc5533', metalness: 0.75, roughness: 0.25 }
    scene.objects.push(box)
    scene.settings.duration = 2
    scene.keyframes = [
      { objectId: box.id, property: 'position', time: 0, value: [0, 0, 0], easing: 'linear' },
      { objectId: box.id, property: 'position', time: 2, value: [2, 0, 0], easing: 'linear' },
    ]
    const exported = await exportScene(scene, 'glb', 0)
    const buffer = exported.data as ArrayBuffer

    const report = inspectAssetFile('hero-cube.glb', buffer)
    expect(report.format).toBe('GLB')
    expect(report.fileSizeBytes).toBe(buffer.byteLength)
    expect(report.version).toBe('2.0')
    expect(report.meshCount).toBe(1)
    expect(report.vertexCount).toBeGreaterThanOrEqual(24)
    expect(report.triangleCount).toBe(12)
    expect(report.materialCount).toBe(1)
    expect(report.materials[0]!.metallic).toBeCloseTo(0.75, 2)
    expect(report.materials[0]!.roughness).toBeCloseTo(0.25, 2)
    expect(report.animationCount).toBe(1)
    expect(report.bounds).not.toBeNull()
    expect(report.bounds!.size[0]).toBeCloseTo(1, 2)
    expect(report.bounds!.size[1]).toBeCloseTo(1, 2)
    expect(report.bounds!.size[2]).toBeCloseTo(1, 2)
    expect(report.hierarchy.length).toBeGreaterThan(0)
    expect(report.canLoadIntoViewport).toBe(true)
  })

  it('inspects a self-contained glTF 2.0 JSON and imports it via importModel', async () => {
    // 1 triangle (3 vertices * 3 floats = 36 bytes)
    const verts = new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0])
    const bytes = new Uint8Array(verts.buffer)
    const b64 = btoa(String.fromCharCode(...bytes))
    const gltf = {
      asset: { version: '2.0', generator: 'Pure3D Test' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'TriNode', mesh: 0, translation: [1, 2, 3] }],
      meshes: [
        {
          name: 'TriMesh',
          primitives: [{ attributes: { POSITION: 0 }, material: 0, mode: 4 }],
        },
      ],
      materials: [
        {
          name: 'Matte Gold',
          pbrMetallicRoughness: {
            baseColorFactor: [1, 0.5, 0, 1],
            metallicFactor: 0.9,
            roughnessFactor: 0.3,
          },
        },
      ],
      buffers: [{ uri: `data:application/octet-stream;base64,${b64}`, byteLength: 36 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: 'VEC3',
          min: [0, 0, 0],
          max: [2, 3, 0],
        },
      ],
    }
    const text = JSON.stringify(gltf)
    const report = inspectGLTF(text, 'triangle.gltf')
    expect(report.format).toBe('glTF 2.0')
    expect(report.meshCount).toBe(1)
    expect(report.vertexCount).toBe(3)
    expect(report.triangleCount).toBe(1)
    expect(report.bounds).toEqual({
      min: [1, 2, 3],
      max: [3, 5, 3],
      size: [2, 3, 0],
      center: [2, 3.5, 3],
    })
    expect(report.materials[0]!.name).toBe('Matte Gold')
    expect(report.materials[0]!.metallic).toBe(0.9)
    expect(report.materials[0]!.roughness).toBe(0.3)
    expect(report.canLoadIntoViewport).toBe(true)

    const imported = await importModel(text, 'gltf', 'triangle.gltf')
    expect(imported.some(o => o.kind === 'mesh')).toBe(true)
  })

  it('rejects corrupt/truncated GLB headers and integer-overflow chunk lengths safely', () => {
    expect(() => inspectGLB(new ArrayBuffer(0), 'empty.glb')).toThrow(SceneInspectionError)
    expect(() => inspectGLB(new ArrayBuffer(8), 'short.glb')).toThrow(/too small/i)

    // Invalid magic
    const badMagic = new ArrayBuffer(24)
    new DataView(badMagic).setUint32(0, 0xdeadbeef, true)
    expect(() => inspectGLB(badMagic, 'bad.glb')).toThrow(/glTF binary header/i)

    // Unsupported version 1
    const v1 = new ArrayBuffer(24)
    const v1v = new DataView(v1)
    v1v.setUint32(0, 0x46546c67, true)
    v1v.setUint32(4, 1, true)
    v1v.setUint32(8, 24, true)
    expect(() => inspectGLB(v1, 'v1.glb')).toThrow(/version 1/i)

    // Declared length > actual buffer
    const truncated = new ArrayBuffer(24)
    const tv = new DataView(truncated)
    tv.setUint32(0, 0x46546c67, true)
    tv.setUint32(4, 2, true)
    tv.setUint32(8, 9999, true)
    expect(() => inspectGLB(truncated, 'trunc.glb')).toThrow(/truncated/i)

    // Integer-overflow chunk length (0xffffffff)
    const overflow = new ArrayBuffer(24)
    const ov = new DataView(overflow)
    ov.setUint32(0, 0x46546c67, true)
    ov.setUint32(4, 2, true)
    ov.setUint32(8, 24, true)
    ov.setUint32(12, 0xffffffff, true)
    ov.setUint32(16, 0x4e4f534a, true)
    expect(() => inspectGLB(overflow, 'overflow.glb')).toThrow(/exceeding declared length/i)

    // Non-JSON first chunk
    const nonJson = new ArrayBuffer(24)
    const njv = new DataView(nonJson)
    njv.setUint32(0, 0x46546c67, true)
    njv.setUint32(4, 2, true)
    njv.setUint32(8, 24, true)
    njv.setUint32(12, 4, true)
    njv.setUint32(16, 0x004e4942, true)
    expect(() => inspectGLB(nonJson, 'nonjson.glb')).toThrow(/First GLB chunk must be JSON/i)
  })

  it('guards against cyclic glTF node graphs and flags external buffers and Draco compression', () => {
    const glb = buildGlbFromJson({
      asset: { version: '2.0' },
      extensionsRequired: ['KHR_draco_mesh_compression'],
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [
        { name: 'A', children: [1] },
        { name: 'B', children: [0] },
      ],
      buffers: [{ uri: 'external.bin', byteLength: 100 }],
      meshes: [
        {
          name: 'StripMesh',
          primitives: [{ attributes: { POSITION: 0 }, mode: 5 }],
        },
      ],
      accessors: [{ componentType: 5126, count: 6, type: 'VEC3' }],
    })
    const report = inspectGLB(glb, 'cyclic.glb')
    expect(report.triangleCount).toBe(4) // TRIANGLE_STRIP: 6 - 2 = 4
    expect(report.canLoadIntoViewport).toBe(false)
    expect(report.issues.some(i => i.code === 'CYCLIC_NODE_GRAPH')).toBe(true)
    expect(report.issues.some(i => i.code === 'EXTERNAL_RESOURCES')).toBe(true)
    expect(report.issues.some(i => i.code === 'REQUIRED_COMPRESSION_EXTENSION')).toBe(true)
  })

  it('rejects duplicate GLB JSON/BIN chunks, external image URIs, and out-of-bounds bufferViews', async () => {
    // Duplicate JSON chunk GLB (smuggled second JSON chunk)
    const j1 = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' } }))
    const p1 = Math.ceil(j1.length / 4) * 4
    const j2 = new TextEncoder().encode(
      JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: 'https://evil.example/a.png' }] }),
    )
    const p2 = Math.ceil(j2.length / 4) * 4
    const dupTotal = 12 + 8 + p1 + 8 + p2
    const dupBuf = new Uint8Array(dupTotal)
    const dv = new DataView(dupBuf.buffer)
    dv.setUint32(0, 0x46546c67, true)
    dv.setUint32(4, 2, true)
    dv.setUint32(8, dupTotal, true)
    dv.setUint32(12, p1, true)
    dv.setUint32(16, 0x4e4f534a, true)
    dupBuf.fill(0x20, 20, 20 + p1)
    dupBuf.set(j1, 20)
    const secondOffset = 20 + p1
    dv.setUint32(secondOffset, p2, true)
    dv.setUint32(secondOffset + 4, 0x4e4f534a, true)
    dupBuf.fill(0x20, secondOffset + 8, secondOffset + 8 + p2)
    dupBuf.set(j2, secondOffset + 8)

    expect(() => inspectGLB(dupBuf.buffer, 'dup-json.glb')).toThrow(/Duplicate GLB JSON chunk/i)
    expect(() => assertSelfContainedPreviewAsset(dupBuf.buffer, 'dup-json.glb')).toThrow(/Duplicate GLB JSON chunk/i)
    await expect(importModel(dupBuf.buffer, 'glb')).rejects.toThrow(/Duplicate GLB JSON chunk/i)

    // External image URI must block viewport preview loading
    const extImgGltf = JSON.stringify({
      asset: { version: '2.0' },
      images: [{ uri: 'textures/external.png' }],
    })
    const extReport = inspectGLTF(extImgGltf, 'ext-img.gltf')
    expect(extReport.canLoadIntoViewport).toBe(false)
    expect(() => assertSelfContainedPreviewAsset(extImgGltf, 'ext-img.gltf')).toThrow(/external/i)

    // Out-of-bounds bufferView against GLB BIN chunk
    const oobGlb = buildGlbFromJson(
      {
        asset: { version: '2.0' },
        buffers: [{ byteLength: 100 }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 64 }],
      },
      new Uint8Array(16),
    )
    const oobReport = inspectGLB(oobGlb, 'oob.glb')
    expect(oobReport.canLoadIntoViewport).toBe(false)
    expect(oobReport.issues.some(i => i.code === 'BUFFER_VIEW_OUT_OF_BOUNDS')).toBe(true)
    expect(() => assertSelfContainedPreviewAsset(oobGlb, 'oob.glb')).toThrow(/exceeds available buffer length|exceeding embedded GLB BIN/i)

    // Duplicate BIN chunks must be rejected
    const jsonChunk = new TextEncoder().encode('{"asset":{"version":"2.0"}} ')
    const binTotal = 12 + 8 + jsonChunk.length + 8 + 4 + 8 + 4
    const dupBin = new Uint8Array(binTotal)
    const dbv = new DataView(dupBin.buffer)
    dbv.setUint32(0, 0x46546c67, true)
    dbv.setUint32(4, 2, true)
    dbv.setUint32(8, binTotal, true)
    dbv.setUint32(12, jsonChunk.length, true)
    dbv.setUint32(16, 0x4e4f534a, true)
    dupBin.set(jsonChunk, 20)
    const b1 = 20 + jsonChunk.length
    dbv.setUint32(b1, 4, true)
    dbv.setUint32(b1 + 4, 0x004e4942, true)
    const b2 = b1 + 12
    dbv.setUint32(b2, 4, true)
    dbv.setUint32(b2 + 4, 0x004e4942, true)
    expect(() => inspectGLB(dupBin.buffer, 'dup-bin.glb')).toThrow(/Duplicate GLB BIN chunk/i)

    // Short inline data URI & out-of-bounds accessor must fail validation
    const badAccGltf = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ uri: 'data:application/octet-stream;base64,AAAA', byteLength: 3 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 3 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' }],
    })
    expect(() => assertSelfContainedPreviewAsset(badAccGltf, 'bad-acc.gltf')).toThrow(/exceeding bufferView length/i)

    // Editable import explicitly rejects InstancedMesh instead of silently dropping instances
    const instGroup = new THREE.Group()
    const instMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 3)
    instGroup.add(instMesh)
    expect(() => objectsFromModel(instGroup, 'instanced')).toThrow(/EXT_mesh_gpu_instancing/i)
    instMesh.geometry.dispose()
    ;(instMesh.material as THREE.Material).dispose()
    instMesh.dispose()
  })
})

describe('USDZ & USDA inspection', () => {
  const sampleUsda = `#usda 1.0
(
    defaultPrim = "Root"
    metersPerUnit = 1
    upAxis = "Y"
    startTimeCode = 0
    endTimeCode = 24
)

def Xform "Root"
{
    def Mesh "StudioCube"
    {
        float3[] extent = [(-1, 0, -1), (1, 2, 1)]
        int[] faceVertexCounts = [4, 4, 3]
        point3f[] points = [(-1, 0, -1), (1, 0, -1), (1, 2, -1), (-1, 2, -1), (0, 2, 1)]
        double3 xformOp:translate.timeSamples = {
            0: (0, 0, 0),
            24: (0, 1, 0),
        }
    }

    def Scope "Materials"
    {
        def Material "CeramicGlaze"
        {
            def Shader "PreviewSurface"
            {
                color3f inputs:diffuseColor = (0.9, 0.85, 0.78)
                float inputs:metallic = 0.1
                float inputs:roughness = 0.35
                asset inputs:file = @textures/ceramic_albedo.png@
            }
        }
    }
}
`

  it('parses ASCII .usda hierarchy, meshes, quad triangulation, bounds, PBR materials, and timeSamples', () => {
    const report = inspectUSDA(sampleUsda, 'studio.usda')
    expect(report.format).toBe('USDA')
    expect(report.version).toBe('1.0')
    expect(report.meshCount).toBe(1)
    expect(report.vertexCount).toBe(5)
    // Two quads (2 tris each) + one tri = 5 triangles
    expect(report.triangleCount).toBe(5)
    expect(report.materialCount).toBe(1)
    expect(report.materials[0]!.name).toBe('CeramicGlaze')
    expect(report.materials[0]!.metallic).toBe(0.1)
    expect(report.materials[0]!.roughness).toBe(0.35)
    expect(report.textureCount).toBe(1)
    expect(report.animationCount).toBe(1)
    expect(report.bounds).toEqual({
      min: [-1, 0, -1],
      max: [1, 2, 1],
      size: [2, 2, 2],
      center: [0, 1, 0],
    })
    expect(report.hierarchy).toHaveLength(1)
    expect(report.hierarchy[0]!.name).toBe('Root')
    expect(report.hierarchy[0]!.children.map(c => c.name)).toEqual(['StudioCube', 'Materials'])
    expect(report.canLoadIntoViewport).toBe(false)
  })

  it('parses an uncompressed USDZ package containing .usda + textures', () => {
    const usdz = buildZip([
      { name: 'scene.usda', data: new TextEncoder().encode(sampleUsda), method: 0 },
      { name: 'textures/ceramic_albedo.png', data: new Uint8Array([137, 80, 78, 71]), method: 0 },
      { name: 'textures/ceramic_roughness.png', data: new Uint8Array([137, 80, 78, 71]), method: 0 },
    ])
    const report = inspectAssetFile('ceramic.usdz', usdz)
    expect(report.format).toBe('USDZ')
    expect(report.fileSizeBytes).toBe(usdz.byteLength)
    expect(report.meshCount).toBe(1)
    expect(report.triangleCount).toBe(5)
    expect(report.textureCount).toBe(2)
    expect(report.assets).toHaveLength(3)
    expect(report.issues).toHaveLength(0)
  })

  it('inspects a binary Crate .usdc USDZ package cleanly without crashing and flags compressed entries', () => {
    const usdcBytes = new Uint8Array(32)
    usdcBytes.set(new TextEncoder().encode('PXR-USDC'), 0)
    usdcBytes[8] = 0
    usdcBytes[9] = 8
    usdcBytes[10] = 0

    const usdz = buildZip([
      { name: 'model.usdc', data: usdcBytes, method: 0 },
      { name: '0/albedo.jpg', data: new Uint8Array(64), method: 8 }, // deflate -> triggers USDZ spec warning
    ])
    const report = inspectUSDZ(usdz, 'crate.usdz')
    expect(report.format).toBe('USDZ')
    expect(report.version).toBe('Crate v0.8.0')
    expect(report.textureCount).toBe(1)
    expect(report.assets).toHaveLength(2)
    expect(report.issues.some(i => i.code === 'USDZ_COMPRESSED_ENTRIES')).toBe(true)
    expect(report.hierarchy.some(n => n.name.includes('Crate v0.8.0'))).toBe(true)
  })

  it('falls back to sequential local ZIP header scanning when EOCD is omitted', () => {
    const usdz = buildZip(
      [{ name: 'scene.usda', data: new TextEncoder().encode(sampleUsda), method: 0 }],
      { omitEocd: true },
    )
    const report = inspectUSDZ(usdz, 'no-eocd.usdz')
    expect(report.format).toBe('USDZ')
    expect(report.meshCount).toBe(1)
    expect(report.issues.some(i => i.code === 'USDZ_MISSING_EOCD')).toBe(true)
  })

  it('rejects corrupt/truncated USDZ archives with actionable errors', () => {
    expect(() => inspectUSDZ(new ArrayBuffer(10), 'tiny.usdz')).toThrow(/too small/i)

    const garbage = new Uint8Array(64).fill(0x55).buffer
    expect(() => inspectUSDZ(garbage, 'garbage.usdz')).toThrow(/not a valid USDZ/i)

    // Corrupt EOCD with out-of-bounds central directory offset
    const badCd = new Uint8Array(40)
    const bv = new DataView(badCd.buffer)
    bv.setUint32(18, 0x06054b50, true)
    bv.setUint16(18 + 10, 1, true)
    bv.setUint32(18 + 12, 100, true)
    bv.setUint32(18 + 16, 99999, true)
    expect(() => inspectUSDZ(badCd.buffer, 'bad-cd.usdz')).toThrow(/exceeds archive size/i)

    expect(() => inspectAssetFile('notes.txt', 'hello world')).toThrow(SceneInspectionError)

    // Declared entry count larger than actual central directory
    const validZip = new Uint8Array(
      buildZip([{ name: 'a.usda', data: new TextEncoder().encode('#usda 1.0\n') }]),
    )
    const eocdOffset = validZip.length - 22
    new DataView(validZip.buffer).setUint16(eocdOffset + 10, 5, true)
    expect(() => inspectUSDZ(validZip.buffer, 'short-cd.usdz')).toThrow(/declared entries/i)

    // Local entry payload overlapping central directory
    const overlapZip = new Uint8Array(
      buildZip([{ name: 'a.usda', data: new TextEncoder().encode('#usda 1.0\n') }]),
    )
    const ovView = new DataView(overlapZip.buffer)
    const cdStart = ovView.getUint32(overlapZip.length - 22 + 16, true)
    ovView.setUint32(cdStart + 20, 999, true)
    expect(() => inspectUSDZ(overlapZip.buffer, 'overlap.usdz')).toThrow(/central directory/i)

    // Pre-read file size guard
    expect(() => assertInspectFileSize('huge.usda', 32 * 1024 * 1024)).toThrow(/exceeds/i)
    expect(() => assertInspectFileSize('empty.glb', 0)).toThrow(/empty/i)
  })
})

describe('Active Three.js scene telemetry', () => {
  it('computes accurate mesh, instanced mesh, material, texture, and world bounding box telemetry while ignoring helpers', () => {
    const root = new THREE.Group()
    const matA = new THREE.MeshStandardMaterial({
      name: 'Painted Metal',
      color: '#3366aa',
      metalness: 0.6,
      roughness: 0.4,
    })
    const tex = new THREE.Texture()
    matA.map = tex

    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 6), matA)
    box.name = 'MainBox'
    box.position.set(1, 2, 3)
    root.add(box)

    const instMat = new THREE.MeshStandardMaterial({ name: 'InstMat', color: '#aaaaaa', roughness: 0.8 })
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), instMat, 5)
    inst.name = 'Cubes'
    root.add(inst)

    // Helpers must be excluded
    const helperMesh = new THREE.Mesh(new THREE.SphereGeometry(0.1), new THREE.MeshBasicMaterial())
    helperMesh.userData = { helper: true }
    root.add(helperMesh)
    root.add(new THREE.GridHelper(10, 10))
    root.add(new THREE.AxesHelper(2))

    const report = inspectThreeScene(root, 'Live Stage')
    expect(report.format).toBe('Pure3D Scene')
    expect(report.fileSizeBytes).toBeNull()
    expect(formatBytes(report.fileSizeBytes)).toBe('Live scene')
    expect(report.meshCount).toBe(2) // MainBox + Cubes (helper ignored)
    expect(report.triangleCount).toBe(12 + 12 * 5) // 1 box + 5 instanced boxes
    expect(report.vertexCount).toBe(24 + 24 * 5)
    expect(report.materialCount).toBe(2)
    expect(report.textureCount).toBe(1)
    expect(report.materials[0]!.textures).toEqual(['baseColor'])
    expect(report.bounds).not.toBeNull()
    expect(report.bounds!.size[0]).toBeGreaterThanOrEqual(2)
    expect(report.bounds!.size[1]).toBeGreaterThanOrEqual(4)
    expect(report.bounds!.size[2]).toBeGreaterThanOrEqual(6)
    expect(report.hierarchy.map(n => n.name)).toEqual(['MainBox', 'Cubes'])

    box.geometry.dispose()
    inst.geometry.dispose()
    inst.dispose()
    matA.dispose()
    instMat.dispose()
    tex.dispose()
    helperMesh.geometry.dispose()
    ;(helperMesh.material as THREE.Material).dispose()
  })
})
