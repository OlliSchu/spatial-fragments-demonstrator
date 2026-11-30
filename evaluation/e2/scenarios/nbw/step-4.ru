# E2 NBW, step 4: span 4 is refined from SPOT-AM to SPOT-SG.
#
# The span gets a SPOT-SG appearance with a matrix and a bounding box. The
# link to the SPOT-AM appearance ends. The SPOT-AM appearance and its mappings
# stay in the graph, as what SPOT-AM stated. The values come from commit 4
# of the mutation log data/nbw/mutations.trig.
#
# The runner applies this update to the oracle store, which has no
# provenance, and dumps the expected state after the step. The export must
# reach the same state at the time of the activity of the step.

PREFIX ex:      <http://localhost:4000/scene/>
PREFIX gom:     <https://w3id.org/gom#>
PREFIX spot:    <https://w3id.org/spot#>
PREFIX spot-sg: <https://w3id.org/spot/sg#>

DELETE DATA {
  ex:span-4 spot:hasAppearance ex:appearance_span-4_in_assetspace-nbw .
} ;

INSERT DATA {
  ex:span-4 spot:hasAppearance ex:appearance_span-4_in_assetspace-nbw_sg ;
      spot-sg:hasBoundingBox "[-28.328587,-8.916505,-11.479156,28.328587,8.916505,11.479156]"^^spot-sg:boundingBoxArray .

  ex:appearance_span-4_in_assetspace-nbw_sg a spot:AssetAppearance ;
      spot:appearsIn ex:assetspace-nbw ;
      gom:hasTransformationMatrix "[1,0,0,0,0,1,0,0,0,0,1,0,148.059952,0,0,1]"^^gom:columnMajorArray .
}
