/**
 * The spatial-query menu a right click opens.
 *
 * Built per click rather than kept in the DOM, because what it offers depends
 * on what was clicked: a menu is a statement about one candidate and one hit
 * point, and an entry that cannot be answered is not shown at all (§5).
 */

export interface MenuAction {
  label: string;
  run: () => void;
  /** Shown greyed with the reason, rather than hidden, when stated. */
  disabledReason?: string;
}

export interface MenuSection {
  title: string;
  actions: MenuAction[];
}

/**
 * Places the menu inside the viewport, flipping it when it would overflow.
 *
 * The coordinates are viewport-relative, because the menu is a child of the
 * viewport section rather than of the document body — it has to be clipped by
 * the viewer, not float over the panels beside it.
 */
function place(
  menu: HTMLElement,
  host: HTMLElement,
  clientX: number,
  clientY: number,
): void {
  const bounds = host.getBoundingClientRect();
  const left = clientX - bounds.left;
  const top = clientY - bounds.top;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.hidden = false;

  // Measured only once it is on screen: a hidden element has no size.
  const menuBounds = menu.getBoundingClientRect();
  if (menuBounds.right > bounds.right) {
    menu.style.left = `${Math.max(left - menuBounds.width, 0)}px`;
  }
  if (menuBounds.bottom > bounds.bottom) {
    menu.style.top = `${Math.max(top - menuBounds.height, 0)}px`;
  }
}

export interface OpenMenuOptions {
  host: HTMLElement;
  menu: HTMLElement;
  clientX: number;
  clientY: number;
  sections: MenuSection[];
}

/**
 * Opens the menu and returns the function that closes it.
 *
 * Closing is bound here rather than by the caller so the listeners that
 * dismiss it — a click elsewhere, Escape, a wheel — are removed with the menu
 * itself and cannot outlive it (§17).
 */
export function openContextMenu(options: OpenMenuOptions): () => void {
  const { host, menu, sections } = options;
  menu.replaceChildren();

  const usable = sections.filter((section) => section.actions.length > 0);
  if (usable.length === 0) return () => undefined;

  for (const section of usable) {
    const group = document.createElement("div");
    group.className = "viewer-menu-group";
    const title = document.createElement("p");
    title.className = "viewer-menu-title";
    title.textContent = section.title;
    group.append(title);
    for (const action of section.actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "viewer-menu-item";
      button.textContent = action.label;
      if (action.disabledReason) {
        button.disabled = true;
        button.title = action.disabledReason;
      } else {
        button.addEventListener("click", () => {
          close();
          action.run();
        });
      }
      group.append(button);
    }
    menu.append(group);
  }

  place(menu, host, options.clientX, options.clientY);

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    menu.hidden = true;
    menu.replaceChildren();
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("wheel", close, true);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (!menu.contains(event.target as Node)) close();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    // Swallowed, so the same Escape does not also clear the query filter
    // behind the menu it was meant to dismiss.
    event.stopPropagation();
    close();
  };

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("wheel", close, true);

  // Focus the first action so the menu is reachable without a pointer.
  menu.querySelector<HTMLButtonElement>(".viewer-menu-item:enabled")?.focus();
  return close;
}
