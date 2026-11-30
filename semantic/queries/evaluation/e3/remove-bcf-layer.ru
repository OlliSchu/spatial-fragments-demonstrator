# E3: removes the bcfOWL layer from a copy of the graph.
#
# The E3 test applies this update to its own Oxigraph store, never to the
# graph gateway. Provenance in the graph stays append-only.
#
# The bcfOWL layer is:
#
#   1. every triple whose subject or object is a BCF resource, that is, a
#      resource with an rdf:type in the bcfOWL namespace;
#   2. every triple with a bcfOWL term as predicate or object;
#   3. every reifier whose triple term has a bcfOWL term, or a BCF resource
#      as subject or object, with all triples of this reifier;
#   4. every activity that generated or invalidated only statements and
#      resources of the layer, with all triples of this activity.
#
# The operations run in this order, because operations 1 and 2 read the
# rdf:type triples that operation 3 removes. Agents, SKOS concept schemes,
# and the resources of SOSA and SPOT stay, also when only the layer referred
# to them.
#
# The query assumes that the graph is in the default graph.

PREFIX prov: <http://www.w3.org/ns/prov#>
PREFIX rdf:  <http://www.w3.org/1999/02/22-rdf-syntax-ns#>

# 1. Activities of the layer only (rule 4).
DELETE { ?activity ?p ?o }
WHERE {
  { ?reifier prov:wasGeneratedBy ?activity }
  UNION
  { ?reifier prov:wasInvalidatedBy ?activity }
  ?reifier rdf:reifies <<( ?ts ?tp ?to )>> .
  FILTER (
    STRSTARTS(STR(?tp), "https://w3id.org/bcfOWL#")
    || (isIRI(?to) && STRSTARTS(STR(?to), "https://w3id.org/bcfOWL#"))
    || EXISTS { ?ts a ?subjectClass . FILTER STRSTARTS(STR(?subjectClass), "https://w3id.org/bcfOWL#") }
    || EXISTS { ?to a ?objectClass . FILTER STRSTARTS(STR(?objectClass), "https://w3id.org/bcfOWL#") }
  )
  # The activity also made something outside the layer: keep it.
  FILTER NOT EXISTS {
    { ?other prov:wasGeneratedBy ?activity }
    UNION
    { ?other prov:wasInvalidatedBy ?activity }
    FILTER NOT EXISTS {
      ?other a ?otherClass .
      FILTER STRSTARTS(STR(?otherClass), "https://w3id.org/bcfOWL#")
    }
    FILTER NOT EXISTS {
      ?other rdf:reifies <<( ?os ?op ?oo )>> .
      FILTER (
        STRSTARTS(STR(?op), "https://w3id.org/bcfOWL#")
        || (isIRI(?oo) && STRSTARTS(STR(?oo), "https://w3id.org/bcfOWL#"))
        || EXISTS { ?os a ?osClass . FILTER STRSTARTS(STR(?osClass), "https://w3id.org/bcfOWL#") }
        || EXISTS { ?oo a ?ooClass . FILTER STRSTARTS(STR(?ooClass), "https://w3id.org/bcfOWL#") }
      )
    }
  }
  ?activity ?p ?o .
} ;

# 2. Reifiers of the layer (rule 3).
DELETE { ?reifier ?p ?o }
WHERE {
  ?reifier rdf:reifies <<( ?ts ?tp ?to )>> .
  FILTER (
    STRSTARTS(STR(?tp), "https://w3id.org/bcfOWL#")
    || (isIRI(?to) && STRSTARTS(STR(?to), "https://w3id.org/bcfOWL#"))
    || EXISTS { ?ts a ?subjectClass . FILTER STRSTARTS(STR(?subjectClass), "https://w3id.org/bcfOWL#") }
    || EXISTS { ?to a ?objectClass . FILTER STRSTARTS(STR(?objectClass), "https://w3id.org/bcfOWL#") }
  )
  ?reifier ?p ?o .
} ;

# 3. Triples of BCF resources (rule 1).
DELETE { ?s ?p ?o }
WHERE {
  ?s ?p ?o .
  { ?s a ?class } UNION { ?o a ?class }
  FILTER STRSTARTS(STR(?class), "https://w3id.org/bcfOWL#")
} ;

# 4. The other triples with a bcfOWL term (rule 2).
DELETE { ?s ?p ?o }
WHERE {
  ?s ?p ?o .
  FILTER (
    STRSTARTS(STR(?p), "https://w3id.org/bcfOWL#")
    || (isIRI(?o) && STRSTARTS(STR(?o), "https://w3id.org/bcfOWL#"))
  )
}
