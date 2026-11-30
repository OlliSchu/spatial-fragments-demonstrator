import assert from "node:assert/strict";
import test from "node:test";
import { colors, hexToNumber, mixColors, themeCss } from "./index.js";

test("the theme declares the base colors and the accents", () => {
  const css = themeCss();
  assert.match(css, /^:root \{/m);
  assert.match(css, /--bg: #D9DAD5;/i);
  assert.match(css, /--accent-blue: /);
});

test("the background is the requested color", () => {
  assert.equal(colors.background, 0xd9dad5);
});

test("mixColors follows color-mix in sRGB", () => {
  assert.equal(mixColors(0x000000, 0xffffff, 50), 0x808080);
  assert.equal(mixColors(hexToNumber("#102030"), 0xffffff, 0), 0x102030);
});

test("accents resolve to the palette", () => {
  assert.equal(colors.accent.red.strong, 0xb64b32);
  assert.equal(colors.accent.blue.strong, 0x3136b5);
  assert.equal(colors.accent.green.strong, 0x31b55d);
  assert.equal(colors.accent.yellow.strong, 0xd5a62e);
});
