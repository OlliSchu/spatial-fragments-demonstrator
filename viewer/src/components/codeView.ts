/**
 * Code with syntax colours for the E3 tab: Turtle and TriG for the graph, and
 * JSON for the BCF API. Each absolute HTTP IRI is a link that opens in a new
 * window. A prefixed name links to the IRI that its prefix gives.
 *
 * `tokenizeTurtle` and `tokenizeJson` have no DOM, so a test can read them.
 * `codeBlock` builds the element from the tokens.
 */

export type CodeTokenType =
  | "comment"
  | "keyword"
  | "iri"
  | "name"
  | "string"
  | "language"
  | "number"
  | "key"
  | "punctuation"
  | "text";

export interface CodeToken {
  type: CodeTokenType;
  text: string;
  /** The link of the token, for an absolute HTTP IRI. */
  href?: string;
}

const LINKABLE = /^https?:\/\/[^\s<>"]+$/u;

function linkOf(iri: string | undefined): string | undefined {
  return iri !== undefined && LINKABLE.test(iri) ? iri : undefined;
}

/** The prefixes that a Turtle or TriG text declares, both syntaxes. */
function declaredPrefixes(text: string): Map<string, string> {
  const prefixes = new Map<string, string>();
  for (const match of text.matchAll(
    /(?:@prefix|\bPREFIX)\s+([\w.-]*):\s*<([^>]*)>/giu,
  )) {
    prefixes.set(match[1]!, match[2]!);
  }
  return prefixes;
}

/**
 * The rules of the Turtle tokenizer, in the order of the test. A local name
 * does not end with a dot: the dot after `ex:a.` ends the statement.
 */
const TURTLE_RULES: ReadonlyArray<[CodeTokenType, RegExp]> = [
  ["comment", /#[^\n]*/uy],
  [
    "string",
    /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/uy,
  ],
  ["keyword", /@prefix\b|@base\b/iuy],
  ["language", /@[a-zA-Z]+(?:-[a-zA-Z0-9]+)*/uy],
  ["iri", /<[^<>"{}|^`\\\s]*>/uy],
  ["punctuation", /<<\(|\)>>|<<|>>|\^\^|[.;,()[\]{}]/uy],
  ["keyword", /(?:PREFIX|BASE|GRAPH)\b|a\b(?![:\w-])|true\b|false\b/uy],
  [
    "name",
    /(?:_|[A-Za-z][\w-]*(?:\.[\w-]+)*)?:(?:[\w%-](?:[\w.%:-]*[\w%:-])?)?/uy,
  ],
  ["number", /[+-]?(?:\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)/uy],
  ["text", /\s+/uy],
];

/** Splits Turtle or TriG into coloured tokens. Unknown text stays text. */
export function tokenizeTurtle(text: string): CodeToken[] {
  const prefixes = declaredPrefixes(text);
  const tokens: CodeToken[] = [];
  let position = 0;
  while (position < text.length) {
    let token: CodeToken | undefined;
    for (const [type, rule] of TURTLE_RULES) {
      rule.lastIndex = position;
      const match = rule.exec(text);
      if (!match || match[0].length === 0) continue;
      const value = match[0];
      token = { type, text: value };
      if (type === "iri") {
        const href = linkOf(value.slice(1, -1));
        if (href) token.href = href;
      }
      // The name of a prefix declaration has no local part and no link: the
      // IRI next to it is the link.
      if (type === "name" && !value.endsWith(":")) {
        const colon = value.indexOf(":");
        const namespace = prefixes.get(value.slice(0, colon));
        const href = linkOf(
          namespace === undefined
            ? undefined
            : namespace + value.slice(colon + 1),
        );
        if (href) token.href = href;
      }
      break;
    }
    token ??= { type: "text", text: text[position]! };
    const last = tokens.at(-1);
    if (token.type === "text" && last?.type === "text") last.text += token.text;
    else tokens.push(token);
    position += token.text.length;
  }
  return tokens;
}

const JSON_RULES: ReadonlyArray<[CodeTokenType, RegExp]> = [
  ["string", /"(?:[^"\\\n]|\\.)*"/uy],
  ["number", /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/uy],
  ["keyword", /true\b|false\b|null\b/uy],
  ["punctuation", /[{}[\],:]/uy],
  ["text", /\s+/uy],
];

const KEY_COLON = /\s*:/uy;

/**
 * Splits JSON into coloured tokens. A string before a colon is a key. A
 * string value that is an absolute HTTP IRI is a link.
 */
export function tokenizeJson(text: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  let position = 0;
  while (position < text.length) {
    let token: CodeToken | undefined;
    for (const [type, rule] of JSON_RULES) {
      rule.lastIndex = position;
      const match = rule.exec(text);
      if (!match || match[0].length === 0) continue;
      token = { type, text: match[0] };
      if (type === "string") {
        KEY_COLON.lastIndex = position + match[0].length;
        if (KEY_COLON.test(text)) {
          token.type = "key";
        } else {
          let value: unknown;
          try {
            value = JSON.parse(match[0]);
          } catch {
            value = undefined;
          }
          const href = linkOf(typeof value === "string" ? value : undefined);
          if (href) token.href = href;
        }
      }
      break;
    }
    token ??= { type: "text", text: text[position]! };
    const last = tokens.at(-1);
    if (token.type === "text" && last?.type === "text") last.text += token.text;
    else tokens.push(token);
    position += token.text.length;
  }
  return tokens;
}

/** A link that opens in a new window. */
export function externalLink(href: string, text = href): HTMLAnchorElement {
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = text;
  return link;
}

/** The tokens as elements: a span for each colour, a link for each IRI. */
export function fillCode(
  element: HTMLElement,
  tokens: readonly CodeToken[],
): void {
  element.replaceChildren(
    ...tokens.map((token) => {
      if (token.href) {
        const link = externalLink(token.href, token.text);
        link.className = `code-${token.type}`;
        return link;
      }
      if (token.type === "text") return document.createTextNode(token.text);
      const span = document.createElement("span");
      span.className = `code-${token.type}`;
      span.textContent = token.text;
      return span;
    }),
  );
}

/** A `pre` with the coloured code of `text`. */
export function codeBlock(
  text: string,
  language: "turtle" | "json",
  className = "e3-code",
): HTMLPreElement {
  const element = document.createElement("pre");
  element.className = className;
  fillCode(
    element,
    language === "json" ? tokenizeJson(text) : tokenizeTurtle(text),
  );
  return element;
}
