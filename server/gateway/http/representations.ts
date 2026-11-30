export type RepresentationKind = "html" | "dataset" | "graph";

export interface Representation {
  /** The identifier used by the `format` query parameter. */
  id: string;
  /** The media type that the gateway returns. */
  mediaType: string;
  /** The media types that the gateway accepts for this representation. */
  accepts: string[];
  /** The file extension that selects this representation. */
  extension: string;
  /** A short label for the HTML representation switcher. */
  label: string;
  kind: RepresentationKind;
  /** The serialization format name that Oxigraph expects. */
  oxigraphFormat?: string;
}

/**
 * The representations that the gateway offers for one resource. The order is
 * the server preference order. It decides the winner when a client sends
 * equal quality values.
 */
export const REPRESENTATIONS: readonly Representation[] = [
  {
    id: "html",
    mediaType: "text/html",
    accepts: ["text/html", "application/xhtml+xml"],
    extension: ".html",
    label: "HTML",
    kind: "html",
  },
  {
    id: "turtle",
    mediaType: "text/turtle",
    accepts: ["text/turtle", "application/x-turtle"],
    extension: ".ttl",
    label: "Turtle",
    kind: "graph",
    oxigraphFormat: "text/turtle",
  },
  {
    id: "trig",
    mediaType: "application/trig",
    accepts: ["application/trig", "application/x-trig"],
    extension: ".trig",
    label: "TriG",
    kind: "dataset",
    oxigraphFormat: "application/trig",
  },
  {
    id: "rdfxml",
    mediaType: "application/rdf+xml",
    accepts: ["application/rdf+xml"],
    extension: ".rdf",
    label: "RDF/XML",
    kind: "graph",
    oxigraphFormat: "application/rdf+xml",
  },
  {
    id: "jsonld",
    mediaType: "application/ld+json",
    accepts: ["application/ld+json"],
    extension: ".jsonld",
    label: "JSON-LD",
    kind: "dataset",
    oxigraphFormat: "application/ld+json",
  },
  {
    id: "ntriples",
    mediaType: "application/n-triples",
    accepts: ["application/n-triples"],
    extension: ".nt",
    label: "N-Triples",
    kind: "graph",
    oxigraphFormat: "application/n-triples",
  },
  {
    id: "nquads",
    mediaType: "application/n-quads",
    accepts: ["application/n-quads"],
    extension: ".nq",
    label: "N-Quads",
    kind: "dataset",
    oxigraphFormat: "application/n-quads",
  },
];

const BY_ID = new Map(
  REPRESENTATIONS.map((representation) => [representation.id, representation]),
);

const BY_EXTENSION = new Map(
  REPRESENTATIONS.map((representation) => [
    representation.extension,
    representation,
  ]),
);

export function representationById(id: string): Representation | undefined {
  return BY_ID.get(id.toLowerCase());
}

/**
 * Splits one extension suffix from a resource path. RDF identifiers can
 * contain dots, so only a known representation extension is removed.
 */
export function splitRepresentationExtension(resourcePath: string): {
  resourcePath: string;
  representation?: Representation;
} {
  const dot = resourcePath.lastIndexOf(".");
  if (dot <= 0) {
    return { resourcePath };
  }
  const representation = BY_EXTENSION.get(
    resourcePath.slice(dot).toLowerCase(),
  );
  if (!representation) {
    return { resourcePath };
  }
  return { resourcePath: resourcePath.slice(0, dot), representation };
}

interface AcceptEntry {
  mediaType: string;
  quality: number;
  order: number;
}

function parseAccept(header: string): AcceptEntry[] {
  const entries: AcceptEntry[] = [];
  let order = 0;
  for (const part of header.split(",")) {
    const [rawType, ...parameters] = part.split(";");
    const mediaType = rawType?.trim().toLowerCase();
    if (!mediaType) {
      continue;
    }
    let quality = 1;
    for (const parameter of parameters) {
      const [name, value] = parameter.split("=", 2);
      if (name?.trim().toLowerCase() !== "q") {
        continue;
      }
      const parsed = Number.parseFloat(value ?? "");
      quality = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1) : 1;
    }
    entries.push({ mediaType, quality, order: order++ });
  }
  return entries;
}

function matches(entry: AcceptEntry, representation: Representation): boolean {
  if (entry.mediaType === "*/*") {
    return true;
  }
  if (entry.mediaType.endsWith("/*")) {
    const type = entry.mediaType.slice(0, -1);
    return representation.accepts.some((accepted) => accepted.startsWith(type));
  }
  return representation.accepts.includes(entry.mediaType);
}

/** True when `left` is a strictly stronger preference than `right`. */
function outranks(left: AcceptEntry, right: AcceptEntry): boolean {
  return (
    left.quality > right.quality ||
    (left.quality === right.quality && left.order < right.order)
  );
}

function bestRepresentationMatch(
  entries: AcceptEntry[],
): { representation: Representation; entry: AcceptEntry } | undefined {
  let best: { representation: Representation; entry: AcceptEntry } | undefined;
  for (const representation of REPRESENTATIONS) {
    for (const entry of entries) {
      if (!matches(entry, representation)) {
        continue;
      }
      if (!best || outranks(entry, best.entry)) {
        best = { representation, entry };
      }
      break;
    }
  }
  return best;
}

function bestMediaTypeMatch(
  entries: AcceptEntry[],
  mediaType: string,
): AcceptEntry | undefined {
  const target = mediaType.toLowerCase();
  const type = `${target.split("/")[0]}/`;
  let best: AcceptEntry | undefined;
  for (const entry of entries) {
    const applies =
      entry.mediaType === "*/*" ||
      entry.mediaType === target ||
      (entry.mediaType.endsWith("/*") && entry.mediaType.slice(0, -1) === type);
    if (applies && (!best || outranks(entry, best))) {
      best = entry;
    }
  }
  return best;
}

/**
 * Selects one representation for the request. An explicit `format` parameter
 * or a filename extension wins over the `Accept` header. A request without a
 * usable preference receives HTML, because browsers are the main consumer of
 * the dereferenced identifier.
 *
 * Returns `undefined` when the client asks only for media types that this
 * gateway cannot produce. The caller answers that with status `406`.
 */
export function negotiateRepresentation(options: {
  accept?: string;
  format?: string;
  extension?: Representation;
}): Representation | undefined {
  if (options.format) {
    return representationById(options.format);
  }
  if (options.extension) {
    return options.extension;
  }

  const header = options.accept?.trim();
  if (!header) {
    return REPRESENTATIONS[0];
  }

  const entries = parseAccept(header).filter((entry) => entry.quality > 0);
  if (entries.length === 0) {
    return undefined;
  }

  return bestRepresentationMatch(entries)?.representation;
}

/**
 * Decides whether an identifier backed by a file answers with its bytes or with
 * its RDF description.
 *
 * The description only wins when the client asked for it more strongly than it
 * asked for the file. A wildcard that matches both expresses no preference, and
 * these identifiers name a `dcat:Distribution` whose primary representation is
 * its content, so the tie goes to the bytes. That is what makes one identifier
 * work in an `<img src>` and in a browser address bar at the same time: an image
 * request ranks `image/*` above `*\/*`, while a navigation ranks `text/html`
 * first and receives the description.
 */
export function prefersBlobBytes(
  accept: string | undefined,
  blobMediaType: string,
): boolean {
  const header = accept?.trim();
  if (!header) {
    return true;
  }

  const entries = parseAccept(header).filter((entry) => entry.quality > 0);
  if (entries.length === 0) {
    return false;
  }

  const blob = bestMediaTypeMatch(entries, blobMediaType);
  if (!blob) {
    return false;
  }
  const rdf = bestRepresentationMatch(entries);
  return !rdf || !outranks(rdf.entry, blob);
}
