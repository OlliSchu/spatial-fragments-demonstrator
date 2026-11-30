/**
 * Encodes a picture as a BCF snapshot: base64, without the `data:` prefix.
 */

/**
 * The largest picture sent as-is.
 *
 * BCF carries a snapshot as base64 inside the JSON body, which adds about a
 * third, so this sits well under the service's body limit rather than near it.
 */
const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024;

/** The longest edge a re-encoded snapshot keeps. */
const MAX_SNAPSHOT_EDGE = 2048;

/**
 * Re-encodes an oversized picture as a JPEG that fits the body limit.
 *
 * Always JPEG: the input that needs this is a picture, and PNG would
 * re-encode it losslessly to something no smaller than what was refused.
 *
 * `createImageBitmap` decodes off the main thread and, unlike an `Image`
 * element, needs no document to be attached to — the canvas here never enters
 * the page.
 */
export async function downscaleImage(
  buffer: ArrayBuffer,
  mediaType: string,
): Promise<{ snapshotType: "png" | "jpg"; base64: string } | undefined> {
  const bitmap = await createImageBitmap(
    new Blob([buffer], { type: mediaType }),
  );
  try {
    const scale = Math.min(
      1,
      MAX_SNAPSHOT_EDGE / Math.max(bitmap.width, bitmap.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The picture could not be re-encoded.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob) throw new Error("The picture could not be re-encoded.");
    return { snapshotType: "jpg", base64: base64Of(await blob.arrayBuffer()) };
  } finally {
    // The decoded bitmap holds its pixels outside the JS heap, so it is
    // released rather than left to the collector.
    bitmap.close();
  }
}

/**
 * Base64 for the raw bytes, without the `data:` prefix BCF does not want.
 *
 * Encoded in chunks because `String.fromCharCode` takes its arguments on the
 * call stack, and a picture is large enough to overflow it when applied in
 * one go.
 */
export function base64Of(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/**
 * The snapshot of a picture.
 *
 * A picture that is too large to send as it stands is re-encoded. That loses
 * the exact pixels of the original, so it is not done to every picture. A
 * snapshot is a thumbnail that the reader recognises the view by, and the
 * full picture is still in the graph.
 */
export async function snapshotOf(
  buffer: ArrayBuffer,
  snapshotType: "png" | "jpg",
  mediaType: string,
): Promise<{ snapshotType: "png" | "jpg"; base64: string } | undefined> {
  if (buffer.byteLength <= MAX_SNAPSHOT_BYTES) {
    return { snapshotType, base64: base64Of(buffer) };
  }
  return downscaleImage(buffer, mediaType);
}
