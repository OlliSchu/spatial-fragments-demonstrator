import {
  OrthographicCamera,
  PerspectiveCamera,
  Raycaster,
  Vector2,
  Vector3,
  type Camera,
} from "three";
import type {
  Aabb3,
  Matrix4 as SpatialMatrix4,
} from "@spot-demonstrator/spatial-core";

import type { SpatialContext, SpatialDataset } from "../domain/types.js";
import type { EntityRole } from "../domain/entityRoles.js";
import {
  candidateKey,
  cycleCandidate,
  dedupeCandidates,
  rankCandidates,
  type CandidateClass,
  type HoverCandidate,
} from "../domain/candidates.js";
import {
  boxProxy,
  disposeProxies,
  MarkerProxy,
  type SelectionProxy,
} from "./selectionProxies.js";

/**
 * Answers "what is under the pointer" and keeps the answer stable while the
 * user cycles through it.
 *
 * Split from `SpatialViewport` because the two do unrelated jobs: the viewport
 * decides what the scene looks like, this decides what a pointer means. It
 * owns the proxies, the cached candidate list, and the cycle cursor.
 */

/** How far the pointer may drift before the candidate list is rebuilt (§3). */
const CYCLE_RESET_PIXELS = 6;

/** Screen radius a point marker is picked within, independent of zoom (§2). */
const MARKER_PICK_PIXELS = 14;

/** Rebuilt at most this often while the pointer moves (§17). */
const HOVER_INTERVAL_MS = 30;

/**
 * A space drawn on a sheet but asserted elsewhere, as the picker needs it.
 *
 * Either a footprint (`bounds` in the sheet's frame) or a marker position in
 * world coordinates, matching the two shapes `showProjectedSpaces` draws.
 */
export interface ProjectedPickable {
  entityId: string;
  label: string;
  role: EntityRole;
  candidateClass: CandidateClass;
  bounds?: Aabb3;
  worldMatrix: SpatialMatrix4;
  markerPosition?: Vector3;
}

export interface PickResult {
  candidates: HoverCandidate[];
  active: HoverCandidate | undefined;
  /** Where the ray met the active candidate, in viewer world coordinates. */
  point?: Vector3;
}

/**
 * What a marker's proxy needs to know to size itself for the current view.
 */
interface ProxyEntry {
  proxy: SelectionProxy;
  candidate: Omit<HoverCandidate, "rayDistance" | "screenDistance">;
}

interface MarkerEntry {
  proxy: MarkerProxy;
  candidate: Omit<HoverCandidate, "rayDistance" | "screenDistance">;
}

export class CandidatePicker {
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  /** Bodies, held outside the scene so they are never drawn (see proxies). */
  private readonly bodies: ProxyEntry[] = [];
  private readonly markers: MarkerEntry[] = [];

  /** The list the user is currently tabbing through, and where they are in it. */
  private cycle: HoverCandidate[] = [];
  private cycleAnchor = new Vector2();
  private activeKey?: string;
  private lastHoverAt = 0;
  private lastPoint?: Vector3;
  /** Occurrences the pointer must ignore, because the scene is not showing them. */
  private hidden?: ReadonlySet<string>;

  constructor(
    private readonly camera: () => Camera,
    private readonly container: HTMLElement,
  ) {}

  /**
   * Rebuilds every proxy for a context.
   *
   * Called once per `show`, never per pointer move: the proxies are geometry,
   * and rebuilding them on hover is the allocation §17 forbids.
   */
  rebuild(
    dataset: SpatialDataset,
    context: SpatialContext,
    options: {
      roleOf: (entityId: string) => EntityRole;
      labelOf: (entityId: string) => string;
      classify: (entityId: string, role: EntityRole) => CandidateClass;
      isMarker: (
        entity: { types: string[]; localAabb?: Aabb3 } | undefined,
      ) => boolean;
      markerOrigin: (
        region: Aabb3 | undefined,
        matrix: SpatialMatrix4,
      ) => Vector3;
      activeContextEntityIds?: ReadonlySet<string>;
    },
  ): void {
    this.clear();

    for (const occurrence of context.occurrences) {
      const entity = dataset.scene.entities.get(occurrence.entityId);
      if (!entity) continue;
      const role = options.roleOf(occurrence.entityId);
      const shared = {
        occurrenceId: occurrence.id,
        entityId: occurrence.entityId,
        label: options.labelOf(occurrence.entityId),
        role,
        candidateClass: options.classify(occurrence.entityId, role),
        volume: 0,
        inActiveContext: options.activeContextEntityIds?.has(
          occurrence.entityId,
        ),
      };

      if (options.isMarker(entity)) {
        this.markers.push({
          proxy: new MarkerProxy(
            options.markerOrigin(entity.localAabb, occurrence.worldMatrix),
            { occurrenceId: occurrence.id },
          ),
          candidate: shared,
        });
        continue;
      }
      if (!entity.localAabb) continue;
      const proxy = boxProxy(entity.localAabb, occurrence.worldMatrix, {
        occurrenceId: occurrence.id,
      });
      this.bodies.push({
        proxy,
        candidate: { ...shared, volume: proxy.volume },
      });
    }
  }

  /**
   * Adds the spaces drawn on a sheet but asserted elsewhere.
   *
   * Kept separate from `rebuild` because the projections arrive from a query
   * long after the context is on screen, and they are replaced on their own
   * whenever the plan filter changes.
   */
  setProjected(entries: ReadonlyArray<ProjectedPickable>): void {
    // Only the projected proxies are dropped; the context's own survive.
    const keptBodies = this.bodies.filter(
      (entry) => entry.candidate.projectedEntityId === undefined,
    );
    disposeProxies(
      this.bodies
        .filter((entry) => entry.candidate.projectedEntityId !== undefined)
        .map((entry) => entry.proxy),
    );
    this.bodies.length = 0;
    this.bodies.push(...keptBodies);
    const keptMarkers = this.markers.filter(
      (entry) => entry.candidate.projectedEntityId === undefined,
    );
    this.markers.length = 0;
    this.markers.push(...keptMarkers);

    for (const entry of entries) {
      const shared = {
        projectedEntityId: entry.entityId,
        entityId: entry.entityId,
        label: entry.label,
        role: entry.role,
        candidateClass: entry.candidateClass,
        volume: 0,
      };
      if (entry.markerPosition) {
        this.markers.push({
          proxy: new MarkerProxy(entry.markerPosition, {
            projectedEntityId: entry.entityId,
          }),
          candidate: shared,
        });
        continue;
      }
      if (!entry.bounds) continue;
      const proxy = boxProxy(entry.bounds, entry.worldMatrix, {
        projectedEntityId: entry.entityId,
      });
      this.bodies.push({
        proxy,
        candidate: { ...shared, volume: proxy.volume },
      });
    }
    this.invalidateCycle();
  }

  setHidden(ids: ReadonlySet<string> | undefined): void {
    this.hidden = ids;
    this.invalidateCycle();
  }

  /**
   * The candidates under a screen position.
   *
   * Returns the cached list unchanged when the pointer has barely moved, which
   * is what keeps the cycle stable while the user tabs (§3) and what stops the
   * scene being raycast on every mouse event (§17).
   */
  pick(clientX: number, clientY: number, force = false): PickResult {
    const now = performance.now();
    const moved = this.cycleAnchor.distanceTo(new Vector2(clientX, clientY));

    if (!force && moved < CYCLE_RESET_PIXELS && this.cycle.length > 0) {
      return this.result();
    }
    if (!force && now - this.lastHoverAt < HOVER_INTERVAL_MS) {
      return this.result();
    }
    this.lastHoverAt = now;

    const bounds = this.container.getBoundingClientRect();
    this.pointer.set(
      ((clientX - bounds.left) / bounds.width) * 2 - 1,
      -((clientY - bounds.top) / bounds.height) * 2 + 1,
    );
    const camera = this.camera();
    this.raycaster.setFromCamera(this.pointer, camera);

    const found: HoverCandidate[] = [];
    let nearestPoint: Vector3 | undefined;
    let nearestDistance = Infinity;

    for (const entry of this.bodies) {
      if (this.isHidden(entry.candidate)) continue;
      const hits = this.raycaster.intersectObject(entry.proxy.object, false);
      const hit = hits[0];
      if (!hit) continue;
      found.push({ ...entry.candidate, rayDistance: hit.distance });
      if (hit.distance < nearestDistance) {
        nearestDistance = hit.distance;
        nearestPoint = hit.point.clone();
      }
    }

    // Markers are tested against a screen-sized sphere rather than geometry,
    // so a dot stays as easy to hit zoomed out as zoomed in.
    for (const entry of this.markers) {
      if (this.isHidden(entry.candidate)) continue;
      entry.proxy.setPickRadius(
        this.worldPerPixelAt(entry.proxy.position, camera),
        MARKER_PICK_PIXELS,
      );
      const point = new Vector3();
      if (!this.raycaster.ray.intersectSphere(entry.proxy.sphere, point)) {
        continue;
      }
      const rayDistance = this.raycaster.ray.origin.distanceTo(
        entry.proxy.position,
      );
      found.push({
        ...entry.candidate,
        rayDistance,
        screenDistance: this.screenDistance(entry.proxy.position, camera),
      });
      if (rayDistance < nearestDistance) {
        nearestDistance = rayDistance;
        nearestPoint = entry.proxy.position.clone();
      }
    }

    const ordered = rankCandidates(dedupeCandidates(found));
    const previousKey = this.activeKey;
    this.cycle = ordered;
    this.cycleAnchor.set(clientX, clientY);
    this.lastPoint = nearestPoint;
    // A cycle survives a rebuild only if the thing being cycled is still
    // there; otherwise the highlight would jump to whatever took its index.
    this.activeKey = ordered.some(
      (candidate) => candidateKey(candidate) === previousKey,
    )
      ? previousKey
      : ordered[0] && candidateKey(ordered[0]);
    return this.result();
  }

  /** Tab and Shift+Tab, over the list the pointer last produced. */
  step(direction: 1 | -1): PickResult {
    const next = cycleCandidate(this.cycle, this.activeKey, direction);
    if (next) this.activeKey = candidateKey(next);
    return this.result();
  }

  /** Escape: stop cycling, but keep the candidates the pointer is still over. */
  cancelCycle(): PickResult {
    this.activeKey = this.cycle[0] && candidateKey(this.cycle[0]);
    return this.result();
  }

  /** Forces the next `pick` to rebuild rather than reuse the cached list. */
  invalidateCycle(): void {
    this.cycle = [];
    this.activeKey = undefined;
    this.cycleAnchor.set(Number.NaN, Number.NaN);
  }

  clear(): void {
    disposeProxies(this.bodies.map((entry) => entry.proxy));
    this.bodies.length = 0;
    this.markers.length = 0;
    this.invalidateCycle();
  }

  private isHidden(candidate: { occurrenceId?: string }): boolean {
    return Boolean(
      this.hidden &&
      candidate.occurrenceId &&
      !this.hidden.has(candidate.occurrenceId),
    );
  }

  private result(): PickResult {
    const active = this.cycle.find(
      (candidate) => candidateKey(candidate) === this.activeKey,
    );
    return { candidates: this.cycle, active, point: this.lastPoint };
  }

  /**
   * What one screen pixel spans in world units at a point.
   *
   * Orthographic: constant across the view, so the frustum height over the
   * viewport height is the whole answer. Perspective: proportional to depth,
   * so the point's distance along the view direction decides.
   */
  private worldPerPixelAt(position: Vector3, camera: Camera): number {
    const height = Math.max(this.container.clientHeight, 1);
    if (camera instanceof OrthographicCamera) {
      return (
        (camera.top - camera.bottom) / Math.max(camera.zoom, 1e-6) / height
      );
    }
    if (camera instanceof PerspectiveCamera) {
      const depth = position.distanceTo(camera.position);
      return (2 * Math.tan((camera.fov * Math.PI) / 180 / 2) * depth) / height;
    }
    return 1;
  }

  /** Pixels between the pointer and a world position, for ranking markers. */
  private screenDistance(position: Vector3, camera: Camera): number {
    const projected = position.clone().project(camera);
    const bounds = this.container.getBoundingClientRect();
    const dx = ((projected.x - this.pointer.x) * bounds.width) / 2;
    const dy = ((projected.y - this.pointer.y) * bounds.height) / 2;
    return Math.hypot(dx, dy);
  }
}
