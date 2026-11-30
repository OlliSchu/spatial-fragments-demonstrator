# E2 NBW: the base state of the oracle.
#
# The runner applies this update to the authored scene of the export, in a
# store of its own without provenance. It removes the SPOT-AM placement of
# spans 1 to 4: the link from each span to its appearance, the appearance, and
# its mappings. Step 0 adds them again. The boundary points of the axes of a
# span stay, because they belong to the span.

PREFIX ex:      <http://localhost:4000/scene/>
PREFIX spot:    <https://w3id.org/spot#>
PREFIX spot-am: <https://w3id.org/spot/am#>

DELETE { ?mapping ?mappingPredicate ?mappingValue }
WHERE {
  VALUES ?span { ex:span-1 ex:span-2 ex:span-3 ex:span-4 }
  ?span spot:hasAppearance ?appearance .
  ?appearance spot-am:hasAxisMapping|spot-am:hasBoundaryPointMapping ?mapping .
  ?mapping ?mappingPredicate ?mappingValue .
} ;

DELETE { ?appearance ?appearancePredicate ?appearanceValue }
WHERE {
  VALUES ?span { ex:span-1 ex:span-2 ex:span-3 ex:span-4 }
  ?span spot:hasAppearance ?appearance .
  ?appearance ?appearancePredicate ?appearanceValue .
} ;

DELETE { ?span spot:hasAppearance ?appearance }
WHERE {
  VALUES ?span { ex:span-1 ex:span-2 ex:span-3 ex:span-4 }
  ?span spot:hasAppearance ?appearance .
}
