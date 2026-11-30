import assert from "node:assert/strict";
import test from "node:test";

import { occurrencesMatchingRoles } from "./planScope.js";

const occurrences = [
  { id: "occurrence:room-1", entityId: "room-1" },
  { id: "occurrence:room-2", entityId: "room-2" },
  { id: "occurrence:damage-2", entityId: "damage-2" },
  { id: "occurrence:picture-2", entityId: "picture-2" },
];

const roles = new Map([
  ["room-1", "space"],
  ["room-2", "space"],
  ["damage-2", "damage"],
  ["picture-2", "document"],
]);

const roleOf = (entityId: string): string =>
  roles.get(entityId) ?? "unclassified";

test("keeps only the occurrences whose role is ticked", () => {
  const visible = occurrencesMatchingRoles(
    occurrences,
    roleOf,
    new Set(["space"]),
  );
  assert.deepEqual([...visible].sort(), [
    "occurrence:room-1",
    "occurrence:room-2",
  ]);
});

test("an unticked role removes every occurrence that carries it", () => {
  const visible = occurrencesMatchingRoles(
    occurrences,
    roleOf,
    new Set(["space", "document"]),
  );
  assert.equal(visible.has("occurrence:damage-2"), false);
  assert.equal(visible.has("occurrence:picture-2"), true);
});

test("no ticked role hides everything rather than falling back to all", () => {
  const visible = occurrencesMatchingRoles(occurrences, roleOf, new Set());
  assert.equal(visible.size, 0);
});

test("an entity with no stated role is filtered as unclassified", () => {
  const visible = occurrencesMatchingRoles(
    [{ id: "occurrence:mystery", entityId: "mystery" }],
    roleOf,
    new Set(["unclassified"]),
  );
  assert.deepEqual([...visible], ["occurrence:mystery"]);
});
