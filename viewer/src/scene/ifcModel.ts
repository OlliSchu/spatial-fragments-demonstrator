import type { ReferenceViewMesh } from "../domain/ifc/index.js";
import { colors } from "#shared/tokens/index.js";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  ShadowMaterial,
} from "three";

/** The clay of the model: the lightest surface of the palette. */
const CLAY = colors.derived["surface-raised"];
/** Glass, tinted toward the main accent so a pane reads as a pane. */
const GLASS = colors.accent.blue.soft;

/** How sharp a fold must be, in degrees, before it is drawn as an edge. */
const EDGE_ANGLE = 25;

/**
 * Builds one object from a parsed model, placed with the world matrix of the
 * occurrence.
 *
 * The model is one object on purpose: the viewer shows where the model is,
 * not its elements. It is drawn as a clay model rather than in the colours of
 * the file: one light material, dark edges where faces fold, and a shadow.
 * Edges and shadows are what make a window or a reveal readable; colours from
 * an exporter mostly are not. Glass stays translucent, so the inside shows.
 *
 * Every call builds its own geometry, because clearing a context disposes
 * what it drew.
 */
export function ifcModelObject(
  model: ReferenceViewMesh,
  worldMatrix: readonly number[],
): Group {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(model.positions, 3));
  geometry.setIndex(new BufferAttribute(model.indices, 1));
  geometry.addGroup(0, model.opaqueIndexCount, 0);
  geometry.addGroup(
    model.opaqueIndexCount,
    model.indices.length - model.opaqueIndexCount,
    1,
  );
  geometry.computeVertexNormals();

  const mesh = new Mesh(geometry, [
    // Double-sided, because exporters do not agree on the winding of a face.
    new MeshStandardMaterial({
      color: CLAY,
      roughness: 0.9,
      metalness: 0,
      side: DoubleSide,
    }),
    new MeshStandardMaterial({
      color: GLASS,
      roughness: 0.2,
      metalness: 0,
      side: DoubleSide,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    }),
  ]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Picking uses the selection proxies. Raycasting forty thousand triangles
  // on every pointer move would make the viewer stutter for nothing.
  mesh.raycast = () => {};

  // Only the opaque part gets edges: the edges of a pane are its frame, and
  // the frame is opaque.
  const opaque = new BufferGeometry();
  opaque.setAttribute("position", geometry.getAttribute("position"));
  opaque.setIndex(
    new BufferAttribute(model.indices.subarray(0, model.opaqueIndexCount), 1),
  );
  const edges = new LineSegments(
    new EdgesGeometry(opaque, EDGE_ANGLE),
    new LineBasicMaterial({
      color: colors.ink,
      transparent: true,
      opacity: 0.55,
    }),
  );
  opaque.dispose();
  edges.raycast = () => {};

  const group = new Group();
  group.add(mesh, edges, groundPlane(model));
  group.applyMatrix4(new Matrix4().fromArray([...worldMatrix]));
  group.userData.ifcModel = true;
  return group;
}

/**
 * A plane under the model that shows only the shadow falling on it. Without
 * it the building floats: its shadow is what sets it on the ground.
 */
function groundPlane(model: ReferenceViewMesh): Mesh {
  const { min, max } = model.bounds;
  const size = Math.max(max[0] - min[0], max[1] - min[1]) * 3;
  const plane = new Mesh(
    new PlaneGeometry(size, size),
    new ShadowMaterial({ color: colors.ink, opacity: 0.22 }),
  );
  plane.position.set(
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    min[2] - 0.005,
  );
  plane.receiveShadow = true;
  plane.raycast = () => {};
  plane.userData.ground = true;
  return plane;
}
