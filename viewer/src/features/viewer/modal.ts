import { modal, modalBody } from "./layout.js";

/**
 * Shows one form in the modal dialog.
 *
 * The dialog owns nothing but the nodes it is handed, so closing it always
 * leaves the BCF panel exactly as the user left it.
 */
export function openModal(title: string, ...content: HTMLElement[]): void {
  modalBody.replaceChildren();
  const heading = document.createElement("div");
  heading.className = "modal-heading";
  const label = document.createElement("h3");
  label.textContent = title;
  const close = document.createElement("button");
  close.className = "modal-close";
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  // An icon-only control needs the name on hover as well as to a screen
  // reader: `aria-label` alone leaves a sighted pointer user guessing.
  close.title = "Close";
  close.textContent = "✕";
  close.addEventListener("click", () => closeModal());
  heading.append(label, close);
  modalBody.append(heading, ...content);
  modal.showModal();
}

export function closeModal(): void {
  if (modal.open) modal.close();
  modalBody.replaceChildren();
}
