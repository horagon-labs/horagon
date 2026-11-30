// A small PNG reader for Playwright's screenshots (8-bit RGB or RGBA, not interlaced), so a test
// can hand what Chromium painted to jsQR without an image library.
import { inflateSync } from 'node:zlib'

export interface Rgba {
  width: number
  height: number
  data: Uint8ClampedArray
}

export function readPng(png: Buffer): Rgba {
  let at = 8
  let width = 0
  let height = 0
  let channels = 4
  const idat: Buffer[] = []
  while (at < png.length) {
    const len = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    const body = png.subarray(at + 8, at + 8 + len)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      const depth = body[8]
      const color = body[9]
      if (depth !== 8 || (color !== 2 && color !== 6) || body[12] !== 0) {
        throw new Error(`unsupported PNG: depth ${depth}, colour type ${color}`)
      }
      channels = color === 6 ? 4 : 3
    } else if (type === 'IDAT') idat.push(body)
    else if (type === 'IEND') break
    at += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const px = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? (px[y * stride + x - channels] ?? 0) : 0
      const b = y > 0 ? (px[(y - 1) * stride + x] ?? 0) : 0
      const c = x >= channels && y > 0 ? (px[(y - 1) * stride + x - channels] ?? 0) : 0
      const v = line[x] ?? 0
      let out = v
      if (filter === 1) out = v + a
      else if (filter === 2) out = v + b
      else if (filter === 3) out = v + ((a + b) >> 1)
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        out = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
      }
      px[y * stride + x] = out & 0xff
    }
  }
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = px[i * channels] ?? 0
    data[i * 4 + 1] = px[i * channels + 1] ?? 0
    data[i * 4 + 2] = px[i * channels + 2] ?? 0
    data[i * 4 + 3] = channels === 4 ? (px[i * channels + 3] ?? 255) : 255
  }
  return { width, height, data }
}
