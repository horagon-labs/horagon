// The glyphs the client board and the header chip draw (first screen v2 §8.3, §11: v2 adds 0 B
// of client JS). They are built here, on the server, and handed to those client components as
// rendered nodes, so no Glyph code ships in a client chunk: the flight data carries the <svg>, as
// it carries the story card. A node can be placed any number of times, so one set serves every
// row. No hooks and no 'use client': only the page and the layout (server) call these.
import type { ReactNode } from 'react'
import { Glyph } from './glyph'

/** The board's marks: ● live count, ★ / ☆ follow, the follow caret and the row's ◆ yours. */
export interface BoardGlyphs {
  live: ReactNode
  star: ReactNode
  starOpen: ReactNode
  caret: ReactNode
  entry: ReactNode
}

export function boardGlyphs(): BoardGlyphs {
  return {
    live: <Glyph name="live" className="text-live" />,
    star: <Glyph name="star" />,
    starOpen: <Glyph name="star-open" />,
    caret: <Glyph name="caret-down" className="group-open:rotate-180" />,
    entry: <Glyph name="entry" className="text-15 text-live" />,
  }
}

/** The header chip's ◆ (components/chrono/your-hour.tsx), drawn by the layout. */
export function entryMark(): ReactNode {
  return <Glyph name="entry" className="text-live" />
}
