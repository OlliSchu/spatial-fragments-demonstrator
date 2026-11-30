/**
 * The one place that decides the colors of every user interface.
 *
 * Change a value here, and every interface follows: the viewer adds
 * `themeCss()` to its page, and the gateway pages add it to their style.
 * Do not write a color literal anywhere else.
 */

export const ACCENT_NAMES = [
  "red",
  "blue",
  "green",
  "yellow",
  "neutral",
] as const;
export type AccentName = (typeof ACCENT_NAMES)[number];

export interface AccentPair {
  /** The full-strength color. Use it for fills, lines, and marks. */
  strong: string;
  /** The pale color. Use it for tinted backgrounds. */
  soft: string;
}

export const palette = {
  background: "#D9DAD5",
  ink: "#1F2320",
  white: "#FFFFFF",
  /**
   * Red, blue, and green are the main accents. Yellow is for special cases
   * only, for example a selection or a warning. Neutral is the warm gray.
   */
  accent: {
    red: { strong: "#B64B32", soft: "#ECD2CB" },
    blue: { strong: "#3136B5", soft: "#989ADA" },
    green: { strong: "#31B55D", soft: "#CBECD6" },
    yellow: { strong: "#D5A62E", soft: "#F1E3B6" },
    neutral: { strong: "#BAAAAA", soft: "#DED4D4" },
  } satisfies Record<AccentName, AccentPair>,
} as const;

/** How far an accent moves toward the ink to become readable as text. */
export const ACCENT_TEXT_INK_PERCENT = 40;

/**
 * Colors that the interfaces derive from the background and the ink.
 * `percent` is the share of `toward` in the result.
 */
export const derived = {
  surface: { base: "background", toward: "white", percent: 40 },
  "surface-raised": { base: "background", toward: "white", percent: 70 },
  control: { base: "background", toward: "ink", percent: 6 },
  "control-hover": { base: "background", toward: "ink", percent: 12 },
  line: { base: "background", toward: "ink", percent: 16 },
  "line-strong": { base: "background", toward: "ink", percent: 32 },
  "text-subtle": { base: "background", toward: "ink", percent: 55 },
  "text-muted": { base: "background", toward: "ink", percent: 75 },
  "text-on-accent": { base: "background", toward: "white", percent: 92 },
} as const satisfies Record<
  string,
  {
    base: "background" | "ink" | "white";
    toward: "background" | "ink" | "white";
    percent: number;
  }
>;

export type DerivedName = keyof typeof derived;
