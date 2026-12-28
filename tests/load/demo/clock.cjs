// Preload (node -r): the process believes it is LOAD_CLOCK_FILE milliseconds later than it is.
// The harness moves a server through a day by rewriting that file.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require("node:fs");
const file = process.env.LOAD_CLOCK_FILE;
if (file) {
  const RealDate = Date;
  let offset = 0;
  let readAt = -1e9;
  const current = () => {
    const at = performance.now();
    if (at - readAt > 100) {
      readAt = at;
      try {
        offset = Number(fs.readFileSync(file, "utf8")) || 0;
      } catch {
        // being rewritten: keep the last value
      }
    }
    return offset;
  };
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + current());
      else super(...args);
    }
    // Own properties: Next copies only those when it wraps Date.
    static parse = RealDate.parse;
    static UTC = RealDate.UTC;
    static now() {
      return RealDate.now() + current();
    }
  };
}
