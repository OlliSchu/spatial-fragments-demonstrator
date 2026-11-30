import { readFileSync } from "node:fs";

import type { BcfUpdateTemplates } from "../domain/updateCommands.js";

const QUERY_DIRECTORY = new URL(
  "../../../semantic/queries/bcf-write/",
  import.meta.url,
);

export function loadBcfUpdateTemplates(): BcfUpdateTemplates {
  return {
    insertData: readFileSync(
      new URL("insert-data.ru", QUERY_DIRECTORY),
      "utf8",
    ),
    replaceValues: readFileSync(
      new URL("replace-values.ru", QUERY_DIRECTORY),
      "utf8",
    ),
    deleteValues: readFileSync(
      new URL("delete-values.ru", QUERY_DIRECTORY),
      "utf8",
    ),
  };
}
