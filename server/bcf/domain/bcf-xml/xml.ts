/**
 * A small XML writer.
 *
 * The repo writes Turtle, TriG, and HTML by string templating with strict
 * escaping (`writeTurtle.ts`, `renderResourceHtml.ts`). BCF XML follows the same
 * approach, for the same reason: the output is small, fully known, and a
 * document-object library would add a dependency for no gain.
 *
 * BCF 3.0 puts every element in no namespace. There is no default namespace
 * declaration and no prefix anywhere in these documents.
 */

/** Escapes text content. `>` is escaped too, which is always permitted. */
export function escapeText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** Escapes an attribute value, which is always written in double quotes. */
export function escapeAttribute(value: string): string {
  return escapeText(value).replaceAll('"', "&quot;");
}

export type XmlAttributes = Readonly<Record<string, string | number | boolean>>;

function attributeList(attributes: XmlAttributes | undefined): string {
  if (!attributes) return "";
  return Object.entries(attributes)
    .map(([name, value]) => ` ${name}="${escapeAttribute(String(value))}"`)
    .join("");
}

/**
 * One node of the document tree.
 *
 * `children` and `text` are exclusive. An element carries either child elements
 * or a text value, which is all BCF needs.
 */
export interface XmlElement {
  name: string;
  attributes?: XmlAttributes;
  text?: string | number;
  children?: readonly XmlElement[];
}

export function element(
  name: string,
  attributes: XmlAttributes | undefined,
  children: ReadonlyArray<XmlElement | undefined>,
): XmlElement {
  return {
    name,
    ...(attributes ? { attributes } : {}),
    children: children.filter(
      (child): child is XmlElement => child !== undefined,
    ),
  };
}

/**
 * A text element, or nothing when the value is absent.
 *
 * Optional fields are omitted rather than written empty. That is the same
 * convention `responses.ts` documents for the JSON: an empty `<Description/>`
 * is a claim about the data, and a wrong one.
 */
export function textElement(
  name: string,
  value: string | number | undefined,
): XmlElement | undefined {
  if (value === undefined || value === "") return undefined;
  return { name, text: value };
}

function serializeElement(node: XmlElement, indent: string): string[] {
  const open = `${indent}<${node.name}${attributeList(node.attributes)}`;
  if (node.text !== undefined) {
    return [`${open}>${escapeText(String(node.text))}</${node.name}>`];
  }
  const children = node.children ?? [];
  if (children.length === 0) return [`${open}/>`];
  return [
    `${open}>`,
    ...children.flatMap((child) => serializeElement(child, `${indent}  `)),
    `${indent}</${node.name}>`,
  ];
}

/** Serializes a document, with the XML declaration BCF readers expect. */
export function serializeDocument(root: XmlElement): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    ...serializeElement(root, ""),
    "",
  ].join("\n");
}
