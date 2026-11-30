/** Whether a media type from the graph names a PDF. */
export function isPdfMediaType(mediaType: string | undefined): boolean {
  return mediaType?.split(";")[0]?.trim().toLowerCase() === "application/pdf";
}
