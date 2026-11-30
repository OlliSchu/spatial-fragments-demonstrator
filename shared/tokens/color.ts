import {
  ACCENT_NAMES,
  ACCENT_TEXT_INK_PERCENT,
  derived,
  palette,
  type AccentName,
  type DerivedName,
} from "./palette.js";

/** Parses `#RRGGBB` into a number such as `0xRRGGBB`. */
export function hexToNumber(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) {
    throw new Error(`Expected a #RRGGBB color, got "${hex}".`);
  }
  return Number.parseInt(hex.slice(1), 16);
}

export function numberToHex(value: number): string {
  return `#${value.toString(16).padStart(6, "0").toUpperCase()}`;
}

/** Mixes two colors in sRGB. `percent` is the share of `toward`. Matches CSS `color-mix`. */
export function mixColors(
  base: number,
  toward: number,
  percent: number,
): number {
  const t = percent / 100;
  let result = 0;
  for (const shift of [16, 8, 0]) {
    const a = (base >> shift) & 0xff;
    const b = (toward >> shift) & 0xff;
    result |= Math.round(a + (b - a) * t) << shift;
  }
  return result;
}

const base = {
  background: hexToNumber(palette.background),
  ink: hexToNumber(palette.ink),
  white: hexToNumber(palette.white),
};

function resolveDerived(name: DerivedName): number {
  const { base: from, toward, percent } = derived[name];
  const lookup = (key: "background" | "ink" | "white") => base[key];
  return mixColors(lookup(from), lookup(toward), percent);
}

export interface ResolvedPalette {
  background: number;
  ink: number;
  white: number;
  derived: Record<DerivedName, number>;
  accent: Record<AccentName, { strong: number; soft: number; text: number }>;
}

/** The palette as numeric colors, for code that cannot read CSS variables (three.js). */
export function resolvePalette(): ResolvedPalette {
  const derivedColors = Object.fromEntries(
    (Object.keys(derived) as DerivedName[]).map((name) => [
      name,
      resolveDerived(name),
    ]),
  ) as Record<DerivedName, number>;
  const accent = Object.fromEntries(
    ACCENT_NAMES.map((name) => {
      const strong = hexToNumber(palette.accent[name].strong);
      return [
        name,
        {
          strong,
          soft: hexToNumber(palette.accent[name].soft),
          text: mixColors(strong, base.ink, ACCENT_TEXT_INK_PERCENT),
        },
      ];
    }),
  ) as ResolvedPalette["accent"];
  return { ...base, derived: derivedColors, accent };
}

export const colors = resolvePalette();
