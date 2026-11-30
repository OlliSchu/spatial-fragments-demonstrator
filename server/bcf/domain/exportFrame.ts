/** The spatial frame of a BCF XML export, from the `?frame=` parameter. */
import type { SpatialFrame } from "#shared/bcf-projection/index.js";
import {
  invertAffineMatrix,
  type Matrix4,
} from "@spot-demonstrator/spatial-core";

import { BcfError } from "./bcfError.js";
import type { BcfProjection } from "./projection.js";

const ABSOLUTE_IRI_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/u;

/** The frame IRI of the parameter, or undefined for the reference space. */
function frameIri(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    throw new BcfError(
      "The frame parameter must be a single string value.",
      400,
    );
  }
  if (raw === "self") return undefined;
  if (!ABSOLUTE_IRI_PATTERN.test(raw)) {
    throw new BcfError(
      `The frame parameter ${JSON.stringify(raw)} is not an absolute IRI.`,
      400,
    );
  }
  return raw;
}

/** The frame of the project with this IRI. */
function projectFrame(
  projection: BcfProjection,
  projectId: string,
  iri: string,
): SpatialFrame {
  const entry = projection.spatialFramesByProject.get(projectId)?.get(iri);
  if (!entry) {
    throw new BcfError(
      `Frame ${JSON.stringify(iri)} is not a space in project ${JSON.stringify(projectId)}.`,
      404,
    );
  }
  if (entry instanceof Error) {
    throw new BcfError(
      `Frame ${JSON.stringify(iri)} cannot be used: ${entry.message}`,
      409,
    );
  }
  return entry;
}

/**
 * The inverse placement of the requested frame, or undefined when the export
 * needs no reframing (no parameter, or `self`).
 *
 * A malformed value is rejected rather than ignored. Silently falling back to
 * the reference space would still return numerically plausible coordinates in
 * a frame the caller did not ask for and cannot identify from the response.
 */
export function resolveExportFrame(
  projection: BcfProjection,
  projectId: string,
  raw: unknown,
): Matrix4 | undefined {
  const iri = frameIri(raw);
  if (iri === undefined) return undefined;
  const frame = projectFrame(projection, projectId, iri);
  try {
    return invertAffineMatrix(frame.worldMatrix);
  } catch (error) {
    throw new BcfError(
      `Frame ${JSON.stringify(iri)} has a non-invertible placement: ${(error as Error).message}`,
      409,
    );
  }
}

/** The frames of a project that an export can use. */
export function usableFrames(
  projection: BcfProjection,
  projectId: string,
): SpatialFrame[] {
  const frames = projection.spatialFramesByProject.get(projectId);
  return (frames ? [...frames.values()] : []).filter(
    (entry): entry is SpatialFrame => !(entry instanceof Error),
  );
}
