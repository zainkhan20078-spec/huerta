import "server-only";
import type Sharp from "sharp";

/**
 * Image processing for unloading photos (sharp, Node runtime only):
 *  - normalizeImageForAnalysis(): EXIF-orient + downscale before Gemini, so the
 *    returned produce box refers to exactly the pixels we later crop.
 *  - cropProductImage(): 4:3 POS button image (800×600 WebP) around the produce box.
 * computeCropRect() is the pure geometry, unit tested without images.
 */

/** Loaded with the first photo: a server that never opens one (the public demo) works without it. */
export const imageLibrary = async (): Promise<typeof Sharp> => (await import("sharp")).default;

/** [ymin, xmin, ymax, xmax] normalised to 0..1000 (Gemini box_2d convention). */
export type Box2d = readonly [number, number, number, number];

export interface CropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const PRODUCT_IMAGE_WIDTH = 800;
export const PRODUCT_IMAGE_HEIGHT = 600;
export const PRODUCT_IMAGE_QUALITY = 82;
/** Each side of the produce box is pushed outwards by this fraction of the box size. */
export const BOX_EXPAND_RATIO = 0.08;
/** A crop is never narrower than this fraction of the largest 4:3 window (avoids blurry upscales). */
export const MIN_CROP_FRACTION = 0.25;
export const ANALYSIS_MAX_SIDE = 1600;
export const MIN_ANALYSIS_SIDE = 240;
const ASPECT = 4 / 3;
const BOX_SCALE = 1000;

/** A box inside 0..1000 with a positive area (anything else crops the centred window). */
export function isUsableBox(box: Box2d | null): box is Box2d {
  if (!box || box.length !== 4) return false;
  const [ymin, xmin, ymax, xmax] = box;
  return box.every((v) => Number.isFinite(v) && v >= 0 && v <= BOX_SCALE) && ymin < ymax && xmin < xmax;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function finalize(imageWidth: number, imageHeight: number, cx: number, cy: number, w: number, h: number): CropRect {
  const width = clamp(Math.round(w), 1, imageWidth);
  const height = clamp(Math.round(h), 1, imageHeight);
  const left = clamp(Math.round(cx - width / 2), 0, imageWidth - width);
  const top = clamp(Math.round(cy - height / 2), 0, imageHeight - height);
  return { left, top, width, height };
}

/**
 * Crop rectangle (integer pixels, always inside the image) for a 4:3 product image:
 * produce box expanded by 8 % per side, grown to 4:3 around its centre, kept at least
 * MIN_CROP_FRACTION of the largest 4:3 window, shrunk to fit and shifted inside the image.
 * Without a usable box: the largest centred 4:3 window.
 */
export function computeCropRect(imageWidth: number, imageHeight: number, box: Box2d | null): CropRect {
  if (!(imageWidth >= 1 && imageHeight >= 1)) throw new RangeError("image dimensions must be >= 1");
  const W = Math.floor(imageWidth);
  const H = Math.floor(imageHeight);
  const maxW = Math.min(W, H * ASPECT);

  if (!isUsableBox(box)) return finalize(W, H, W / 2, H / 2, maxW, maxW / ASPECT);

  const [ymin, xmin, ymax, xmax] = box;
  const x0 = (xmin / BOX_SCALE) * W;
  const x1 = (xmax / BOX_SCALE) * W;
  const y0 = (ymin / BOX_SCALE) * H;
  const y1 = (ymax / BOX_SCALE) * H;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  let w = (x1 - x0) * (1 + 2 * BOX_EXPAND_RATIO);
  let h = (y1 - y0) * (1 + 2 * BOX_EXPAND_RATIO);

  if (w / h < ASPECT) w = h * ASPECT;
  else h = w / ASPECT;

  const minW = maxW * MIN_CROP_FRACTION;
  if (w < minW) {
    w = minW;
    h = w / ASPECT;
  }
  if (w > maxW) {
    w = maxW;
    h = w / ASPECT;
  }
  return finalize(W, H, cx, cy, w, h);
}

export interface NormalizedImage {
  data: Buffer;
  width: number;
  height: number;
  mime: "image/jpeg";
}

/** EXIF-oriented JPEG, longest side <= 1600 px. Throws when the image cannot be decoded. */
export async function normalizeImageForAnalysis(input: Buffer): Promise<NormalizedImage> {
  const sharp = await imageLibrary();
  const { data, info } = await sharp(input, { failOn: "error" })
    .rotate()
    .resize({ width: ANALYSIS_MAX_SIDE, height: ANALYSIS_MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, mime: "image/jpeg" };
}

/** 800×600 WebP (q82) product image cropped around the produce box (EXIF orientation applied first). */
export async function cropProductImage(input: Buffer, box: Box2d | null): Promise<Buffer> {
  const sharp = await imageLibrary();
  // Orient in a separate pass: extract() coordinates must refer to the upright image.
  const oriented = await sharp(input, { failOn: "error" }).rotate().toBuffer({ resolveWithObject: true });
  const rect = computeCropRect(oriented.info.width, oriented.info.height, box);
  return sharp(oriented.data)
    .extract(rect)
    .resize(PRODUCT_IMAGE_WIDTH, PRODUCT_IMAGE_HEIGHT, { fit: "cover" })
    .webp({ quality: PRODUCT_IMAGE_QUALITY })
    .toBuffer();
}
