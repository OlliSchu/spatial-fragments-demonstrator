/** Keeps the custom query of the evaluation panel in the browser storage. */
import type { CustomQueryStore } from "../../components/evaluation/evaluationPanel.js";

const CUSTOM_QUERY_KEY = "spatial-viewer.evaluation.custom-query";

export const customQueryStore: CustomQueryStore = {
  load(template) {
    try {
      return localStorage.getItem(CUSTOM_QUERY_KEY) ?? template;
    } catch {
      return template;
    }
  },
  save(text) {
    try {
      localStorage.setItem(CUSTOM_QUERY_KEY, text);
    } catch {
      // Storage can be blocked. The text then stays for this visit only.
    }
  },
};
