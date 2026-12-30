/**
 * How a day's image is stored (scripts/lib/demo-images.mjs writes, ./images.ts reads): Node's zstd with
 * the catalogue's data folder as its dictionary, so that a day holds little more than its trade: some
 * 1.2 MB instead of 3.8. No other tool.
 */
import zlib from "node:zlib";

const { constants } = zlib;

/**
 * @param {Uint8Array} folder a PGlite data folder (tar)
 * @param {Uint8Array} catalogue the folder every day is made from
 */
export const packImage = (folder, catalogue) =>
  zlib.zstdCompressSync(folder, { dictionary: catalogue, params: { [constants.ZSTD_c_compressionLevel]: 12, [constants.ZSTD_c_windowLog]: 26 } });

/**
 * Throws when this is not what packImage made from the same catalogue.
 * @param {Uint8Array} packed
 * @param {Uint8Array} catalogue
 */
export const unpackImage = (packed, catalogue) => zlib.zstdDecompressSync(packed, { dictionary: catalogue, params: { [constants.ZSTD_d_windowLogMax]: 27 } });
