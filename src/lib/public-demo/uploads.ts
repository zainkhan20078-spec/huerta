import { DbError } from "../supabase/read";

/**
 * Public demo only. A photo of 4 MB takes some 20 MB of memory until it is answered, and anybody may
 * send one: each of the two upload routes takes this many at a time. The app sends one after another.
 */
const MAX_UPLOADS = 4;
let uploads = 0;

/** Around the handler of an upload route. In a real shop it changes nothing. */
export function fewUploads(handler: (request: Request) => Promise<Response>): (request: Request) => Promise<Response> {
  return async (request) => {
    if (process.env.PUBLIC_DEMO !== "1") return handler(request);
    // Said in the words of a full queue (src/lib/errors.ts).
    if (uploads >= MAX_UPLOADS) throw new DbError("uploads", { code: "DEMO_BUSY", message: "DEMO_BUSY" });
    uploads++;
    try {
      return await handler(request);
    } finally {
      uploads--;
    }
  };
}
