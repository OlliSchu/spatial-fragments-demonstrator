/**
 * Fills the parameters of a query file.
 *
 * A query file in `semantic/queries` is valid SPARQL with example values.
 * The viewer gives it its parameters in two ways: a `VALUES` block gets the
 * rows of the request, and a placeholder IRI gets the IRI of the request.
 */
import { valuesTerms } from "./valuesTransfer.js";

interface ValuesBlock {
  /** The text from `VALUES` to the closing brace. */
  start: number;
  end: number;
  variables: string[];
  /** One variable without parentheses: `VALUES ?a { x y }`. */
  single: boolean;
  /** The text between the braces, and where it starts. */
  body: string;
  bodyStart: number;
}

const BLOCK_HEAD = /VALUES\s*(?:[?$](\w+)|\(([^)]*)\))\s*\{/giu;
const ROW = /\(((?:[^()"']|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*)\)/gu;

/** The index of the brace that closes a VALUES block. Strings can hold one. */
function closingBrace(text: string, from: number): number {
  let quote: string | undefined;
  for (let index = from; index < text.length; index += 1) {
    const character = text[index]!;
    if (quote) {
      if (character === "\\") index += 1;
      else if (character === quote) quote = undefined;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "}") {
      return index;
    }
  }
  return -1;
}

function valuesBlocks(text: string): ValuesBlock[] {
  const blocks: ValuesBlock[] = [];
  for (const head of text.matchAll(BLOCK_HEAD)) {
    const bodyStart = head.index + head[0].length;
    const end = closingBrace(text, bodyStart);
    if (end < 0) continue;
    const single = head[1] !== undefined;
    const variables = single
      ? [head[1]!]
      : head[2]!
          .trim()
          .split(/\s+/u)
          .map((name) => name.replace(/^[?$]/u, ""));
    blocks.push({
      start: head.index,
      end: end + 1,
      variables,
      single,
      body: text.slice(bodyStart, end),
      bodyStart,
    });
  }
  return blocks;
}

function formatBlock(variables: readonly string[], rows: string[][]): string {
  if (variables.length === 1) {
    return `VALUES ?${variables[0]} { ${rows.map((row) => row[0]).join(" ")} }`;
  }
  const names = variables.map((name) => `?${name}`).join(" ");
  const body = rows.map((row) => `(${row.join(" ")})`).join(" ");
  return `VALUES (${names}) { ${body} }`;
}

function replaceRange(
  text: string,
  start: number,
  end: number,
  replacement: string,
): string {
  return `${text.slice(0, start)}${replacement}${text.slice(end)}`;
}

/**
 * Replaces the rows of the first VALUES block with these variables. Each row
 * holds one SPARQL term for each variable, for example `<urn:a>`.
 */
export function withValues(
  query: string,
  variables: readonly string[],
  rows: string[][],
): string {
  const block = valuesBlocks(query).find(
    (candidate) => candidate.variables.join(" ") === variables.join(" "),
  );
  if (!block) {
    throw new Error(
      `The query has no VALUES block for ${variables.map((name) => `?${name}`).join(" ")}.`,
    );
  }
  return replaceRange(
    query,
    block.start,
    block.end,
    formatBlock(variables, rows),
  );
}

/** Where the first row of a block is in the query, and its terms. */
function firstRow(
  block: ValuesBlock,
): { start: number; text: string } | undefined {
  if (block.single) return { start: block.bodyStart, text: block.body };
  const row = new RegExp(ROW).exec(block.body);
  if (!row) return undefined;
  return { start: block.bodyStart + row.index + 1, text: row[1]! };
}

/**
 * Sets the value of one variable in the first row of the first VALUES block
 * that names it. The other values and the layout of the query stay.
 */
export function withValue(
  query: string,
  variable: string,
  value: string,
): string {
  const block = valuesBlocks(query).find((candidate) =>
    candidate.variables.includes(variable),
  );
  const row = block ? firstRow(block) : undefined;
  const cell = block?.single ? 0 : (block?.variables.indexOf(variable) ?? -1);
  const terms = row ? valuesTerms(row.text) : [];
  if (!block || !row || cell < 0 || terms.length <= cell) {
    throw new Error(`The query has no VALUES row for ?${variable}.`);
  }
  let position = 0;
  for (let index = 0; index < cell; index += 1) {
    position = row.text.indexOf(terms[index]!, position) + terms[index]!.length;
  }
  const start = row.start + row.text.indexOf(terms[cell]!, position);
  return replaceRange(query, start, start + terms[cell]!.length, value);
}

/** Replaces each occurrence of a placeholder IRI with an IRI. */
export function withIri(
  query: string,
  placeholder: string,
  iri: string,
): string {
  return query.split(`<${placeholder}>`).join(`<${iri}>`);
}

/** An IRI as a SPARQL term. */
export function iriTerm(iri: string): string {
  return `<${iri}>`;
}
