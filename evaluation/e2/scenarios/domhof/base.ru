# E2 Domhof 6: the base state of the oracle.
#
# The runner applies this update to the authored scene of the graph, in a
# store of its own without provenance. It removes the current placement of
# the crack in the staircase: the link to its appearance on the plan of the
# OG, and that appearance. Step 3 adds them again.
#
# The scene keeps the two earlier appearances of the crack, without a link.
# Steps 1 and 2 link the crack to them, one after the other.

PREFIX domhof: <http://localhost:4000/scene/>
PREFIX spot:   <https://w3id.org/spot#>

DELETE { ?space spot:hasAppearance ?appearance . ?appearance ?p ?o }
WHERE {
  VALUES (?space ?appearance) {
    (domhof:pointspace-damage-visit3-riss-treppenhaus
     domhof:appearance_pointspace-damage-visit3-riss-treppenhaus_in_horizontalareaspace-domhof-6-entwurf-og-umbau_2)
  }
  ?space spot:hasAppearance ?appearance .
  ?appearance ?p ?o .
}
