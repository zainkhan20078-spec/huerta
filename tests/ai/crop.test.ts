import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { computeCropRect, cropProductImage, normalizeImageForAnalysis, type Box2d, type CropRect } from "@/lib/storage/crop";

function expectInside(rect: CropRect, w: number, h: number) {
  expect(Number.isInteger(rect.left) && Number.isInteger(rect.top) && Number.isInteger(rect.width) && Number.isInteger(rect.height)).toBe(true);
  expect(rect.left).toBeGreaterThanOrEqual(0);
  expect(rect.top).toBeGreaterThanOrEqual(0);
  expect(rect.width).toBeGreaterThanOrEqual(1);
  expect(rect.height).toBeGreaterThanOrEqual(1);
  expect(rect.left + rect.width).toBeLessThanOrEqual(w);
  expect(rect.top + rect.height).toBeLessThanOrEqual(h);
}

function expectFourThree(rect: CropRect) {
  // Each side is rounded independently: |3w − 4h| <= 3.5.
  expect(Math.abs(3 * rect.width - 4 * rect.height)).toBeLessThanOrEqual(3.5);
}

describe("computeCropRect", () => {
  it("uses the largest centred 4:3 window without a box", () => {
    expect(computeCropRect(4000, 3000, null)).toEqual({ left: 0, top: 0, width: 4000, height: 3000 });
    expect(computeCropRect(3000, 4000, null)).toEqual({ left: 0, top: 875, width: 3000, height: 2250 });
    expect(computeCropRect(1600, 600, null)).toEqual({ left: 400, top: 0, width: 800, height: 600 });
  });

  it("expands the produce box by 8 % per side and keeps it centred", () => {
    // box 800×600 px at the centre of 1600×1200 -> 928×696 (already 4:3)
    expect(computeCropRect(1600, 1200, [250, 250, 750, 750])).toEqual({ left: 336, top: 252, width: 928, height: 696 });
  });

  it("grows narrow boxes to 4:3 and shrinks them to fit inside the image", () => {
    expect(computeCropRect(1000, 1000, [100, 450, 900, 550])).toEqual({ left: 0, top: 125, width: 1000, height: 750 });
  });

  it("enforces a minimum crop size and shifts it inside the image at the edges", () => {
    expect(computeCropRect(1000, 1000, [0, 0, 100, 100])).toEqual({ left: 0, top: 0, width: 250, height: 188 });
    const corner = computeCropRect(1000, 1000, [950, 950, 1000, 1000]);
    expectInside(corner, 1000, 1000);
    expect(corner.left + corner.width).toBe(1000);
    expect(corner.top + corner.height).toBe(1000);
  });

  it("falls back to the centred crop for invalid boxes", () => {
    const centred = computeCropRect(1200, 900, null);
    const invalid: Box2d[] = [
      [500, 100, 400, 200], // ymin > ymax
      [100, 300, 200, 300], // zero width
      [0, 0, 1200, 500], // outside 0..1000
      [Number.NaN, 0, 10, 10],
    ];
    for (const box of invalid) expect(computeCropRect(1200, 900, box)).toEqual(centred);
  });

  it("rejects degenerate image sizes", () => {
    expect(() => computeCropRect(0, 100, null)).toThrow(RangeError);
  });

  it("always returns an in-bounds ~4:3 rectangle (deterministic fuzz)", () => {
    let seed = 42;
    const rand = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let i = 0; i < 500; i++) {
      const w = 50 + Math.floor(rand() * 4000);
      const h = 50 + Math.floor(rand() * 4000);
      const y0 = Math.floor(rand() * 999);
      const x0 = Math.floor(rand() * 999);
      const box: Box2d = [y0, x0, y0 + 1 + Math.floor(rand() * (1000 - y0 - 1)), x0 + 1 + Math.floor(rand() * (1000 - x0 - 1))];
      const rect = computeCropRect(w, h, box);
      expectInside(rect, w, h);
      expectFourThree(rect);
    }
  });
});

async function solidJpeg(width: number, height: number, orientation?: number): Promise<Buffer> {
  const img = sharp({ create: { width, height, channels: 3, background: { r: 220, g: 40, b: 40 } } }).jpeg();
  return orientation ? img.withMetadata({ orientation }).toBuffer() : img.toBuffer();
}

describe("image processing (sharp)", () => {
  it("crops to an 800×600 WebP product image", async () => {
    const out = await cropProductImage(await solidJpeg(1200, 900), [100, 100, 600, 700]);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("webp");
    expect([meta.width, meta.height]).toEqual([800, 600]);
  });

  it("applies EXIF orientation before cropping and normalising", async () => {
    const rotated = await solidJpeg(400, 300, 6); // stored landscape, displayed portrait
    const normalized = await normalizeImageForAnalysis(rotated);
    expect([normalized.width, normalized.height]).toEqual([300, 400]);
    const crop = await cropProductImage(rotated, null);
    expect((await sharp(crop).metadata()).width).toBe(800);
  });

  it("downscales large photos to a 1600 px longest side", async () => {
    const normalized = await normalizeImageForAnalysis(await solidJpeg(3200, 2400));
    expect([normalized.width, normalized.height]).toEqual([1600, 1200]);
    expect(normalized.mime).toBe("image/jpeg");
  });

  it("throws for bytes that are not a decodable image", async () => {
    await expect(normalizeImageForAnalysis(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]))).rejects.toThrow();
  });
});
