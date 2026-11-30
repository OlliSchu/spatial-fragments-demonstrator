import { resolveGraphFileUrl } from "../../api/endpoints.js";
import { pageImage } from "../../api/pageImages.js";
import type { PageImage } from "../../domain/pageImage.js";
import { viewer } from "./state.js";

/** The page of the file of a space, for example the picture of a picture space. */
export function entityImage(entityId: string): PageImage | undefined {
  const entity = viewer.dataset?.scene.entities.get(entityId);
  return pageImage(
    resolveGraphFileUrl(entity?.geometryRef ?? ""),
    entity?.geometryMediaType,
  );
}
