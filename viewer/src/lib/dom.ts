/** Creates DOM elements. */

/** An element with an optional class name and text. */
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A button of type `button`, so that it never submits a form. */
export function button(text: string, title?: string): HTMLButtonElement {
  const node = make("button", undefined, text);
  node.type = "button";
  if (title) node.title = title;
  return node;
}
