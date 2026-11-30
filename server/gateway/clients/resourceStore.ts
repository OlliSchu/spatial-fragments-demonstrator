import { namedNode, type Store } from "oxigraph";

import {
  describeResource,
  indexTripleTerms,
} from "../domain/describeResource.js";

export function createResourceStore(store: Store) {
  const tripleTerms = indexTripleTerms(store);
  return {
    describe: (iri: string) => describeResource(store, iri, tripleTerms),
    statementsOf: (iri: string) =>
      store.match(namedNode(iri), null, null, null),
  };
}
