import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

function crc32(buf) {
  let c = ~0
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}

function chunk(type, data) {
  const t = Buffer.from(type)
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])))
  return Buffer.concat([len, t, data, crc])
}

function png(w, h, paint) {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1)
    raw[row] = 0
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = paint(x, y, w, h)
      const i = row + 1 + x * 4
      raw[i] = r
      raw[i + 1] = g
      raw[i + 2] = b
      raw[i + 3] = a
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function blob(w, h, rgb, silhouette) {
  return png(w, h, (x, y) => {
    const nx = (x - w / 2) / (w * 0.32)
    const ny = (y - h * 0.42) / (h * 0.38)
    const body = nx * nx + ny * ny < 1
    const head = (x - w / 2) ** 2 / (w * 0.16) ** 2 + (y - h * 0.18) ** 2 / (h * 0.12) ** 2 < 1
    const on = silhouette ? body || head : body || head || (y > h * 0.82 && Math.abs(x - w / 2) < w * 0.22)
    if (!on) return [0, 0, 0, 0]
    return [...rgb, 255]
  })
}

const monsters = {
  companion: [224, 160, 96],
  deer: [139, 90, 43],
  goblin: [106, 143, 74],
  goblin_archer: [143, 106, 58],
  goblin_shaman: [106, 74, 143],
  ant: [138, 58, 42],
  ant_soldier: [92, 36, 24],
  porx: [196, 122, 106],
  porx_brute: [143, 74, 66],
  _fallback: [90, 90, 90],
}
const races = {
  goblin: [70, 90, 50],
  ant: [90, 40, 30],
  porx: [120, 70, 60],
  _fallback: [70, 70, 70],
}

const root = path.resolve('data/img')
fs.mkdirSync(path.join(root, 'monsters'), { recursive: true })
fs.mkdirSync(path.join(root, 'race'), { recursive: true })
for (const [id, rgb] of Object.entries(monsters)) {
  fs.writeFileSync(path.join(root, 'monsters', `${id}.png`), blob(96, 128, rgb, false))
}
for (const [id, rgb] of Object.entries(races)) {
  fs.writeFileSync(path.join(root, 'race', `${id}.png`), blob(96, 128, rgb, true))
}
console.log('pngs', Object.keys(monsters).length, Object.keys(races).length)
