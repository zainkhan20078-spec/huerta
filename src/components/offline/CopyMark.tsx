import { WORKER_ALLOWED } from "@/lib/offline-pages/worker";
import { MARK_ATTRIBUTE, markText, type CopyMark as Mark } from "@/lib/offline-pages/mark";

/** Says to the device that this page is worth keeping, whose it is and since when; "off": that nothing is to be kept. */
export function CopyMark({ mark }: { mark: Mark }) {
  // With the brake on, also a till that has been open since the release before stops keeping copies when it next asks.
  return <div hidden {...{ [MARK_ATTRIBUTE]: markText(WORKER_ALLOWED ? mark : "off") }} />;
}
