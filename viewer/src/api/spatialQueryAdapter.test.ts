import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSpatialQuery,
  UnsupportedSpatialQuery,
} from "./spatialQueryAdapter.js";
import {
  isRelationshipAvailable,
  requiredParameters,
  unsupportedReason,
  type SpatialQueryIntent,
} from "../domain/spatialQueryIntent.js";

const room: SpatialQueryIntent["origin"] = {
  kind: "occurrence",
  occurrenceId: "occurrence:room-1-14",
  entityId: "https://example.org/space/room-1-14",
  geometryMode: "auto",
};

const pickedPoint: SpatialQueryIntent["origin"] = {
  kind: "pickedPoint",
  position: [1.5, 2.25, 3],
  referenceSpaceId: "https://example.org/space/asset",
};

function intent(overrides: Partial<SpatialQueryIntent>): SpatialQueryIntent {
  return {
    origin: room,
    targetRoles: [],
    relationship: "inside",
    scope: { kind: "project" },
    ...overrides,
  };
}

test("everything inside an object binds it as the target and leaves the subject free", () => {
  const { query } = buildSpatialQuery(intent({ relationship: "inside" }));
  assert.match(
    query,
    /\?space spot-q:inside \[ spot-q:target <https:\/\/example\.org\/space\/room-1-14>/,
  );
});

test("containing objects use the contains predicate, not inside read backwards", () => {
  const { query } = buildSpatialQuery(intent({ relationship: "contains" }));
  assert.match(query, /\?space spot-q:contains \[ spot-q:target </);
  assert.doesNotMatch(query, /spot-q:inside/);
});

test("intersects and touches keep their own predicates", () => {
  assert.match(
    buildSpatialQuery(intent({ relationship: "intersects" })).query,
    /\?space spot-q:intersects/,
  );
  assert.match(
    buildSpatialQuery(intent({ relationship: "touches" })).query,
    /\?space spot-q:touches/,
  );
});

test("a picked-point distance query sends a WKT point and names its frame", () => {
  const { query } = buildSpatialQuery(
    intent({
      origin: pickedPoint,
      relationship: "withinDistance",
      distance: 2,
    }),
  );
  assert.match(
    query,
    /spot-q:center "POINT Z\(1\.5 2\.25 3\)"\^\^geo:wktLiteral/,
  );
  assert.match(query, /spot-q:radius 2/);
  // Without the frame the distances would be computed in whichever placement
  // each space happens to win, not the one on screen.
  assert.match(query, /spot-q:root <https:\/\/example\.org\/space\/asset>/);
});

test("nearest caps the result count and orders by distance", () => {
  const { query, resultLimit } = buildSpatialQuery(
    intent({
      origin: pickedPoint,
      relationship: "nearest",
      nearestCount: 10,
    }),
  );
  assert.match(query, /ORDER BY \?distance/);
  assert.match(query, /LIMIT 10/);
  assert.equal(resultLimit, 10);
});

test("a role filter restricts the results by what the referent is", () => {
  const { query } = buildSpatialQuery(
    intent({ relationship: "inside", targetRoles: ["document"] }),
  );
  assert.match(query, /VALUES \?targetClass \{ dcat:Dataset \}/);
});

test("no role filter asks for every occurrence rather than a union of known classes", () => {
  const { query } = buildSpatialQuery(intent({ targetRoles: [] }));
  assert.doesNotMatch(query, /VALUES \?targetClass/);
});

// The gateway federates with Comunica, which delegates a WHERE clause holding
// nothing but a SERVICE block to that endpoint whole — modifiers included. The
// satellite then rejects the outer SELECT DISTINCT, which is the 400 that made
// most queries fail. Every query therefore needs a pattern the main store owns.
test("every query anchors ?space locally so the SERVICE block is not sent alone", () => {
  for (const built of [
    buildSpatialQuery(intent({ relationship: "inside", targetRoles: [] })),
    buildSpatialQuery(intent({ relationship: "touches", targetRoles: [] })),
    buildSpatialQuery(
      intent({
        origin: pickedPoint,
        relationship: "withinDistance",
        distance: 2,
        targetRoles: [],
      }),
    ),
  ]) {
    const beforeService = built.query.slice(
      built.query.indexOf("WHERE {"),
      built.query.indexOf("SERVICE"),
    );
    assert.match(beforeService, /\?space \S+ \S+ \./);
  }
});

test("a relation drops the origin, which is trivially related to itself", () => {
  assert.equal(
    buildSpatialQuery(intent({ relationship: "inside" })).excludeEntityId,
    "https://example.org/space/room-1-14",
  );
  assert.equal(
    buildSpatialQuery(intent({ relationship: "contains" })).excludeEntityId,
    "https://example.org/space/room-1-14",
  );
});

// A FILTER cannot do it: Comunica rewrites the [ ... ] descriptor into a
// variable and reorders the group around the filter, separating the descriptor
// triples from their pattern. The satellite then rejects the block.
test("the origin is excluded without a FILTER", () => {
  assert.doesNotMatch(
    buildSpatialQuery(intent({ relationship: "inside" })).query,
    /FILTER/,
  );
});

test("nearby needs no exclusion, because the service omits its own centre", () => {
  assert.equal(
    buildSpatialQuery(intent({ relationship: "withinDistance", distance: 2 }))
      .excludeEntityId,
    undefined,
  );
});

test("damage is matched by its class, since a query cannot match a label", () => {
  const { query } = buildSpatialQuery(
    intent({ relationship: "inside", targetRoles: ["damage"] }),
  );
  assert.match(query, /VALUES \?targetClass \{ dot:Damage \}/);
  assert.match(query, /PREFIX dot:/);
});

test("a storey scope confines the results to that storey", () => {
  const { query } = buildSpatialQuery(
    intent({
      relationship: "inside",
      scope: { kind: "storey", occurrenceId: "https://example.org/space/1og" },
    }),
  );
  assert.match(
    query,
    /\?space spot-q:inside \[ spot-q:target <https:\/\/example\.org\/space\/1og>/,
  );
});

test("a containment query from a picked point is refused, not silently emptied", () => {
  assert.throws(
    () =>
      buildSpatialQuery(
        intent({ origin: pickedPoint, relationship: "inside" }),
      ),
    UnsupportedSpatialQuery,
  );
  const reason = unsupportedReason(
    intent({ origin: pickedPoint, relationship: "inside" }),
  );
  assert.equal(reason?.code, "pointRelation");
});

test("actual geometry is refused because the service stores bounds only", () => {
  const reason = unsupportedReason(
    intent({
      origin: { ...room, geometryMode: "actual" },
      relationship: "inside",
    }),
  );
  assert.equal(reason?.code, "actualGeometry");
});

test("a distance query without a distance is refused", () => {
  assert.equal(
    unsupportedReason(intent({ relationship: "withinDistance" }))?.code,
    "missingDistance",
  );
  assert.equal(
    unsupportedReason(intent({ relationship: "nearest" }))?.code,
    "missingCount",
  );
});

test("the menu offers only the relations an origin can answer", () => {
  assert.equal(isRelationshipAvailable("pickedPoint", "withinDistance"), true);
  assert.equal(isRelationshipAvailable("pickedPoint", "inside"), false);
  assert.equal(isRelationshipAvailable("camera", "intersects"), false);
  assert.equal(isRelationshipAvailable("occurrence", "touches"), true);
});

test("the builder asks only for the parameters a relation needs", () => {
  assert.deepEqual(requiredParameters("withinDistance"), {
    distance: true,
    count: false,
  });
  assert.deepEqual(requiredParameters("nearest"), {
    distance: false,
    count: true,
  });
  assert.deepEqual(requiredParameters("inside"), {
    distance: false,
    count: false,
  });
});

test("a picked point keeps full precision, so the origin does not move", () => {
  const { query } = buildSpatialQuery(
    intent({
      origin: { ...pickedPoint, position: [1.2345678901234567, -0.1, 12.5] },
      relationship: "withinDistance",
      distance: 1,
    }),
  );
  assert.match(query, /POINT Z\(1\.2345678901234567 -0\.1 12\.5\)/);
});
