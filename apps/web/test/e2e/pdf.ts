// A small reader for the PDFs Chromium prints (page.pdf), so the print tests can count pages and
// read the text back without a PDF library: Skia writes plain objects with Flate streams, Type0
// fonts with a ToUnicode CMap, and text as hex glyph strings in Tj/TJ. Enough for these tests;
// not a general PDF parser.
import { inflateSync } from 'node:zlib'

interface PdfObject {
  dict: string
  stream: Buffer | null
}

function objects(pdf: Buffer): Map<number, PdfObject> {
  const text = pdf.toString('latin1')
  const out = new Map<number, PdfObject>()
  const head = /(\d+) 0 obj\b/g
  for (let m = head.exec(text); m; m = head.exec(text)) {
    const start = m.index + m[0].length
    const end = text.indexOf('endobj', start)
    if (end < 0) break
    const body = text.slice(start, end)
    const s = body.indexOf('stream')
    let dict = body
    let stream: Buffer | null = null
    if (s >= 0 && !/^\s*\[/.test(body)) {
      dict = body.slice(0, s)
      let from = s + 'stream'.length
      if (body[from] === '\r') from++
      if (body[from] === '\n') from++
      const len = /\/Length (\d+)(?! \d+ R)/.exec(dict)
      const to = len ? from + Number(len[1]) : body.lastIndexOf('endstream')
      const raw = Buffer.from(body.slice(from, to), 'latin1')
      stream = /\/FlateDecode/.test(dict) ? inflateSync(raw) : raw
    }
    out.set(Number(m[1]), { dict, stream })
    head.lastIndex = end
  }
  return out
}

const utf16 = (hex: string): string => {
  let s = ''
  for (let i = 0; i + 4 <= hex.length; i += 4) {
    s += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16))
  }
  return s
}

/** A ToUnicode CMap: glyph code (hex, upper case) to its text. */
function toUnicode(cmap: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, src, dst] of (block[1] ?? '').matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      map.set((src ?? '').toUpperCase(), utf16(dst ?? ''))
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = block[1] ?? ''
    for (const r of body.matchAll(
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g,
    )) {
      const lo = Number.parseInt(r[1] ?? '0', 16)
      const hi = Number.parseInt(r[2] ?? '0', 16)
      const width = (r[1] ?? '').length
      const list = r[4] ? [...r[4].matchAll(/<([0-9A-Fa-f]+)>/g)].map((x) => x[1] ?? '') : null
      for (let c = lo; c <= hi; c++) {
        const key = c.toString(16).toUpperCase().padStart(width, '0')
        if (list) map.set(key, utf16(list[c - lo] ?? ''))
        else {
          const base = Number.parseInt(r[3] ?? '0', 16) + (c - lo)
          map.set(key, String.fromCharCode(base))
        }
      }
    }
  }
  return map
}

const refs = (s: string): number[] => [...s.matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]))

/** The dict text of `key`: inline (<<…>>, balanced) or the referenced object's. */
function subDict(objs: Map<number, PdfObject>, dict: string, key: string): string {
  const at = dict.indexOf(`/${key}`)
  if (at < 0) return ''
  const rest = dict.slice(at + key.length + 1).trimStart()
  const ref = /^(\d+) 0 R/.exec(rest)
  if (ref) return objs.get(Number(ref[1]))?.dict ?? ''
  if (!rest.startsWith('<<')) return ''
  let depth = 0
  for (let i = 0; i < rest.length - 1; i++) {
    if (rest.startsWith('<<', i)) {
      depth++
      i++
    } else if (rest.startsWith('>>', i)) {
      depth--
      i++
      if (depth === 0) return rest.slice(0, i + 1)
    }
  }
  return rest
}

export interface PdfPage {
  /** The page's text, one string per text object (BT … ET), in the order drawn. */
  runs: string[]
  /** The runs joined with newlines. */
  text: string
  /** The media box in points: [x0, y0, x1, y1]. */
  mediaBox: number[]
}

/** The pages of a Chromium-printed PDF, with the text each one draws. */
export function readPdf(pdf: Buffer): PdfPage[] {
  const objs = objects(pdf)
  const pages: PdfPage[] = []
  for (const [, o] of objs) {
    if (!/\/Type\s*\/Page(?![s\w])/.test(o.dict)) continue
    const fontDict = subDict(objs, subDict(objs, o.dict, 'Resources') || o.dict, 'Font')
    const fonts = new Map<string, Map<string, string>>()
    for (const f of fontDict.matchAll(/\/([\w.+-]+)\s+(\d+) 0 R/g)) {
      const font = objs.get(Number(f[2]))
      const tu = font && /\/ToUnicode (\d+) 0 R/.exec(font.dict)
      const cmap = tu ? objs.get(Number(tu[1]))?.stream?.toString('latin1') : undefined
      fonts.set(f[1] ?? '', cmap ? toUnicode(cmap) : new Map())
    }
    const contents = /\/Contents\s*(\[[^\]]*\]|\d+ 0 R)/.exec(o.dict)
    const streams = contents ? refs(contents[1] ?? '').map((r) => objs.get(r)?.stream) : []
    const ops = streams.map((s) => s?.toString('latin1') ?? '').join('\n')
    const runs: string[] = []
    let font = new Map<string, string>()
    let run = ''
    const show = (hex: string) => {
      const step = [...font.keys()][0]?.length ?? 4
      for (let i = 0; i + step <= hex.length; i += step) {
        run += font.get(hex.slice(i, i + step).toUpperCase()) ?? ''
      }
    }
    const token =
      /\/([\w.+-]+)\s+[\d.]+\s+Tf|<([0-9A-Fa-f]*)>\s*Tj|\[((?:[^\]])*)\]\s*TJ|\bBT\b|\bET\b/g
    for (const t of ops.matchAll(token)) {
      if (t[1] !== undefined) font = fonts.get(t[1]) ?? new Map()
      else if (t[2] !== undefined) show(t[2])
      else if (t[3] !== undefined)
        for (const h of t[3].matchAll(/<([0-9A-Fa-f]*)>/g)) show(h[1] ?? '')
      else if (t[0] === 'ET') {
        if (run) runs.push(run)
        run = ''
      }
    }
    if (run) runs.push(run)
    const box = /\/MediaBox\s*\[([^\]]*)\]/.exec(o.dict)
    pages.push({
      runs,
      text: runs.join('\n'),
      mediaBox: (box?.[1] ?? '').trim().split(/\s+/).map(Number),
    })
  }
  return pages
}
