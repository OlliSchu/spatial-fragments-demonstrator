import { createHash } from "node:crypto";

import { serializePrefixHeader } from "../domain/mutationDocument.js";

import type { LoadedDataset } from "../domain/dataset.js";

/**
 * The commits of the running session.
 *
 * The gateway does not persist a commit. It keeps the commit in the store and
 * records it here, in memory, so a client can read what each write changed:
 * the asserted triples, the retracted triples, the activity, and the actor. A
 * restart or a project switch starts a new session with the authored state of
 * the dataset.
 */

export interface SessionCommit {
  /** The position of the commit in the session, from 0. */
  sequence: number;
  committedAt: string;
  resourceIri: string;
  activityIri?: string;
  actorIri: string;
  label?: string;
  /** The asserted triples, as TriG with their prefixes. */
  delta: string;
  /** The retracted triples, as TriG with their prefixes. Empty for none. */
  retraction: string;
  addedQuadCount: number;
  removedQuadCount: number;
}

export class SessionLog {
  private readonly entries: SessionCommit[] = [];

  /** The commits of the session, after `afterSequence` when it is given. */
  commits(afterSequence = -1): SessionCommit[] {
    return this.entries.filter((entry) => entry.sequence > afterSequence);
  }

  record(commit: Omit<SessionCommit, "sequence">): SessionCommit {
    const entry = { sequence: this.entries.length, ...commit };
    this.entries.push(entry);
    return entry;
  }
}

/** A block with its prefix declarations above it, so it parses on its own. */
export function withPrefixes(
  body: string,
  prefixes: ReadonlyArray<readonly [string, string]>,
): string {
  if (!body) return "";
  return prefixes.length === 0
    ? body
    : `${serializePrefixHeader(prefixes)}\n${body}`;
}

/**
 * Advances the dataset digest by one commit.
 *
 * Downstream readers decide whether to reload by comparing this value: the
 * BCF service polls `/health`. A commit that did not move the digest would be
 * invisible to them.
 */
export function advanceDigest(
  dataset: LoadedDataset,
  delta: string,
  retraction: string,
): void {
  dataset.datasetDigest = createHash("sha256")
    .update(dataset.datasetDigest)
    .update("\0")
    .update(delta)
    .update("\0")
    .update(retraction)
    .digest("hex");
}

/**
 * Serialized writes.
 *
 * A mutation validates a candidate built from the current store, so two
 * concurrent writes that each validate against the same old state would both
 * commit. The gateway holds this lock across the whole mutation.
 */
export function createWriteLock(): <T>(work: () => Promise<T>) => Promise<T> {
  let chain: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work, work);
    // Keep the chain alive but never let a rejection poison the next writer.
    chain = next.catch(() => undefined);
    return next;
  };
}
