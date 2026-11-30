/**
 * The image of the selected result row, and the same image at full size over
 * the whole viewer. The caller puts the preview over the viewport, where there
 * is room for it beside the scene, and the results keep their height.
 */
import { make } from "../../lib/dom.js";
import { showPageImage, type PageImage } from "../pageImage.js";

export interface PicturePreview {
  preview: HTMLElement;
  /** Add it to the panel. It opens over the whole viewer. */
  lightbox: HTMLDialogElement;
  show(image: PageImage, label: string): void;
  hide(): void;
}

function previewCloseButton(): HTMLButtonElement {
  const close = make("button", "evaluation-preview-close", "✕");
  close.type = "button";
  close.title = "Close the image";
  close.setAttribute("aria-label", "Close the image");
  return close;
}

export function createPicturePreview(): PicturePreview {
  const preview = make("figure", "evaluation-preview");
  preview.hidden = true;
  const image = make("img");
  image.decoding = "async";
  const open = make("button", "evaluation-preview-open");
  open.type = "button";
  open.title = "Show the image at full size";
  open.append(image);
  const caption = make("figcaption");
  const label = make("span");
  const close = previewCloseButton();
  caption.append(label, close);
  preview.append(open, caption);

  const lightbox = make("dialog", "evaluation-lightbox");
  const lightboxImage = make("img");
  lightboxImage.decoding = "async";
  const lightboxCaption = make("p", "evaluation-lightbox-caption");
  lightbox.append(lightboxImage, lightboxCaption);
  lightbox.addEventListener("click", () => lightbox.close());

  const hide = (): void => {
    preview.hidden = true;
    image.removeAttribute("src");
  };
  close.addEventListener("click", hide);
  open.addEventListener("click", () => {
    if (!image.src) return;
    lightboxImage.src = image.src;
    lightboxImage.alt = image.alt;
    lightboxCaption.textContent = `${label.textContent ?? ""} · Click or press Esc to close`;
    lightbox.showModal();
  });

  return {
    preview,
    lightbox,
    show(pageImage, text) {
      image.alt = `Image of ${text}`;
      label.textContent = text;
      showPageImage(image, pageImage);
      preview.hidden = false;
    },
    hide,
  };
}
