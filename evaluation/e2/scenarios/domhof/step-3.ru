# E2 Domhof 6, step 3: the crack is moved one storey down, onto the plan of the OG.
#
# This is the placement of the scene. The crack is again in the corridor of
# the OG, as the site visit said. The link to the plan of the DG ends.
#
# The runner applies this update to the oracle store, which has no
# provenance, and dumps the expected state after the step. The graph must
# give the same state at the time of the activity of the step.

PREFIX domhof: <http://localhost:4000/scene/>
PREFIX gom:    <https://w3id.org/gom#>
PREFIX spot:   <https://w3id.org/spot#>

DELETE DATA {
  domhof:pointspace-damage-visit3-riss-treppenhaus spot:hasAppearance
      domhof:appearance_pointspace-damage-visit3-riss-treppenhaus_in_horizontalareaspace-domhof-6-entwurf-dg-umbau_2_state-2 .
};
INSERT DATA {
  domhof:pointspace-damage-visit3-riss-treppenhaus spot:hasAppearance
      domhof:appearance_pointspace-damage-visit3-riss-treppenhaus_in_horizontalareaspace-domhof-6-entwurf-og-umbau_2 .

  domhof:appearance_pointspace-damage-visit3-riss-treppenhaus_in_horizontalareaspace-domhof-6-entwurf-og-umbau_2
      a spot:EntityAppearance ;
      spot:appearsIn domhof:horizontalareaspace-domhof-6-entwurf-og-umbau_2 ;
      gom:hasTransformationMatrix "[34.781189,0.53379,-0.000029,0,-0.53379,34.781189,-0.000044,0,0.000028,0.000045,34.78529,0,85.014648,14.932351,41.742313,1]"^^gom:columnMajorArray .
}
