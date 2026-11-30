/**
 * The placeholder for a file that the gateway does not serve, for example a
 * picture that the graph names but that is not in the repository.
 */

/** The text of a placeholder: a title and the name of the file. */
export interface PlaceholderText {
  title: string;
  detail: string;
}

/** The last part of a URL path, decoded, for example `nb_detail.JPG`. */
export function fileNameOf(url: string): string {
  const path = url.split(/[?#]/u)[0] ?? url;
  const name = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(name) || url;
  } catch {
    return name || url;
  }
}

/** The text that a placeholder shows for a missing file. */
export function missingFileText(url: string): PlaceholderText {
  return { title: "File not available", detail: fileNameOf(url) };
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** An SVG image with the placeholder text, as a data URL for an `<img>`. */
export function placeholderImageUrl(text: PlaceholderText): string {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">',
    '<rect width="640" height="400" fill="#ececea" stroke="#9a9b96" stroke-width="4" stroke-dasharray="16 10"/>',
    `<text x="320" y="190" font-family="sans-serif" font-size="32" text-anchor="middle" fill="#3a3b37">${escapeXml(text.title)}</text>`,
    `<text x="320" y="240" font-family="sans-serif" font-size="22" text-anchor="middle" fill="#5d5e59">${escapeXml(text.detail)}</text>`,
    "</svg>",
  ].join("");
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
