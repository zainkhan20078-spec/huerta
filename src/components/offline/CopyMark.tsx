import { MARK_ATTRIBUTE, markText, type CopyMark as Mark } from "@/lib/offline-pages/mark";

/** Says to the device that this page is worth keeping, whose it is and since when; "off": that nothing is to be kept. */
export function CopyMark({ mark }: { mark: Mark }) {
  return <div hidden {...{ [MARK_ATTRIBUTE]: markText(mark) }} />;
}
