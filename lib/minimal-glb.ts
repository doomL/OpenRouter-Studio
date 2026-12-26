/**
 * Build a tiny valid GLB (glTF 2.0 binary) with a single triangle.
 * Used by tests and the local 3D mock so the viewer has a real mesh to load.
 */
export function createMinimalGlb(): Buffer {
  const positions = new Float32Array([
    0, 0, 0,
    1, 0, 0,
    0, 1, 0,
  ]);
  const bin = Buffer.from(positions.buffer);

  const json = {
    asset: { version: "2.0", generator: "OpenRouter Studio mock" },
    scenes: [{ nodes: [0] }],
    scene: 0,
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0 },
            mode: 4,
          },
        ],
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        max: [1, 1, 0],
        min: [0, 0, 0],
      },
    ],
    bufferViews: [
      {
        buffer: 0,
        byteOffset: 0,
        byteLength: bin.length,
      },
    ],
    buffers: [{ byteLength: bin.length }],
  };

  let jsonText = JSON.stringify(json);
  while (jsonText.length % 4 !== 0) jsonText += " ";
  const jsonBuf = Buffer.from(jsonText, "utf8");

  const binPaddedLen = Math.ceil(bin.length / 4) * 4;
  const binBuf = Buffer.alloc(binPaddedLen);
  bin.copy(binBuf);

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const out = Buffer.alloc(totalLength);
  out.writeUInt32LE(0x46546c67, 0); // glTF
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLength, 8);

  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // JSON
  jsonBuf.copy(out, 20);

  const binChunkStart = 20 + jsonBuf.length;
  out.writeUInt32LE(binBuf.length, binChunkStart);
  out.writeUInt32LE(0x004e4942, binChunkStart + 4); // BIN
  binBuf.copy(out, binChunkStart + 8);
  return out;
}

export function isGlbBuffer(buf: Buffer | Uint8Array): boolean {
  if (buf.length < 12) return false;
  const view = buf instanceof Buffer ? buf : Buffer.from(buf);
  return view.readUInt32LE(0) === 0x46546c67 && view.readUInt32LE(4) === 2;
}
