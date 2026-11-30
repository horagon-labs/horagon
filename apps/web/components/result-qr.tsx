// The printed result's code (first screen v2 §6 "Print", S11b): a QR code to this page's own
// address, drawn on the server as one path (ECC M, 30 mm, ink #17191d on surface-raised #ffffff),
// with the full address printed under it so a reader without a camera can type it. A server
// component: app/verify/[market]/page.tsx renders it and hands the island the finished markup,
// so the encoder (lib/server/qr.ts) never reaches the browser.
import { qrDrawing } from '../lib/server/qr'

export function ResultQr({ href }: { href: string }) {
  const { size, d } = qrDrawing(href)
  return (
    <figure className="space-y-1" data-qr={href}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label="QR code of this page's address"
        shapeRendering="crispEdges"
        className="block h-[30mm] w-[30mm]"
        data-qr-modules={size}
      >
        <rect width={size} height={size} className="fill-surface-raised" />
        <path d={d} className="fill-ink" />
      </svg>
      <figcaption className="ledger break-all text-ink" data-qr-url>
        {href}
      </figcaption>
    </figure>
  )
}
