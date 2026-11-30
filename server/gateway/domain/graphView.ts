import type { Quad, Store, Term } from "oxigraph";

import { ASSETS_PATH, BLOBS_PATH } from "./paths.js";
import { readChangeHistory } from "./changeHistory.js";
import { compactIri } from "./compactIri.js";
import { resourceLabel } from "./resourceLabel.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const RDF_REIFIES = "http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies";
const PROV = "http://www.w3.org/ns/prov#";

/** How many literal values the graph view lists for one node. */
const MAX_PROPERTIES = 12;

/**
 * The part a node plays in the change history. The view hides these nodes
 * until the reader asks for provenance, because they describe statements
 * rather than the things the statements are about.
 */
export type GraphViewRole = "reifier" | "activity";

/** One recorded version of a statement about a node. */
export interface GraphViewChange {
  /** The reifying entity. */
  reifier: string;
  /** The compact predicate of the reified statement. */
  predicate: string;
  /** The object as text: a compact IRI or a literal value. */
  value: string;
  /** The object as a node of the view, when it is one. */
  node?: string;
  /** False when an activity invalidated the version. */
  current: boolean;
  time?: string;
  agent?: string;
  activity?: string;
}

export interface GraphViewNode {
  /** The IRI, or `_:` and the label of a blank node. */
  id: string;
  label: string;
  /** The compact form of the IRI, or the full IRI when it does not compact. */
  compact: string;
  /** The compact types of the node. */
  types: string[];
  /** The prefix that groups the node in the legend. */
  group: string;
  /** True when the gateway can dereference the node. */
  local: boolean;
  /** The first literal values of the node, as compact predicate and value. */
  properties: [string, string][];
  role?: GraphViewRole;
  /** The versions of the statements that have this node as subject. */
  history?: GraphViewChange[];
  /**
   * What a reifier describes: the link of the reified statement, or only its
   * subject when the statement has no link (a type or a literal value).
   */
  reifies?: { subject: string; link?: string };
}

export interface GraphViewLink {
  id: string;
  source: string;
  target: string;
  /** The compact predicate. */
  predicate: string;
  /**
   * True when the dataset does not assert the statement. Only a reifier
   * records it, so it is a former version: the view draws it as a ghost.
   */
  ghost?: boolean;
}

export interface GraphViewGroup {
  name: string;
  /** The nodes of the group that are not part of the change history. */
  count: number;
  /** The reifiers and activities of the group. */
  provenanceCount: number;
  /** Says why a node is in a group that is not a vocabulary. */
  description?: string;
}

export interface GraphView {
  nodes: GraphViewNode[];
  links: GraphViewLink[];
  /** The legend groups, largest first. The client colors them in this order. */
  groups: GraphViewGroup[];
}

/**
 * The groups of nodes that have no type in the dataset. They are not
 * vocabularies, so they always come last and get no accent color.
 */
export const FILE_GROUP = "file";
export const UNTYPED_GROUP = "untyped";
export const EXTERNAL_GROUP = "external";

const CATCH_ALL_GROUPS: Record<string, string> = {
  [FILE_GROUP]:
    "Files that the gateway serves. The dataset states them only as a dcat:downloadURL or dcat:accessURL, without a type.",
  [EXTERNAL_GROUP]:
    "Identifiers outside this dataset, for example units or vocabulary terms. Their types are stated in their own vocabularies.",
  [UNTYPED_GROUP]:
    "Identifiers of this dataset that have no rdf:type statement.",
};

function nodeId(term: Term): string | undefined {
  if (term.termType === "NamedNode") {
    return term.value;
  }
  if (term.termType === "BlankNode") {
    return `_:${term.value}`;
  }
  return undefined;
}

function compactText(iri: string, prefixes: Map<string, string>): string {
  return compactIri(iri, prefixes).text.replace(/^<(.*)>$/u, "$1");
}

/** The prefix of a compact IRI, or the whole text when it does not compact. */
function prefixOf(compact: string): string {
  const colon = compact.indexOf(":");
  return colon > 0 && !compact.includes("//") ? compact.slice(0, colon) : "";
}

function linkKey(source: string, predicate: string, target: string): string {
  return `${source}\n${predicate}\n${target}`;
}

/** The statements of the dataset, read once and indexed for the view. */
interface QuadIndex {
  quadsBySubject: Map<string, Quad[]>;
  typesBySubject: Map<string, Set<string>>;
  /** The links by key. The order of insertion gives the link identifiers. */
  links: Map<string, Omit<GraphViewLink, "id">>;
  ids: Set<string>;
  /** The reifying statements, by the subject of the reified triple. */
  reifyingBySubject: Map<string, Quad[]>;
  roles: Map<string, GraphViewRole>;
}

/** What the change history adds to the nodes. */
interface HistoryIndex {
  historyBySubject: Map<string, GraphViewChange[]>;
  reifiesByReifier: Map<string, GraphViewNode["reifies"]>;
}

function addToList<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function addLink(
  index: QuadIndex,
  source: string,
  target: string,
  predicate: string,
): void {
  index.ids.add(source);
  index.ids.add(target);
  // The same statement can be asserted in several graphs. The view shows the
  // connection once.
  index.links.set(linkKey(source, predicate, target), {
    source,
    target,
    predicate,
  });
}

/** Records a reifier and the subject of the triple that it reifies. */
function addReifier(index: QuadIndex, subject: string, quad: Quad): void {
  const inner = quad.object as unknown as Quad;
  const innerSubject = nodeId(inner.subject);
  if (!innerSubject) return;
  index.roles.set(subject, "reifier");
  index.ids.add(innerSubject);
  addToList(index.reifyingBySubject, innerSubject, quad);
}

/** Sorts one statement into the types, the reifiers, or the links. */
function indexQuad(
  index: QuadIndex,
  quad: Quad,
  prefixes: Map<string, string>,
): void {
  const subject = nodeId(quad.subject);
  if (!subject) return;
  index.ids.add(subject);
  addToList(index.quadsBySubject, subject, quad);
  const predicate = quad.predicate.value;
  if (predicate === RDF_TYPE && quad.object.termType === "NamedNode") {
    const types = index.typesBySubject.get(subject) ?? new Set<string>();
    types.add(quad.object.value);
    index.typesBySubject.set(subject, types);
    return;
  }
  if (quad.object.termType === "Quad") {
    // Any other statement about a triple term has no node to link to.
    if (predicate === RDF_REIFIES) addReifier(index, subject, quad);
    return;
  }
  const object = nodeId(quad.object);
  if (object) addLink(index, subject, object, compactText(predicate, prefixes));
}

function indexQuads(store: Store, prefixes: Map<string, string>): QuadIndex {
  const index: QuadIndex = {
    quadsBySubject: new Map(),
    typesBySubject: new Map(),
    links: new Map(),
    ids: new Set(),
    reifyingBySubject: new Map(),
    roles: new Map(),
  };
  for (const quad of store.match(null, null, null, null)) {
    indexQuad(index, quad, prefixes);
  }
  return index;
}

/**
 * Marks the activities that generated or invalidated a version: they belong
 * to the history as well. Their agents do not: a person also authors topics.
 */
function markActivities(index: QuadIndex): void {
  for (const [id, role] of index.roles) {
    if (role !== "reifier") continue;
    for (const quad of index.quadsBySubject.get(id) ?? []) {
      const predicate = quad.predicate.value;
      const object = nodeId(quad.object);
      if (
        object &&
        (predicate === `${PROV}wasGeneratedBy` ||
          predicate === `${PROV}wasInvalidatedBy`) &&
        !index.roles.has(object)
      ) {
        index.roles.set(object, "activity");
      }
    }
  }
}

/**
 * The key of the link that a version describes. A statement that only a
 * reifier records is a former version, and becomes a ghost link.
 */
function versionLink(
  index: QuadIndex,
  subject: string,
  predicate: string,
  objectNode: string,
): string {
  const key = linkKey(subject, predicate, objectNode);
  if (!index.links.has(key)) {
    index.ids.add(objectNode);
    index.links.set(key, {
      source: subject,
      target: objectNode,
      predicate,
      ghost: true,
    });
  }
  return key;
}

/** One version of a statement, as the node of its subject lists it. */
function changeOf(
  entry: ReturnType<typeof readChangeHistory>[number],
  reifier: string,
  predicate: string,
  objectNode: string | undefined,
  prefixes: Map<string, string>,
): GraphViewChange {
  const { object } = entry.reified;
  const agent = entry.agent && nodeId(entry.agent);
  const activity = entry.activity && nodeId(entry.activity);
  return {
    reifier,
    predicate,
    value:
      object.termType === "Literal"
        ? object.value
        : compactText(object.value, prefixes),
    ...(objectNode ? { node: objectNode } : {}),
    current: !entry.invalidated,
    ...(entry.time ? { time: entry.time } : {}),
    ...(agent ? { agent } : {}),
    ...(activity ? { activity } : {}),
  };
}

/** The versions of the statements about one subject. */
function historyOf(
  index: QuadIndex,
  subject: string,
  reifying: Quad[],
  history: HistoryIndex,
  prefixes: Map<string, string>,
): GraphViewChange[] {
  // A blank reifier is keyed with its `_:` prefix, so both spellings are
  // tried.
  const statementsOf = (value: string): Quad[] =>
    index.quadsBySubject.get(value) ??
    index.quadsBySubject.get(`_:${value}`) ??
    [];
  const changes: GraphViewChange[] = [];
  for (const entry of readChangeHistory(reifying, statementsOf)) {
    const reifier = nodeId(entry.reifier);
    if (!reifier) continue;
    const { predicate, object } = entry.reified;
    const compactPredicate = compactText(predicate.value, prefixes);
    const objectNode =
      predicate.value === RDF_TYPE ? undefined : nodeId(object);
    const link = objectNode
      ? versionLink(index, subject, compactPredicate, objectNode)
      : undefined;
    history.reifiesByReifier.set(
      reifier,
      link ? { subject, link } : { subject },
    );
    changes.push(
      changeOf(entry, reifier, compactPredicate, objectNode, prefixes),
    );
  }
  return changes;
}

function readHistories(
  index: QuadIndex,
  prefixes: Map<string, string>,
): HistoryIndex {
  const history: HistoryIndex = {
    historyBySubject: new Map(),
    reifiesByReifier: new Map(),
  };
  for (const [subject, reifying] of index.reifyingBySubject) {
    history.historyBySubject.set(
      subject,
      historyOf(index, subject, reifying, history, prefixes),
    );
  }
  return history;
}

/**
 * Gives each link a short identifier, because every reifier repeats one,
 * and points the reifiers at these identifiers.
 */
function shortLinkIds(
  index: QuadIndex,
  history: HistoryIndex,
): Map<string, string> {
  const linkIds = new Map(
    [...index.links.keys()].map((key, position) => [key, `l${position}`]),
  );
  for (const reifies of history.reifiesByReifier.values()) {
    if (reifies?.link) reifies.link = linkIds.get(reifies.link);
  }
  return linkIds;
}

/** How many typed nodes each vocabulary prefix has. */
function prefixCountsOf(
  index: QuadIndex,
  prefixes: Map<string, string>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const types of index.typesBySubject.values()) {
    for (const prefix of new Set(
      [...types].map((type) => prefixOf(compactText(type, prefixes))),
    )) {
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
  }
  return counts;
}

/** The group of a node that has no type of a known vocabulary. */
function catchAllGroup(
  id: string,
  blank: boolean,
  local: boolean,
  publicBaseIri: string,
): string {
  const path = local ? `/${id.slice(publicBaseIri.length)}` : "";
  if (path.startsWith(`${ASSETS_PATH}/`) || path.startsWith(`${BLOBS_PATH}/`)) {
    return FILE_GROUP;
  }
  return local || blank ? UNTYPED_GROUP : EXTERNAL_GROUP;
}

/**
 * The group of a node. A node with types from several vocabularies joins the
 * group that is largest overall, which keeps the legend short.
 */
function groupOf(
  types: string[],
  fallback: string,
  prefixCounts: Map<string, number>,
): string {
  let group = fallback;
  let best = -1;
  for (const type of types) {
    const prefix = prefixOf(type);
    const count = prefixCounts.get(prefix) ?? 0;
    if (prefix && count > best) {
      best = count;
      group = prefix;
    }
  }
  return group;
}

/** The first literal values of a node, as compact predicate and value. */
function propertiesOf(
  quads: Quad[],
  prefixes: Map<string, string>,
): [string, string][] {
  return quads
    .filter(
      (quad) =>
        quad.object.termType === "Literal" && quad.predicate.value !== RDF_TYPE,
    )
    .slice(0, MAX_PROPERTIES)
    .map((quad) => [
      compactText(quad.predicate.value, prefixes),
      quad.object.value,
    ]);
}

/** The label of a node without a label statement. */
function fallbackLabel(id: string, compact: string, blank: boolean): string {
  if (blank) return "blank node";
  const prefix = prefixOf(compact);
  if (prefix) return compact.slice(prefix.length + 1);
  return (
    id
      .replace(/[/#]+$/u, "")
      .split(/[/#]/u)
      .pop() || id
  );
}

function buildNode(
  id: string,
  index: QuadIndex,
  history: HistoryIndex,
  prefixCounts: Map<string, number>,
  prefixes: Map<string, string>,
  publicBaseIri: string,
): GraphViewNode {
  const blank = id.startsWith("_:");
  const local = !blank && id.startsWith(publicBaseIri);
  const quads = index.quadsBySubject.get(id) ?? [];
  const types = [...(index.typesBySubject.get(id) ?? [])]
    .map((type) => compactText(type, prefixes))
    .sort();
  const compact = blank ? id : compactText(id, prefixes);
  const role = index.roles.get(id);
  const changes = history.historyBySubject.get(id);
  const reifies = history.reifiesByReifier.get(id);
  return {
    id,
    label: resourceLabel(quads) ?? fallbackLabel(id, compact, blank),
    compact,
    types,
    group: groupOf(
      types,
      catchAllGroup(id, blank, local, publicBaseIri),
      prefixCounts,
    ),
    local,
    properties: propertiesOf(quads, prefixes),
    ...(role ? { role } : {}),
    ...(changes?.length ? { history: changes } : {}),
    ...(reifies ? { reifies } : {}),
  };
}

/**
 * The legend groups. They are ranked by the nodes that show without
 * provenance, so the accents go to the vocabularies of the domain rather
 * than to PROV. The catch-all groups always come last.
 */
function rankGroups(nodes: GraphViewNode[]): GraphViewGroup[] {
  const groupCounts = new Map<string, { count: number; provenance: number }>();
  for (const node of nodes) {
    const counts = groupCounts.get(node.group) ?? { count: 0, provenance: 0 };
    if (node.role) counts.provenance += 1;
    else counts.count += 1;
    groupCounts.set(node.group, counts);
  }
  const rank = (name: string): number => (name in CATCH_ALL_GROUPS ? 1 : 0);
  return [...groupCounts]
    .map(([name, counts]): GraphViewGroup => {
      const description = CATCH_ALL_GROUPS[name];
      return {
        name,
        count: counts.count,
        provenanceCount: counts.provenance,
        ...(description ? { description } : {}),
      };
    })
    .sort(
      (left, right) =>
        rank(left.name) - rank(right.name) ||
        right.count - left.count ||
        right.provenanceCount - left.provenanceCount ||
        left.name.localeCompare(right.name),
    );
}

/**
 * Builds the node-link view of the whole dataset.
 *
 * A node is an IRI or a blank node. A link is a statement whose object is a
 * node. Types and literals are not links: types group and color the nodes,
 * and literals are listed on the node.
 *
 * A reifier describes a statement, not the subject or the object of the
 * statement. So it gets no links to them. It names the link it describes
 * instead, and the view tethers it to the middle of that link. A statement
 * that only a reifier records is a former version, and becomes a ghost link.
 * The subject of each reified statement carries the history of the statement.
 */
export function buildGraphView(
  store: Store,
  prefixes: Map<string, string>,
  publicBaseIri: string,
): GraphView {
  const index = indexQuads(store, prefixes);
  markActivities(index);
  const history = readHistories(index, prefixes);
  const linkIds = shortLinkIds(index, history);
  const prefixCounts = prefixCountsOf(index, prefixes);
  const nodes = [...index.ids]
    .sort()
    .map((id) =>
      buildNode(id, index, history, prefixCounts, prefixes, publicBaseIri),
    );
  return {
    nodes,
    links: [...index.links].map(([key, link]) => ({
      id: linkIds.get(key)!,
      ...link,
    })),
    groups: rankGroups(nodes),
  };
}
