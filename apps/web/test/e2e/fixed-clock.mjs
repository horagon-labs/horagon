// The e2e clock for the first-screen server (first screen v2 S9), loaded with `node --import` by
// scripts/lib/serve.mjs `--now`: Date starts at E2E_NOW and runs from there, so the server's
// first frames meet the recorded ET 11-27 night as the morning after. Local gates only.
const target = Date.parse(process.env.E2E_NOW ?? '')
if (Number.isFinite(target)) {
  const RealDate = Date
  const offset = target - RealDate.now()
  class E2EDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + offset)
      else super(...args)
    }
    static now() {
      return RealDate.now() + offset
    }
  }
  // Own statics too (UTC, parse): a runtime that copies Date's own properties must find them.
  for (const name of Object.getOwnPropertyNames(RealDate)) {
    if (!Object.hasOwn(E2EDate, name)) {
      Object.defineProperty(E2EDate, name, Object.getOwnPropertyDescriptor(RealDate, name))
    }
  }
  globalThis.Date = E2EDate
}
