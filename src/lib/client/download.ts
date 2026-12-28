/** Saves a text file built in the browser (a UTF-8 Blob, so a leading BOM is kept). */
export function downloadTextFile(fileName: string, text: string, type = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // The click has started the download; release the blob on the next tick.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
