/** Reads the parts of a BCF API request. */
import type { Request } from "express";

import { BcfError } from "../domain/bcfError.js";

const SUPPORTED_BCF_VERSION = "3.0";

/** Refuses a request for another BCF API version with a 404. */
export function assertVersion(request: Request): void {
  if (request.params.version === SUPPORTED_BCF_VERSION) return;
  throw new BcfError(
    `BCF API version ${JSON.stringify(request.params.version)} is not available.`,
    404,
  );
}

/** One path parameter of the request. */
export function param(request: Request, name: string): string {
  return request.params[name] as string;
}

/** A non-negative integer query parameter, or undefined. */
function countParameter(request: Request, name: string): number | undefined {
  const raw = request.query[name];
  if (typeof raw !== "string" || !/^\d+$/u.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

/**
 * Applies the contract's `$top` and `$skip` paging to an ordered collection.
 *
 * Both are declared as strings in the contract, so a value that is not a
 * non-negative integer is ignored rather than rejected: the parameter is
 * optional, and a 400 for a malformed optional filter would fail a request the
 * contract does not require the service to refuse.
 */
export function page<T>(items: readonly T[], request: Request): readonly T[] {
  const skip = countParameter(request, "$skip") ?? 0;
  const top = countParameter(request, "$top");
  return items.slice(skip, top === undefined ? undefined : skip + top);
}
