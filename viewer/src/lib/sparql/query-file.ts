/** The SPOT-Q endpoint that the query files name in their SERVICE clauses. */
export const DEFAULT_SPOT_Q_SERVICE_ENDPOINT =
  "http://localhost:4001/fs/spot-q";

/**
 * Reads the name and the description from the first comment paragraph of a
 * query file. The paragraph has the form "# <name>: <description>" and can
 * continue on more comment lines.
 */
export function parseQueryFile(text: string): {
  name: string;
  description: string;
} {
  const paragraph: string[] = [];
  for (const line of text.split("\n")) {
    const comment = line.match(/^#\s?(.*)$/);
    if (!comment || comment[1]!.trim() === "") break;
    paragraph.push(comment[1]!.trim());
  }
  const heading = paragraph.join(" ");
  const separator = heading.indexOf(": ");
  if (separator < 0) {
    return { name: heading || "Untitled query", description: "" };
  }
  return {
    name: heading.slice(0, separator),
    description: heading.slice(separator + 2),
  };
}

/** Points the SERVICE clauses of a query file at the configured satellite. */
export function withServiceEndpoint(text: string, endpoint: string): string {
  return text.replaceAll(DEFAULT_SPOT_Q_SERVICE_ENDPOINT, endpoint);
}
