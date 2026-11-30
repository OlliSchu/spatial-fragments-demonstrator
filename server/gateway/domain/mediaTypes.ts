/**
 * The media types the gateway serves as bytes.
 *
 * This is an explicit table rather than a lookup in a mime database, because it
 * is also the whitelist for the write path: a blob whose media type is absent
 * here is refused rather than stored. A proof-of-concept that accepts arbitrary
 * uploads into the dataset folder is harder to reason about than one that names
 * the formats it carries.
 */
const MEDIA_TYPE_BY_EXTENSION = new Map<string, string>([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".svg", "image/svg+xml"],
  [".pdf", "application/pdf"],
  [".ifc", "application/x-step"],
  [".gltf", "model/gltf+json"],
  [".glb", "model/gltf-binary"],
]);

const EXTENSION_BY_MEDIA_TYPE = new Map<string, string>();
for (const [extension, mediaType] of MEDIA_TYPE_BY_EXTENSION) {
  // The first extension listed for a media type is the canonical one, so a
  // minted blob gets `.jpg` rather than `.jpeg`.
  if (!EXTENSION_BY_MEDIA_TYPE.has(mediaType)) {
    EXTENSION_BY_MEDIA_TYPE.set(mediaType, extension);
  }
}

export function mediaTypeForExtension(extension: string): string | undefined {
  return MEDIA_TYPE_BY_EXTENSION.get(extension.toLowerCase());
}

export function extensionForMediaType(mediaType: string): string | undefined {
  return EXTENSION_BY_MEDIA_TYPE.get(mediaType.toLowerCase());
}

export function isServableMediaType(mediaType: string): boolean {
  return EXTENSION_BY_MEDIA_TYPE.has(mediaType.toLowerCase());
}

export function servableMediaTypes(): string[] {
  return [...EXTENSION_BY_MEDIA_TYPE.keys()].sort();
}
