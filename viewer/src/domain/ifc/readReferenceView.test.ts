import assert from "node:assert/strict";
import test from "node:test";

import { parseStep, readReferenceView } from "./index.js";

// A wall placed 1000 mm along X and turned 90° about Z, an opening that is not
// drawn, a glass pane as a mapped item 5000 mm up with a hole in it, and a
// slab with an extrusion that a Reference View reader does not draw.
const ifc = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('p',$,'Project',$,$,$,$,(#3),#4);
#3=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,0.01,#5,$);
#4=IFCUNITASSIGNMENT((#6));
#5=IFCAXIS2PLACEMENT3D(#7,$,$);
#6=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#7=IFCCARTESIANPOINT((0.,0.,0.));
/* the wall */
#10=IFCWALL('w',$,'Wall',$,$,#11,#12,$,$);
#11=IFCLOCALPLACEMENT($,#13);
#13=IFCAXIS2PLACEMENT3D(#14,#15,#16);
#14=IFCCARTESIANPOINT((1000.,0.,0.));
#15=IFCDIRECTION((0.,0.,1.));
#16=IFCDIRECTION((0.,1.,0.));
#12=IFCPRODUCTDEFINITIONSHAPE($,$,(#17,#21));
#17=IFCSHAPEREPRESENTATION(#3,'Body','Tessellation',(#18));
#18=IFCPOLYGONALFACESET(#19,.T.,(#20),$);
#19=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(2000.,0.,0.),(2000.,1000.,0.),(0.,1000.,0.)),$);
#20=IFCINDEXEDPOLYGONALFACE((1,2,3,4));
#21=IFCSHAPEREPRESENTATION(#3,'Axis','Curve2D',(#22));
#22=IFCPOLYLINE((#7,#14));
#30=IFCSTYLEDITEM(#18,(#31),'It''s red');
#31=IFCSURFACESTYLE('Red',.BOTH.,(#32));
#32=IFCSURFACESTYLERENDERING(#33,0.,$,$,$,$,IFCNORMALISEDRATIOMEASURE(0.5),$,.NOTDEFINED.);
#33=IFCCOLOURRGB($,1.,0.,0.);
/* the opening */
#40=IFCOPENINGELEMENT('o',$,$,$,$,#11,#41,$,$);
#41=IFCPRODUCTDEFINITIONSHAPE($,$,(#17));
/* the glass pane */
#50=IFCWINDOW('win',$,$,$,$,$,#51,$,$,$,$,$,$);
#51=IFCPRODUCTDEFINITIONSHAPE($,$,(#52));
#52=IFCSHAPEREPRESENTATION(#3,'Body','MappedRepresentation',(#53));
#53=IFCMAPPEDITEM(#54,#55);
#54=IFCREPRESENTATIONMAP(#5,#56);
#55=IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,#57,$,$);
#57=IFCCARTESIANPOINT((0.,0.,5000.));
#56=IFCSHAPEREPRESENTATION(#3,'Body','Tessellation',(#58));
#58=IFCPOLYGONALFACESET(#59,.T.,(#60),$);
#59=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(3000.,0.,0.),(3000.,3000.,0.),(0.,3000.,0.),(1000.,1000.,0.),(2000.,1000.,0.),(2000.,2000.,0.),(1000.,2000.,0.)),$);
#60=IFCINDEXEDPOLYGONALFACEWITHVOIDS((1,2,3,4),((5,6,7,8)));
#61=IFCSTYLEDITEM(#58,(#62),$);
#62=IFCSURFACESTYLE('Glass',.BOTH.,(#63));
#63=IFCSURFACESTYLESHADING(#64,0.6);
#64=IFCCOLOURRGB($,0.,0.,1.);
/* a roof whose representation leaves the identifier unset */
#80=IFCROOF('r',$,$,$,$,#11,#81,$,$);
#81=IFCPRODUCTDEFINITIONSHAPE($,$,(#82,#84));
#82=IFCSHAPEREPRESENTATION(#3,$,'Tessellation',(#18));
#84=IFCSHAPEREPRESENTATION(#3,'FootPrint','Tessellation',(#18));
/* a face set whose points all coincide, placed far away */
#90=IFCBEAM('b',$,$,$,$,#11,#91,$,$);
#91=IFCPRODUCTDEFINITIONSHAPE($,$,(#92));
#92=IFCSHAPEREPRESENTATION(#3,'Body','Tessellation',(#93));
#93=IFCPOLYGONALFACESET(#94,$,(#95),$);
#94=IFCCARTESIANPOINTLIST3D(((-9000.,-9000.,-9000.),(-9000.,-9000.,-9000.),(-9000.,-9000.,-9000.)),$);
#95=IFCINDEXEDPOLYGONALFACE((1,2,3));
/* the slab */
#70=IFCSLAB('s',$,$,$,$,#11,#71,$,$);
#71=IFCPRODUCTDEFINITIONSHAPE($,$,(#72));
#72=IFCSHAPEREPRESENTATION(#3,'Body','SweptSolid',(#73));
#73=IFCEXTRUDEDAREASOLID($,$,$,1.);
ENDSEC;
END-ISO-10303-21;
`;

function triangles(
  mesh: ReturnType<typeof readReferenceView>,
  from: number,
  to: number,
) {
  const result: number[][][] = [];
  for (let index = from; index < to; index += 3) {
    result.push(
      [0, 1, 2].map((corner) => {
        const vertex = mesh.indices[index + corner]!;
        return [0, 1, 2].map((axis) => mesh.positions[vertex * 3 + axis]!);
      }),
    );
  }
  return result;
}

function area([a, b, c]: number[][]): number {
  const u = [b![0]! - a![0]!, b![1]! - a![1]!, b![2]! - a![2]!];
  const v = [c![0]! - a![0]!, c![1]! - a![1]!, c![2]! - a![2]!];
  return (
    Math.hypot(
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ) / 2
  );
}

test("parses references, strings, enumerations, typed values, and comments", () => {
  const entities = parseStep(ifc);
  assert.equal(entities.get(30)?.args[2]?.kind, "string");
  assert.deepEqual(entities.get(30)?.args[2], {
    kind: "string",
    value: "It's red",
  });
  assert.deepEqual(entities.get(6)?.args[2], { kind: "enum", value: "MILLI" });
  assert.deepEqual(entities.get(32)?.args[6], {
    kind: "typed",
    type: "IFCNORMALISEDRATIOMEASURE",
    value: { kind: "number", value: 0.5 },
  });
  assert.equal(entities.get(73)?.type, "IFCEXTRUDEDAREASOLID");
});

test("places the body with its local placement and converts millimetres", () => {
  const mesh = readReferenceView(ifc);
  assert.equal(mesh.metresPerUnit, 0.001);
  // The wall turned 90° about Z: local X runs along world Y.
  const wall = triangles(mesh, 0, mesh.opaqueIndexCount).flat();
  const corners = new Set(
    wall.map((point) =>
      point.map((v) => Math.round(v * 1000) / 1000).join(","),
    ),
  );
  assert.deepEqual([...corners].sort(), ["0,0,0", "0,2,0", "1,0,0", "1,2,0"]);
  assert.deepEqual(mesh.bounds.min, [0, 0, 0]);
  assert.deepEqual(mesh.bounds.max, [3, 3, 5]);
});

test("keeps the winding of the face", () => {
  const mesh = readReferenceView(ifc);
  for (const [a, b, c] of triangles(mesh, 0, mesh.indices.length)) {
    const z =
      (b![0]! - a![0]!) * (c![1]! - a![1]!) -
      (b![1]! - a![1]!) * (c![0]! - a![0]!);
    assert.ok(z > 0, "every face of the fixture faces +Z");
  }
});

test("cuts the hole of a face with voids and keeps glass transparent", () => {
  const mesh = readReferenceView(ifc);
  // The wall and the roof: two triangles each.
  assert.equal(mesh.opaqueIndexCount, 12);
  const glass = triangles(mesh, mesh.opaqueIndexCount, mesh.indices.length);
  // A 3 m square with a 1 m hole.
  const total = glass.reduce((sum, triangle) => sum + area(triangle), 0);
  assert.ok(Math.abs(total - 8) < 1e-6, `glass area ${total}`);
  assert.ok(
    glass.every((triangle) => triangle.every((point) => point[2] === 5)),
  );
});

test("colours faces from their styled item", () => {
  const mesh = readReferenceView(ifc);
  const first = mesh.indices[0]!;
  assert.deepEqual([...mesh.colors.slice(first * 3, first * 3 + 3)], [1, 0, 0]);
  const glass = mesh.indices[mesh.opaqueIndexCount]!;
  assert.deepEqual([...mesh.colors.slice(glass * 3, glass * 3 + 3)], [0, 0, 1]);
});

test("reads a body whose representation has no identifier", () => {
  // The roof shares the face set of the wall. Its footprint is not drawn,
  // although it has the same type.
  const mesh = readReferenceView(ifc);
  assert.equal(mesh.products.IFCROOF, 1);
  assert.equal(mesh.opaqueIndexCount / 3, 4);
});

test("drops faces without area, so they do not widen the bounds", () => {
  const mesh = readReferenceView(ifc);
  assert.equal(mesh.degenerateFaces, 1);
  assert.equal(mesh.products.IFCBEAM, undefined);
  assert.deepEqual(mesh.bounds.min, [0, 0, 0]);
});

test("skips openings, and reports items it cannot draw", () => {
  const mesh = readReferenceView(ifc);
  assert.deepEqual(mesh.products, { IFCWALL: 1, IFCWINDOW: 1, IFCROOF: 1 });
  assert.deepEqual(mesh.skipped, { IFCEXTRUDEDAREASOLID: 1 });
});
