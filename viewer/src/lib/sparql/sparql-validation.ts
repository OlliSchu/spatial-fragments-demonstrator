import { Parser } from "@traqula/parser-sparql-1-2";

export type SparqlSyntaxIssue = {
  message: string;
  found?: string;
  offset?: number;
};

const parser = new Parser();

function quoted(token: string) {
  return `“${token}”`;
}

function syntaxIssue(error: unknown): SparqlSyntaxIssue {
  const raw = error instanceof Error ? error.message : String(error);
  const character = raw.match(
    /unexpected character:\s*->([\s\S]*?)<-\s*at offset:\s*(\d+)/i,
  );
  if (character) {
    const found = character[1] ?? "";
    return {
      message: `Unexpected character ${quoted(found)}.`,
      found,
      offset: Number(character[2] ?? 0),
    };
  }

  const compact = raw.match(
    /Expecting -->\s*([\s\S]*?)\s*<-- but found -->\s*'([\s\S]*?)'\s*<--/i,
  );
  if (compact) {
    const expected = (compact[1] ?? "valid syntax").trim();
    const found = compact[2] ?? "";
    if (!found) {
      return {
        message: `Unexpected end of query. Expected ${quoted(expected)}.`,
      };
    }
    if (
      expected === "}" &&
      /^(?:[?$]|<|_:[^\s]*|[A-Za-z][\w-]*:)/.test(found)
    ) {
      return {
        message: `Expected “.”, “;”, or “,” before ${quoted(found)}.`,
        found,
      };
    }
    return {
      message: `Unexpected ${quoted(found)}. Expected ${quoted(expected)}.`,
      found,
    };
  }

  const foundMatch = raw.match(/but found:\s*'([^']*)'/i);
  if (foundMatch) {
    const found = foundMatch[1];
    if (!found)
      return {
        message:
          "Unexpected end of query. The SPARQL expression is incomplete.",
      };
    if (found === "}") {
      return {
        message: `Unexpected ${quoted(found)}. The preceding SPARQL expression is incomplete.`,
        found,
      };
    }
    if (/^WHERE$/i.test(found) && /\[(?:\*|Var1|Var2)\]/.test(raw)) {
      return {
        message: `Unexpected ${quoted(found)}. Expected “*” or a result variable after SELECT.`,
        found,
      };
    }
    return {
      message: `Unexpected ${quoted(found)}. Check the syntax immediately before this token.`,
      found,
    };
  }

  return { message: "Invalid SPARQL 1.2 syntax. Check the highlighted token." };
}

export function validateSparqlSyntax(
  query: string,
): SparqlSyntaxIssue | undefined {
  if (!query.trim()) return undefined;
  try {
    parser.parse(query);
    return undefined;
  } catch (error) {
    return syntaxIssue(error);
  }
}
