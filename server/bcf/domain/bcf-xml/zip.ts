import { zipSync } from "fflate";

import {
  buildBcfEntries,
  type BcfExportInput,
  type BcfZipEntry,
} from "./container.js";

/**
 * Packs entries into a zip archive.
 *
 * `fflate` is the only third-party dependency of this package. Nothing else in
 * the repository produces a zip, so this is the first such dependency; it stays
 * at one.
 *
 * Images are stored rather than deflated. A PNG or JPEG is already compressed,
 * and deflating it again costs time and gains nothing.
 */
export function toZip(entries: readonly BcfZipEntry[]): Uint8Array {
  const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  for (const entry of entries) {
    const isImage = /\.(png|jpg|jpeg)$/iu.test(entry.path);
    files[entry.path] = [entry.bytes, { level: isImage ? 0 : 6 }];
  }
  return zipSync(files);
}

/** Builds the entries of an export and packs them into a `.bcfzip`. */
export function toBcfZip(input: BcfExportInput): Uint8Array {
  return toZip(buildBcfEntries(input));
}
