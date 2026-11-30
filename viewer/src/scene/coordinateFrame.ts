/** The coordinate frame marker and the axis gizmo of the viewport. */
import { colors } from "#shared/tokens/index.js";
import {
  CanvasTexture,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Sprite,
  SRGBColorSpace,
  SpriteMaterial,
  Texture,
  Vector3,
} from "three";
import type { AxisName } from "@spot-demonstrator/spatial-core";

/** The scenery that is not content: the origin arrows, the floor grid, the context frame. */
export type GuideKind = "origin" | "grid" | "extent" | "gizmo";

/**
 * The size of the corner gizmo in CSS pixels. It is wider than it is tall,
 * because a direction is written beside the tip of its arrow.
 */
export const GIZMO_WIDTH = 280;

export const GIZMO_HEIGHT = 210;

export const GIZMO_MARGIN = 8;

/** The world units the gizmo camera sees, chosen to give both sides the same scale. */
export const GIZMO_EXTENT_Y = 1.6;

export const GIZMO_EXTENT_X = (GIZMO_EXTENT_Y * GIZMO_WIDTH) / GIZMO_HEIGHT;

export const FRAME_AXES = [
  {
    direction: new Vector3(1, 0, 0),
    color: colors.accent.red.strong,
    textColor: colors.accent.red.text,
    label: "X",
  },
  {
    direction: new Vector3(0, 1, 0),
    color: colors.accent.green.strong,
    textColor: colors.accent.green.text,
    label: "Y",
  },
  {
    direction: new Vector3(0, 0, 1),
    color: colors.accent.blue.strong,
    textColor: colors.accent.blue.text,
    label: "Z",
  },
] as const;

export const AXIS_LABEL_HEIGHT = 64;

export const axisLabelTextures = new Map<
  string,
  { texture: Texture; aspect: number }
>();

/** One label, drawn once per text and colour. Sprites share it and never dispose it. */
export function axisLabelTexture(
  text: string,
  color: number,
): { texture: Texture; aspect: number } {
  const key = `${text}:${color}`;
  const cached = axisLabelTextures.get(key);
  if (cached) return cached;
  const font = "700 44px ui-sans-serif, system-ui, sans-serif";
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (context) context.font = font;
  const width = Math.ceil((context?.measureText(text).width ?? 40) + 20);
  canvas.width = width;
  canvas.height = AXIS_LABEL_HEIGHT;
  if (context) {
    context.font = font;
    context.textBaseline = "middle";
    // A halo in the page colour keeps the text readable over lines and fills.
    context.lineJoin = "round";
    context.lineWidth = 9;
    context.strokeStyle = `#${colors.background.toString(16).padStart(6, "0")}`;
    context.strokeText(text, 10, AXIS_LABEL_HEIGHT / 2 + 2);
    context.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
    context.fillText(text, 10, AXIS_LABEL_HEIGHT / 2 + 2);
  }
  const texture = new CanvasTexture(canvas);
  // The canvas holds sRGB colours; without this they render washed out.
  texture.colorSpace = SRGBColorSpace;
  const entry = {
    texture,
    aspect: width / AXIS_LABEL_HEIGHT,
  };
  axisLabelTextures.set(key, entry);
  return entry;
}

/**
 * A coordinate frame drawn as three solid arrows: X red, Y green, Z blue.
 *
 * The arrows ignore depth, so the origin stays findable inside a building. A
 * ball marks the origin itself, and `labels` puts the axis name at each tip.
 */
export function coordinateFrameMarker(
  length: number,
  originColor: number,
  labels: boolean | Partial<Record<AxisName, string>> = true,
  /** Scales the line weight and the letters, for a frame drawn very small. */
  boldness = 1,
): Group {
  const marker = new Group();
  const shaftRadius = length * 0.014 * boldness;
  const headLength = length * 0.2;
  const headRadius = length * 0.06 * boldness;
  const solid = (color: number) =>
    new MeshBasicMaterial({ color, depthTest: false, depthWrite: false });
  for (const axis of FRAME_AXES) {
    const arrow = new Group();
    const shaft = new Mesh(
      new CylinderGeometry(shaftRadius, shaftRadius, length - headLength, 12),
      solid(axis.color),
    );
    shaft.position.y = (length - headLength) / 2;
    const head = new Mesh(
      new ConeGeometry(headRadius, headLength, 20),
      solid(axis.color),
    );
    head.position.y = length - headLength / 2;
    arrow.add(shaft, head);
    // Cylinders and cones point along +Y, so each arrow is turned onto its axis.
    arrow.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis.direction);
    marker.add(arrow);
    if (labels) {
      const direction = typeof labels === "object" ? labels[axis.label] : "";
      const { texture, aspect } = axisLabelTexture(
        direction ? `${axis.label} · ${direction}` : axis.label,
        axis.textColor,
      );
      const label = new Sprite(
        new SpriteMaterial({
          map: texture,
          depthTest: false,
          depthWrite: false,
        }),
      );
      const height = length * 0.18 * boldness;
      label.scale.set(height * aspect, height, 1);
      label.position.copy(axis.direction).multiplyScalar(length * 1.12);
      label.userData.axisDirection = axis.direction;
      marker.add(label);
    }
  }
  marker.add(
    new Mesh(new SphereGeometry(shaftRadius * 2.6, 20, 12), solid(originColor)),
  );
  // Drawn after the scene so no box or plan can cover the arrows.
  marker.traverse((object) => {
    object.renderOrder = 30;
  });
  return marker;
}
