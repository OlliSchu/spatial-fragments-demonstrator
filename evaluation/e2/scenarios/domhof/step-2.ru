# E2 Domhof 6, step 2: the crack is placed on the plan of the DG.
#
# The placement on the drawing is exact, but the plan is the one of the
# storey above. In the building, the crack is 3.13 m too high, in the room
# volumespace-2-flur_2. The link to the room of step 1 ends.
#
# The runner applies this update to the oracle store, which has no
# provenance, and dumps the expected state after the step. The graph must
# give the same state at the time of the activity of the step.

PREFIX domhof: <http://localhost:4000/scene/>
PREFIX spot:   <https://w3id.org/spot#>

DELETE DATA {
  domhof:pointspace-damage-visit3-riss-treppenhaus spot:hasAppearance
      domhof:appearance_pointspace-damage-visit3-riss-treppenhaus_in_volumespace-1-flur_state-1 .
};
INSERT DATA {
  domhof:pointspace-damage-visit3-riss-treppenhaus spot:hasAppearance
      domhof:appearance_pointspace-damage-visit3-riss-treppenhaus_in_horizontalareaspace-domhof-6-entwurf-dg-umbau_2_state-2 .
}
