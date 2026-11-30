import assert from "node:assert/strict";
import test from "node:test";

import { DragGesture } from "./pointerGesture.js";

const THRESHOLD = 4;
const gesture = (): DragGesture => new DragGesture(THRESHOLD);

test("a right click that does not move opens the menu", () => {
  const drag = gesture();
  drag.press(100, 100);
  assert.equal(drag.endPress(), true);
});

test("a right click with a little jitter still opens the menu", () => {
  const drag = gesture();
  drag.press(100, 100);
  drag.move(102, 101);
  assert.equal(drag.endPress(), true);
});

test("a right drag used to pan the camera opens no menu", () => {
  const drag = gesture();
  drag.press(100, 100);
  drag.move(160, 140);
  assert.equal(drag.endPress(), false);
});

test("a pan that returns to where it started is still a pan", () => {
  const drag = gesture();
  drag.press(100, 100);
  drag.move(300, 300);
  drag.move(100, 100);
  assert.equal(drag.endPress(), false);
});

test("the threshold itself counts as a drag, matching the click test", () => {
  const drag = gesture();
  drag.press(100, 100);
  drag.move(100 + THRESHOLD, 100);
  assert.equal(drag.endPress(), false);
});

test("a pan does not suppress the right click that follows it", () => {
  const drag = gesture();
  drag.press(100, 100);
  drag.move(300, 300);
  assert.equal(drag.endPress(), false);

  drag.press(100, 100);
  assert.equal(drag.endPress(), true);
});

test("movement with the button up is not part of any gesture", () => {
  const drag = gesture();
  drag.press(100, 100);
  assert.equal(drag.endPress(), true);
  // The pointer travels across the viewport with no button held.
  drag.move(600, 600);
  assert.equal(drag.travelledPixels(), 0);
});

test("a gesture cancelled off the canvas does not corrupt the next one", () => {
  const drag = gesture();
  drag.press(100, 100);
  drag.move(400, 400);
  // The pointer left the canvas: no pointerup, only a cancel.
  drag.endPress();

  drag.press(200, 200);
  drag.move(201, 200);
  assert.equal(drag.endPress(), true);
});

test("a release with no press behind it opens nothing", () => {
  const drag = gesture();
  assert.equal(drag.endPress(), false);
});

// The bug this replaced: the menu was decided inside the `contextmenu` handler.
// Chrome and Safari on macOS raise that event with the press, where the travel
// is still zero, so every pan opened the menu as it began. The decision now
// happens at the release, and `contextmenu` only serves the keyboard.

test("the menu request that arrives with the press decides nothing", () => {
  const drag = gesture();
  drag.press(100, 100);
  // Chrome and Safari on macOS raise `contextmenu` here, before any movement.
  assert.equal(drag.isKeyboardRequest(), false);
  drag.move(400, 400);
  assert.equal(drag.endPress(), false);
});

test("the menu request that trails the release decides nothing", () => {
  const drag = gesture();
  drag.press(100, 100);
  assert.equal(drag.endPress(), true);
  // Firefox raises `contextmenu` here. The release already opened the menu, so
  // this must not open a second one.
  assert.equal(drag.isKeyboardRequest(), false);
});

test("a pan's trailing menu request opens nothing either", () => {
  const drag = gesture();
  drag.press(100, 100);
  drag.move(400, 400);
  assert.equal(drag.endPress(), false);
  assert.equal(drag.isKeyboardRequest(), false);
});

test("a keyboard request that follows no press opens the menu", () => {
  const drag = gesture();
  assert.equal(drag.isKeyboardRequest(), true);
});

test("a keyboard request after a gesture has settled still opens the menu", () => {
  const drag = gesture();
  drag.press(100, 100);
  drag.move(400, 400);
  assert.equal(drag.endPress(), false);
  // The platform's trailing event, if any, is spent first.
  assert.equal(drag.isKeyboardRequest(), false);
  // Shift+F10 later must still be answered.
  assert.equal(drag.isKeyboardRequest(), true);
});

test("a trackpad tap that reports no button at all opens the menu", () => {
  const drag = gesture();
  // A two-finger tap can raise `contextmenu` with no pointerdown for button 2.
  assert.equal(drag.isKeyboardRequest(), true);
});

test("a menu request while the button is still held opens nothing", () => {
  const drag = gesture();
  drag.press(100, 100);
  drag.move(2, 2);
  assert.equal(drag.isKeyboardRequest(), false);
});
