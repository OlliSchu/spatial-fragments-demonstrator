/**
 * The texture that a picture or a plan shows in the scene when its file
 * cannot be loaded, for example because the repository does not have it.
 */
import { colors } from "#shared/tokens/index.js";
import { CanvasTexture } from "three";

import type { PlaceholderText } from "../lib/placeholder.js";

const LONG_EDGE = 1024;

function cssColor(value: number): string {
  return `#${value.toString(16).padStart(6, "0")}`;
}

/** The size of the canvas for a plane with the aspect ratio width / height. */
function canvasSize(aspect: number): { width: number; height: number } {
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  return ratio >= 1
    ? { width: LONG_EDGE, height: Math.max(64, Math.round(LONG_EDGE / ratio)) }
    : { width: Math.max(64, Math.round(LONG_EDGE * ratio)), height: LONG_EDGE };
}

function drawText(
  context: CanvasRenderingContext2D,
  text: PlaceholderText,
  width: number,
  height: number,
): void {
  const size = Math.max(14, Math.round(Math.min(width, height) / 12));
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = cssColor(colors.ink);
  context.font = `${size}px sans-serif`;
  context.fillText(text.title, width / 2, height / 2 - size * 0.7, width * 0.9);
  context.font = `${Math.round(size * 0.7)}px sans-serif`;
  context.fillText(
    text.detail,
    width / 2,
    height / 2 + size * 0.7,
    width * 0.9,
  );
}

/** A texture with a dashed border and the placeholder text. */
export function placeholderTexture(
  text: PlaceholderText,
  aspect: number,
): CanvasTexture {
  const { width, height } = canvasSize(aspect);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = cssColor(colors.white);
    context.fillRect(0, 0, width, height);
    context.strokeStyle = cssColor(colors.ink);
    context.lineWidth = Math.max(4, Math.round(Math.min(width, height) / 100));
    context.setLineDash([context.lineWidth * 4, context.lineWidth * 3]);
    context.strokeRect(0, 0, width, height);
    drawText(context, text, width, height);
  }
  return new CanvasTexture(canvas);
}
