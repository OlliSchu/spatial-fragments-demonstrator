/** The hover candidates of the viewport: identity, class, and key focus. */
import { SPOT } from "../domain/vocabulary.js";
import type { EntityRole } from "../domain/entityRoles.js";
import type { Aabb3 } from "@spot-demonstrator/spatial-core";
import type { CandidateClass, HoverCandidate } from "../domain/candidates.js";
import { isMarkerEntity } from "./markerPlacement.js";
import { AREA_TYPES } from "./viewportStyle.js";

/** Identity of a candidate for change detection, matching `candidateKey`. */
export function candidateIdentity(candidate: HoverCandidate): string {
  return (
    candidate.occurrenceId ?? candidate.projectedEntityId ?? candidate.entityId
  );
}

/**
 * Whether a key event belongs to something the user is typing into.
 *
 * Tab has to keep working as Tab inside a form, and the viewer's movement and
 * cycling keys must not fire while a field has focus (§11).
 */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/**
 * Which rank an entity competes in when the pointer is over several things.
 *
 * Read from what the space *represents* rather than from its SPOT class,
 * matching how the viewer already colours things: two volumes can be a room
 * and a whole building, and only the referent says which. This is what keeps
 * the asset box last however near the camera its face happens to be (§2).
 */
export function candidateClassOf(
  entity: { types: string[]; localAabb?: Aabb3 } | undefined,
  role: EntityRole,
  isContextRoot: boolean,
): CandidateClass {
  // The root frames the view rather than sitting in it, and an asset space is
  // a container whatever it represents.
  if (isContextRoot || entity?.types.includes(`${SPOT}AssetSpace`)) {
    return "container";
  }
  if (isMarkerEntity(entity)) return "marker";
  switch (role) {
    case "document":
    case "observation":
    case "damage":
      return "document";
    case "element":
      return "component";
    case "space":
      return "space";
    case "site":
    case "building":
    case "storey":
      return "storey";
    default:
      // An area with no referent to explain it is a reference plane: a grid
      // line or a section cut, which is scenery for the things drawn on it.
      return entity?.types.some((type) => AREA_TYPES.has(type))
        ? "referencePlane"
        : "space";
  }
}
