# E2 NBW, step 0: all spans are placed with SPOT-AM.
#
# The SPOT-AM placement of spans 1 to 4 from the scene data/nbw/scene.ttl:
# the link from each span to its
# appearance, the appearance, and its axis and boundary point mappings.
# base.ru removes these statements from the base data.
#
# The runner applies this update to the oracle store, which has no
# provenance, and dumps the expected state after the step. The export must
# reach the same state at the time of the activity of the step.

PREFIX ex: <http://localhost:4000/scene/>
PREFIX spot: <https://w3id.org/spot#>
PREFIX spot-am: <https://w3id.org/spot/am#>
PREFIX reloc: <https://w3id.org/reloc#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>

INSERT DATA {
  ex:appearance_span-1_in_assetspace-nbw
      a spot:AssetAppearance ;
      spot-am:hasAxisMapping ex:appearance_span-1_in_assetspace-nbw_AM_X ;
      spot-am:hasAxisMapping ex:appearance_span-1_in_assetspace-nbw_AM_Y ;
      spot-am:hasAxisMapping ex:appearance_span-1_in_assetspace-nbw_AM_Z ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-1_in_assetspace-nbw_BPM_X_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-1_in_assetspace-nbw_BPM_X_Min ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-1_in_assetspace-nbw_BPM_Y_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-1_in_assetspace-nbw_BPM_Y_Min ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-1_in_assetspace-nbw_BPM_Z_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-1_in_assetspace-nbw_BPM_Z_Min ;
      spot:appearsIn ex:assetspace-nbw .

  ex:appearance_span-1_in_assetspace-nbw_AM_X
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-1_x_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_x_axis .

  ex:appearance_span-1_in_assetspace-nbw_AM_Y
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-1_y_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_y_axis .

  ex:appearance_span-1_in_assetspace-nbw_AM_Z
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-1_z_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_z_axis .

  ex:appearance_span-1_in_assetspace-nbw_BPM_X_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetFront ex:span-2 ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-1_x_max_boundary_point .

  ex:appearance_span-1_in_assetspace-nbw_BPM_X_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetFront ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-1_x_min_boundary_point .

  ex:appearance_span-1_in_assetspace-nbw_BPM_Y_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetLeft ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-1_y_max_boundary_point .

  ex:appearance_span-1_in_assetspace-nbw_BPM_Y_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetRight ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-1_y_min_boundary_point .

  ex:appearance_span-1_in_assetspace-nbw_BPM_Z_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetTop ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-1_z_max_boundary_point .

  ex:appearance_span-1_in_assetspace-nbw_BPM_Z_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetBottom ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-1_z_min_boundary_point .

  ex:appearance_span-2_in_assetspace-nbw
      a spot:AssetAppearance ;
      spot-am:hasAxisMapping ex:appearance_span-2_in_assetspace-nbw_AM_X ;
      spot-am:hasAxisMapping ex:appearance_span-2_in_assetspace-nbw_AM_Y ;
      spot-am:hasAxisMapping ex:appearance_span-2_in_assetspace-nbw_AM_Z ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-2_in_assetspace-nbw_BPM_X_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-2_in_assetspace-nbw_BPM_X_Min ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-2_in_assetspace-nbw_BPM_Y_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-2_in_assetspace-nbw_BPM_Y_Min ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-2_in_assetspace-nbw_BPM_Z_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-2_in_assetspace-nbw_BPM_Z_Min ;
      spot:appearsIn ex:assetspace-nbw .

  ex:appearance_span-2_in_assetspace-nbw_AM_X
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-2_x_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_x_axis .

  ex:appearance_span-2_in_assetspace-nbw_AM_Y
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-2_y_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_y_axis .

  ex:appearance_span-2_in_assetspace-nbw_AM_Z
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-2_z_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_z_axis .

  ex:appearance_span-2_in_assetspace-nbw_BPM_X_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetFront ex:span-3 ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-2_x_max_boundary_point .

  ex:appearance_span-2_in_assetspace-nbw_BPM_X_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetRear ex:span-1 ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-2_x_min_boundary_point .

  ex:appearance_span-2_in_assetspace-nbw_BPM_Y_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetLeft ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-2_y_max_boundary_point .

  ex:appearance_span-2_in_assetspace-nbw_BPM_Y_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetRight ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-2_y_min_boundary_point .

  ex:appearance_span-2_in_assetspace-nbw_BPM_Z_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetTop ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-2_z_max_boundary_point .

  ex:appearance_span-2_in_assetspace-nbw_BPM_Z_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetBottom ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-2_z_min_boundary_point .

  ex:appearance_span-3_in_assetspace-nbw
      a spot:AssetAppearance ;
      spot-am:hasAxisMapping ex:appearance_span-3_in_assetspace-nbw_AM_X ;
      spot-am:hasAxisMapping ex:appearance_span-3_in_assetspace-nbw_AM_Y ;
      spot-am:hasAxisMapping ex:appearance_span-3_in_assetspace-nbw_AM_Z ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-3_in_assetspace-nbw_BPM_X_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-3_in_assetspace-nbw_BPM_X_Min ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-3_in_assetspace-nbw_BPM_Y_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-3_in_assetspace-nbw_BPM_Y_Min ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-3_in_assetspace-nbw_BPM_Z_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-3_in_assetspace-nbw_BPM_Z_Min ;
      spot:appearsIn ex:assetspace-nbw .

  ex:appearance_span-3_in_assetspace-nbw_AM_X
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-3_x_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_x_axis .

  ex:appearance_span-3_in_assetspace-nbw_AM_Y
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-3_y_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_y_axis .

  ex:appearance_span-3_in_assetspace-nbw_AM_Z
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-3_z_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_z_axis .

  ex:appearance_span-3_in_assetspace-nbw_BPM_X_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetFront ex:span-4 ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-3_x_max_boundary_point .

  ex:appearance_span-3_in_assetspace-nbw_BPM_X_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetRear ex:span-2 ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-3_x_min_boundary_point .

  ex:appearance_span-3_in_assetspace-nbw_BPM_Y_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetLeft ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-3_y_max_boundary_point .

  ex:appearance_span-3_in_assetspace-nbw_BPM_Y_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetRight ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-3_y_min_boundary_point .

  ex:appearance_span-3_in_assetspace-nbw_BPM_Z_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetTop ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-3_z_max_boundary_point .

  ex:appearance_span-3_in_assetspace-nbw_BPM_Z_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetBottom ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-3_z_min_boundary_point .

  ex:appearance_span-4_in_assetspace-nbw
      a spot:AssetAppearance ;
      spot-am:hasAxisMapping ex:appearance_span-4_in_assetspace-nbw_AM_X ;
      spot-am:hasAxisMapping ex:appearance_span-4_in_assetspace-nbw_AM_Y ;
      spot-am:hasAxisMapping ex:appearance_span-4_in_assetspace-nbw_AM_Z ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-4_in_assetspace-nbw_BPM_X_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-4_in_assetspace-nbw_BPM_X_Min ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-4_in_assetspace-nbw_BPM_Y_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-4_in_assetspace-nbw_BPM_Y_Min ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-4_in_assetspace-nbw_BPM_Z_Max ;
      spot-am:hasBoundaryPointMapping ex:appearance_span-4_in_assetspace-nbw_BPM_Z_Min ;
      spot:appearsIn ex:assetspace-nbw .

  ex:appearance_span-4_in_assetspace-nbw_AM_X
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-4_x_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_x_axis .

  ex:appearance_span-4_in_assetspace-nbw_AM_Y
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-4_y_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_y_axis .

  ex:appearance_span-4_in_assetspace-nbw_AM_Z
      a spot-am:AxisMapping ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasAxisRelationType spot-am:Codirectional ;
      spot-am:hasSourceAxis ex:span-4_z_axis ;
      spot-am:hasTargetAxis ex:assetspace-nbw_z_axis .

  ex:appearance_span-4_in_assetspace-nbw_BPM_X_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetRear ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-4_x_max_boundary_point .

  ex:appearance_span-4_in_assetspace-nbw_BPM_X_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetRear ex:span-3 ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-4_x_min_boundary_point .

  ex:appearance_span-4_in_assetspace-nbw_BPM_Y_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetLeft ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-4_y_max_boundary_point .

  ex:appearance_span-4_in_assetspace-nbw_BPM_Y_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetRight ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-4_y_min_boundary_point .

  ex:appearance_span-4_in_assetspace-nbw_BPM_Z_Max
      a spot-am:BoundaryPointMapping ;
      reloc:meetTop ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-4_z_max_boundary_point .

  ex:appearance_span-4_in_assetspace-nbw_BPM_Z_Min
      a spot-am:BoundaryPointMapping ;
      reloc:meetBottom ex:assetspace-nbw ;
      spot-am:hasAccuracy spot-am:Exact ;
      spot-am:hasSourcePoint ex:span-4_z_min_boundary_point .

  ex:span-1
      spot:hasAppearance ex:appearance_span-1_in_assetspace-nbw .

  ex:span-2
      spot:hasAppearance ex:appearance_span-2_in_assetspace-nbw .

  ex:span-3
      spot:hasAppearance ex:appearance_span-3_in_assetspace-nbw .

  ex:span-4
      spot:hasAppearance ex:appearance_span-4_in_assetspace-nbw .
}
