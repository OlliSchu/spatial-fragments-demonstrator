import {
  ACCENT_NAMES,
  ACCENT_TEXT_INK_PERCENT,
  derived,
  palette,
  type DerivedName,
} from "./palette.js";

const variableFor = {
  background: "--bg",
  ink: "--ink",
  white: "--white",
} as const;

/** The CSS for the `:root` block. Derived colors stay live: they follow the base colors. */
export function themeCss(): string {
  const lines = [
    `  --bg: ${palette.background};`,
    `  --ink: ${palette.ink};`,
    `  --white: ${palette.white};`,
  ];
  for (const name of Object.keys(derived) as DerivedName[]) {
    const { base, toward, percent } = derived[name];
    lines.push(
      `  --${name}: color-mix(in srgb, var(${variableFor[toward]}) ${percent}%, var(${variableFor[base]}));`,
    );
  }
  for (const name of ACCENT_NAMES) {
    lines.push(
      `  --accent-${name}: ${palette.accent[name].strong};`,
      `  --accent-${name}-soft: ${palette.accent[name].soft};`,
      `  --accent-${name}-text: color-mix(in srgb, var(--ink) ${ACCENT_TEXT_INK_PERCENT}%, var(--accent-${name}));`,
    );
  }
  lines.push(
    "  /* Roles. Point a role at another accent to change it everywhere. */",
    "  --accent: var(--accent-blue);",
    "  --accent-soft: var(--accent-blue-soft);",
    "  --accent-text: var(--accent-blue-text);",
    "  --danger: var(--accent-red);",
    "  --danger-soft: var(--accent-red-soft);",
    "  --danger-text: var(--accent-red-text);",
    "  --success: var(--accent-green);",
    "  --success-soft: var(--accent-green-soft);",
    "  --success-text: var(--accent-green-text);",
    "  --highlight: var(--accent-yellow);",
    "  --highlight-soft: var(--accent-yellow-soft);",
    "  --highlight-text: var(--accent-yellow-text);",
    "  --text: var(--ink);",
    "  --shadow: color-mix(in srgb, var(--ink) 30%, transparent);",
  );
  return [
    "/* Generated from src/palette.ts. Do not edit by hand. */",
    ":root {",
    ...lines,
    "  color: var(--text);",
    "  background: var(--bg);",
    "  color-scheme: light;",
    "}",
    "",
  ].join("\n");
}
