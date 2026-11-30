/**
 * One value of a STEP (ISO 10303-21) instance. The reader keeps only what
 * the geometry needs: references, numbers, strings, enumerations, lists, and
 * the two kinds of empty value.
 */
export type StepValue =
  | { kind: "ref"; id: number }
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "enum"; value: string }
  | { kind: "list"; items: StepValue[] }
  /** A typed value such as `IFCLABEL('x')`. */
  | { kind: "typed"; type: string; value: StepValue }
  /** `$`: not set. */
  | { kind: "null" }
  /** `*`: derived by the schema. */
  | { kind: "derived" };

export interface StepEntity {
  id: number;
  /** The entity type in upper case, for example `IFCWALL`. */
  type: string;
  args: StepValue[];
}

/**
 * Reads the DATA section of a STEP file into entities by instance number.
 *
 * A hand-written reader instead of a grammar library: the format is small,
 * and the reader only has to be right for the files that IFC exporters
 * write. It does not validate against the schema.
 */
export function parseStep(text: string): Map<number, StepEntity> {
  const entities = new Map<number, StepEntity>();
  const start = text.indexOf("DATA;");
  if (start === -1) {
    throw new Error("The file has no DATA section, so it is not STEP.");
  }
  let position = start + "DATA;".length;
  const length = text.length;

  const skipSpace = (): void => {
    for (;;) {
      while (position < length && /\s/u.test(text[position]!)) position += 1;
      // Comments are legal between tokens.
      if (text.startsWith("/*", position)) {
        const end = text.indexOf("*/", position + 2);
        position = end === -1 ? length : end + 2;
        continue;
      }
      return;
    }
  };

  const readValue = (): StepValue => {
    skipSpace();
    const char = text[position];
    if (char === "#") {
      position += 1;
      const begin = position;
      while (/\d/u.test(text[position] ?? "")) position += 1;
      return { kind: "ref", id: Number(text.slice(begin, position)) };
    }
    if (char === "'") {
      position += 1;
      let value = "";
      for (;;) {
        const end = text.indexOf("'", position);
        if (end === -1)
          throw new Error("A string in the STEP file never ends.");
        value += text.slice(position, end);
        position = end + 1;
        // Two quotes stand for one quote inside the string.
        if (text[position] === "'") {
          value += "'";
          position += 1;
          continue;
        }
        return { kind: "string", value };
      }
    }
    if (char === "(") {
      position += 1;
      const items: StepValue[] = [];
      skipSpace();
      if (text[position] === ")") {
        position += 1;
        return { kind: "list", items };
      }
      for (;;) {
        items.push(readValue());
        skipSpace();
        const next = text[position];
        position += 1;
        if (next === ")") return { kind: "list", items };
        if (next !== ",") {
          throw new Error(
            `Expected "," or ")" in a STEP list, found "${next}".`,
          );
        }
      }
    }
    if (char === "$") {
      position += 1;
      return { kind: "null" };
    }
    if (char === "*") {
      position += 1;
      return { kind: "derived" };
    }
    if (char === ".") {
      const end = text.indexOf(".", position + 1);
      const value = text.slice(position + 1, end);
      position = end + 1;
      return { kind: "enum", value };
    }
    if (char === '"') {
      // A binary value. The geometry never needs one, so it is kept as text.
      const end = text.indexOf('"', position + 1);
      const value = text.slice(position + 1, end);
      position = end + 1;
      return { kind: "string", value };
    }
    if (/[A-Za-z]/u.test(char ?? "")) {
      const begin = position;
      while (/[A-Za-z0-9_]/u.test(text[position] ?? "")) position += 1;
      const type = text.slice(begin, position).toUpperCase();
      skipSpace();
      if (text[position] !== "(") {
        throw new Error(`Expected "(" after the typed value ${type}.`);
      }
      position += 1;
      const value = readValue();
      skipSpace();
      position += 1; // ")"
      return { kind: "typed", type, value };
    }
    const begin = position;
    while (/[-+0-9.Ee]/u.test(text[position] ?? "")) position += 1;
    if (position === begin) {
      throw new Error(`Unexpected "${char}" in the STEP file.`);
    }
    return { kind: "number", value: Number(text.slice(begin, position)) };
  };

  for (;;) {
    skipSpace();
    if (position >= length || text.startsWith("ENDSEC", position)) break;
    if (text[position] !== "#") {
      throw new Error(`Expected an instance at offset ${position}.`);
    }
    position += 1;
    const begin = position;
    while (/\d/u.test(text[position] ?? "")) position += 1;
    const id = Number(text.slice(begin, position));
    skipSpace();
    position += 1; // "="
    skipSpace();
    const typeBegin = position;
    while (/[A-Za-z0-9_]/u.test(text[position] ?? "")) position += 1;
    const type = text.slice(typeBegin, position).toUpperCase();
    const args = readValue();
    if (args.kind !== "list") {
      throw new Error(`The instance #${id} has no argument list.`);
    }
    skipSpace();
    position += 1; // ";"
    entities.set(id, { id, type, args: args.items });
  }
  return entities;
}
