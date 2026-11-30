import assert from "node:assert/strict";
import test from "node:test";

import { CanvasTexture, Texture } from "three";

import { TextureCache } from "./textureCache.js";

function fakeCache() {
  const imageUrls: string[] = [];
  const pdfCalls: Array<{ url: string; longEdge: number }> = [];
  const cache = new TextureCache(
    {
      async loadAsync(url) {
        imageUrls.push(url);
        return new Texture();
      },
    },
    {
      async rasterizePdf(url, longEdge) {
        pdfCalls.push({ url, longEdge });
        return { width: 4096, height: 2896 } as HTMLCanvasElement;
      },
      pdfLongEdge: 4096,
    },
  );
  return { cache, imageUrls, pdfCalls };
}

test("decodes a PDF page with the rasterizer, not the image loader", async () => {
  const { cache, imageUrls, pdfCalls } = fakeCache();
  const texture = await cache.acquire(
    "/graph/assets/plans/plan.pdf",
    "application/pdf",
  );
  assert.ok(texture instanceof CanvasTexture);
  assert.deepEqual(imageUrls, []);
  assert.deepEqual(pdfCalls, [
    { url: "/graph/assets/plans/plan.pdf", longEdge: 4096 },
  ]);
});

test("decodes a raster image with the image loader", async () => {
  const { cache, imageUrls, pdfCalls } = fakeCache();
  await cache.acquire("/graph/assets/plans/plan.png", "image/png");
  // A page without a media type is read as an image, as before.
  await cache.acquire("/graph/assets/plans/other.png");
  assert.deepEqual(imageUrls, [
    "/graph/assets/plans/plan.png",
    "/graph/assets/plans/other.png",
  ]);
  assert.deepEqual(pdfCalls, []);
});

test("rasterizes a PDF once for every region that shows it", async () => {
  const { cache, pdfCalls } = fakeCache();
  const [first, second] = await Promise.all([
    cache.acquire("/graph/assets/plans/plan.pdf", "application/pdf"),
    cache.acquire("/graph/assets/plans/plan.pdf", "application/pdf"),
  ]);
  await cache.acquire("/graph/assets/plans/plan.pdf", "Application/PDF");
  assert.equal(pdfCalls.length, 1);
  // Each region gets its own clone, because each one sets its own crop.
  assert.notEqual(first, second);
  assert.equal(first.source, second.source);
});
