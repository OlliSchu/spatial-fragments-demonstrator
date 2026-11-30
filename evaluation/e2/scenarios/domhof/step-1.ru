# E2 Domhof 6, step 1: the site visit puts the crack in the corridor of the OG.
#
# The crack is placed with SPOT-AM only: each boundary point is
# reloc:containedIn the room volumespace-1-flur. The appearance has no matrix.
#
# The runner applies this update to the oracle store, which has no
# provenance, and dumps the expected state after the step. The graph must
# give the same state at the time of the activity of the step.

PREFIX domhof: <http://localhost:4000/scene/>
PREFIX spot:   <https://w3id.org/spot#>

INSERT DATA {
  domhof:pointspace-damage-visit3-riss-treppenhaus spot:hasAppearance
      domhof:appearance_pointspace-damage-visit3-riss-treppenhaus_in_volumespace-1-flur_state-1 .
}
