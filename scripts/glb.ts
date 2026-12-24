// Minimal binary glTF 2.0 writer for vertex-coloured meshes. Vertices are
// welded and quantised (KHR_mesh_quantization): normals in bytes, colours in shorts.
import type * as THREE from 'three';

export interface GlbNode {
  name: string;
  translation?: [number, number, number];
  mesh?: { geo: THREE.BufferGeometry; material: string };
  children?: GlbNode[];
}

export function writeGlb(roots: GlbNode[], materials: string[]): Uint8Array {
  const json: any = {
    asset: { version: '2.0', generator: 'mivtza-degel build-models' },
    extensionsUsed: ['KHR_mesh_quantization'],
    extensionsRequired: ['KHR_mesh_quantization'],
    scene: 0,
    scenes: [{ nodes: [] as number[] }],
    nodes: [] as any[],
    meshes: [] as any[],
    materials: materials.map((name) => ({ name, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.8 } })),
    accessors: [] as any[],
    bufferViews: [] as any[],
    buffers: [{ byteLength: 0 }],
  };
  const chunks: Uint8Array[] = [];
  let offset = 0;
  type Arr = Float32Array | Int8Array | Uint16Array | Uint32Array;
  const TYPE = (a: Arr) => (a instanceof Float32Array ? 5126 : a instanceof Int8Array ? 5120 : a instanceof Uint16Array ? 5123 : 5125);
  const addAccessor = (arr: Arr, size: number, stride: number, target: number, extra: object = {}) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const pad = (4 - (offset % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      offset += pad;
    }
    chunks.push(bytes.slice());
    const view: any = { buffer: 0, byteOffset: offset, byteLength: bytes.byteLength, target };
    if (stride) view.byteStride = stride;
    json.bufferViews.push(view);
    offset += bytes.byteLength;
    const per = stride ? stride / arr.BYTES_PER_ELEMENT : size;
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: TYPE(arr), count: arr.length / per, type: size === 1 ? 'SCALAR' : `VEC${size}`, ...extra });
    return json.accessors.length - 1;
  };
  const addNode = (n: GlbNode): number => {
    const node: any = { name: n.name };
    if (n.translation && n.translation.some((v) => v !== 0)) node.translation = n.translation;
    if (n.mesh) {
      const g = n.mesh.geo.index ? n.mesh.geo.toNonIndexed() : n.mesh.geo;
      const P = g.attributes.position.array;
      const N = g.attributes.normal.array;
      const C = g.attributes.color.array;
      const seen = new Map<string, number>();
      const pos: number[] = [];
      const nor: number[] = [];
      const col: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i < P.length / 3; i++) {
        const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1;
        const p = [0, 1, 2].map((k) => Math.round(P[i * 3 + k] * 256) / 256);
        const q = [0, 1, 2].map((k) => Math.round((N[i * 3 + k] / l) * 127));
        const c = [0, 1, 2, 3].map((k) => Math.round(Math.min(1, Math.max(0, C[i * 4 + k])) * 65535));
        const key = [...p, ...q, ...c.map((v) => v >> 5)].join();
        let j = seen.get(key);
        if (j === undefined) {
          j = seen.size;
          seen.set(key, j);
          pos.push(...p);
          nor.push(...q, 0);
          col.push(...c);
        }
        idx.push(j);
      }
      const min = [0, 1, 2].map((k) => pos.reduce((a, v, i) => (i % 3 === k ? Math.min(a, v) : a), Infinity));
      const max = [0, 1, 2].map((k) => pos.reduce((a, v, i) => (i % 3 === k ? Math.max(a, v) : a), -Infinity));
      const attrs = {
        POSITION: addAccessor(new Float32Array(pos), 3, 0, 34962, { min, max }),
        NORMAL: addAccessor(new Int8Array(nor), 3, 4, 34962, { normalized: true }),
        COLOR_0: addAccessor(new Uint16Array(col), 4, 0, 34962, { normalized: true }),
      };
      const indices = addAccessor(seen.size > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1, 0, 34963);
      json.meshes.push({ name: n.name, primitives: [{ attributes: attrs, indices, material: materials.indexOf(n.mesh.material) }] });
      node.mesh = json.meshes.length - 1;
    }
    json.nodes.push(node);
    const idx = json.nodes.length - 1;
    if (n.children?.length) node.children = n.children.map(addNode);
    return idx;
  };
  for (const r of roots) json.scenes[0].nodes.push(addNode(r));
  const binLen = Math.ceil(offset / 4) * 4;
  json.buffers[0].byteLength = binLen;
  const enc = new TextEncoder();
  let jsonBytes = enc.encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  jsonBytes = new Uint8Array([...jsonBytes, ...new Array(jsonPad).fill(0x20)]);
  const total = 12 + 8 + jsonBytes.length + 8 + binLen;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  let p = 20 + jsonBytes.length;
  dv.setUint32(p, binLen, true);
  dv.setUint32(p + 4, 0x004e4942, true);
  p += 8;
  for (const c of chunks) {
    out.set(c, p);
    p += c.byteLength;
  }
  return out;
}
