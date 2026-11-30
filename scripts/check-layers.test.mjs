import assert from "node:assert/strict";
import { test } from "node:test";

import {
  checkImport,
  checkRequests,
  findViolations,
  importSpecifiers,
} from "./check-layers.mjs";

test("the repository has no layer violations", () => {
  assert.deepEqual(findViolations(), []);
});

test("finds static, type-only, re-export, and dynamic imports", () => {
  const source = [
    'import { a } from "./a.js";',
    'import type { B } from "../b.js";',
    'export * from "./c.js";',
    'import "./d.css";',
    'const e = await import("./e.js");',
    '// import { f } from "./f.js";',
  ].join("\n");
  assert.deepEqual(importSpecifiers(source), [
    "./a.js",
    "../b.js",
    "./c.js",
    "./d.css",
    "./e.js",
  ]);
});

test("allows the viewer import direction", () => {
  assert.equal(checkImport("viewer/src/app/main.ts", "../pages/x.js"), null);
  assert.equal(checkImport("viewer/src/pages/p.ts", "../features/x.js"), null);
  assert.equal(checkImport("viewer/src/features/f.ts", "../api/x.js"), null);
  assert.equal(checkImport("viewer/src/features/f.ts", "../scene/x.js"), null);
  assert.equal(checkImport("viewer/src/scene/s.ts", "../domain/x.js"), null);
  assert.equal(checkImport("viewer/src/components/c.ts", "../lib/x.js"), null);
  assert.equal(
    checkImport("viewer/src/domain/d.ts", "../../../shared/x.js"),
    null,
  );
});

test("rejects imports against the viewer direction", () => {
  assert.match(
    checkImport("viewer/src/features/f.ts", "../pages/x.js"),
    /must not import pages/,
  );
  assert.match(
    checkImport("viewer/src/components/c.ts", "../api/x.js"),
    /must not import api/,
  );
  assert.match(
    checkImport("viewer/src/scene/s.ts", "../components/x.js"),
    /must not import components/,
  );
  assert.equal(checkImport("viewer/src/domain/d.ts", "../lib/x.js"), null);
  assert.match(
    checkImport("viewer/src/domain/d.ts", "../api/x.js"),
    /must not import api/,
  );
  assert.match(
    checkImport("viewer/src/lib/l.ts", "../domain/x.js"),
    /must not import domain/,
  );
  assert.match(
    checkImport("viewer/src/features/f.ts", "../utils/x.js"),
    /unknown viewer layer/,
  );
});

test("checks the service import direction", () => {
  assert.equal(
    checkImport("server/gateway/http/r.ts", "../services/s.js"),
    null,
  );
  assert.equal(
    checkImport("server/gateway/services/s.ts", "../clients/c.js"),
    null,
  );
  assert.equal(checkImport("server/gateway/main.ts", "./clients/c.js"), null);
  assert.match(
    checkImport("server/gateway/http/r.ts", "../clients/c.js"),
    /must not import clients/,
  );
  assert.match(
    checkImport("server/gateway/domain/d.ts", "../services/s.js"),
    /must not import services/,
  );
  assert.match(
    checkImport("server/gateway/clients/c.ts", "../services/s.js"),
    /must not import services/,
  );
});

test("keeps services and shared code apart", () => {
  assert.match(
    checkImport("server/bcf/services/s.ts", "../../gateway/domain/d.js"),
    /must not import service gateway/,
  );
  assert.equal(
    checkImport(
      "server/bcf/services/s.ts",
      "../../../shared/bcf-projection/index.js",
    ),
    null,
  );
  assert.equal(checkImport("server/bcf/services/s.ts", "#shared/x.js"), null);
  assert.match(
    checkImport("shared/x/y.ts", "../../server/gateway/main.js"),
    /only shared code/,
  );
  assert.match(checkImport("shared/x/y.ts", "node:fs"), /input or output/);
  assert.match(
    checkImport("server/gateway/domain/d.ts", "node:fs/promises"),
    /input or output/,
  );
});

test("allows requests only in the viewer api layer", () => {
  assert.equal(checkRequests("viewer/src/api/a.ts", "fetch(url)"), null);
  assert.match(
    checkRequests("viewer/src/features/f.ts", "await fetch(url)"),
    /only the viewer layer api/,
  );
  assert.match(
    checkRequests("shared/x.ts", "new EventSource(url)"),
    /must not send requests/,
  );
  assert.equal(
    checkRequests("server/gateway/clients/c.ts", "fetch(url)"),
    null,
  );
});
