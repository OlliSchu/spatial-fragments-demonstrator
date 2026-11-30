#!/usr/bin/env node

/**
 * Checks the import direction between the layers of the viewer and the
 * services.
 *
 * Usage: node scripts/check-layers.mjs
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const SERVICES = ["gateway", "bcf"];

/**
 * The layers that each viewer layer can import, in addition to its own layer.
 * The direction is app → pages → features → components, scene, api. A layer
 * can skip a layer below it. Every layer can import domain and lib. The
 * domain layer can import lib. The lib layer has no domain knowledge, so it
 * imports no other layer.
 */
const VIEWER_RULES = {
  app: ["pages", "features", "components", "scene", "api", "domain", "lib"],
  pages: ["features", "components", "scene", "domain", "lib"],
  features: ["components", "scene", "api", "domain", "lib"],
  components: ["domain", "lib"],
  scene: ["domain", "lib"],
  api: ["domain", "lib"],
  domain: ["lib"],
  lib: [],
};

/**
 * The layers that each service layer can import, in addition to its own
 * layer. The direction is http → services → clients. Files in the root of a
 * service (the composition root) can import every layer of that service.
 */
const SERVICE_RULES = {
  http: ["services", "domain"],
  services: ["clients", "domain"],
  clients: ["domain"],
  domain: [],
};

/** Node modules that do input or output. Pure layers must not import them. */
const IO_MODULES =
  /^(node:)?(fs|fs\/promises|http|https|net|child_process|dgram|dns|tls|worker_threads|cluster)$/;

const IMPORT_PATTERN =
  /(?:^|[^\w.$])(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

/** Returns the module specifiers that a source text imports. */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

export function importSpecifiers(source) {
  const withoutComments = stripComments(source);
  const specifiers = [];
  for (const match of withoutComments.matchAll(IMPORT_PATTERN)) {
    specifiers.push(match[1] ?? match[2]);
  }
  return specifiers;
}

/**
 * Returns where a repository-relative path is: the area (viewer, service,
 * shared, other), the service name, and the layer. A file outside a layer
 * folder has the layer `root`.
 */
export function locate(relativePath) {
  const parts = relativePath.split(/[\\/]/);
  if (parts[0] === "viewer" && parts[1] === "src") {
    const layer = parts.length > 3 ? parts[2] : "root";
    return { area: "viewer", layer };
  }
  if (parts[0] === "server" && SERVICES.includes(parts[1])) {
    const layer = parts.length > 3 ? parts[2] : "root";
    return { area: "service", service: parts[1], layer };
  }
  if (parts[0] === "server") return { area: "server", layer: "root" };
  if (parts[0] === "shared") return { area: "shared", layer: "shared" };
  return { area: "other", layer: "other" };
}

/** Returns the repository-relative target of a specifier, or null for a package. */
export function resolveTarget(fromRelativePath, specifier) {
  if (specifier.startsWith("#shared/")) {
    return path.posix.join("shared", specifier.slice("#shared/".length));
  }
  if (!specifier.startsWith(".")) return null;
  const fromDirectory = path.posix.dirname(
    fromRelativePath.replace(/\\/g, "/"),
  );
  return path.posix.normalize(path.posix.join(fromDirectory, specifier));
}

/**
 * Whether an import loads a resource rather than code: a query, a manifest,
 * or a fixture that the viewer bundles as text (`?raw`, `import.meta.glob`).
 */
function isResource(specifier, target) {
  if (specifier.includes("?raw")) return true;
  return /^(semantic|contracts|evaluation\/[^/]+\/fixtures)\//.test(target);
}

/** Returns the reason why an import is not allowed, or null. */
export function checkImport(fromRelativePath, specifier) {
  const from = locate(fromRelativePath);
  const target = resolveTarget(fromRelativePath, specifier);
  if (target === null) {
    if (
      from.area === "shared" ||
      from.layer === "domain" ||
      from.layer === "lib"
    ) {
      if (IO_MODULES.test(specifier)) {
        return `${from.layer} code must not do input or output (${specifier})`;
      }
    }
    return null;
  }
  if (isResource(specifier, target)) return null;
  const to = locate(target);
  if (from.area === "shared" && to.area !== "shared") {
    return "shared code can import only shared code";
  }
  if (to.area === "viewer" && from.area !== "viewer" && from.area !== "other") {
    return "only the viewer can import viewer code";
  }
  if (from.area === "viewer") return checkViewerImport(from, to);
  if (from.area === "service") return checkServiceImport(from, to);
  return null;
}

function checkViewerImport(from, to) {
  if (to.area === "shared") return null;
  if (to.area !== "viewer")
    return "viewer code can import only viewer and shared code";
  if (from.layer === "root" || to.layer === from.layer) return null;
  const allowed = VIEWER_RULES[from.layer];
  if (!allowed) return `unknown viewer layer "${from.layer}"`;
  if (!(to.layer in VIEWER_RULES)) return `unknown viewer layer "${to.layer}"`;
  if (allowed.includes(to.layer)) return null;
  return `viewer layer ${from.layer}/ must not import ${to.layer}/`;
}

function checkServiceImport(from, to) {
  if (to.area === "shared") return null;
  if (to.area !== "service" || to.service !== from.service) {
    return `service ${from.service} must not import ${to.service ? `service ${to.service}` : to.area} code`;
  }
  if (from.layer === "root" || to.layer === from.layer) return null;
  const allowed = SERVICE_RULES[from.layer];
  if (!allowed) return `unknown service layer "${from.layer}"`;
  if (to.layer === "root")
    return `${from.layer}/ must not import the composition root`;
  if (!(to.layer in SERVICE_RULES))
    return `unknown service layer "${to.layer}"`;
  if (allowed.includes(to.layer)) return null;
  return `service layer ${from.layer}/ must not import ${to.layer}/`;
}

function* sourceFiles(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(entryPath);
    else if (
      /\.(ts|mts|js|mjs)$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    ) {
      yield entryPath;
    }
  }
}

const REQUEST_PATTERN =
  /\b(fetch|XMLHttpRequest|EventSource|WebSocket)\s*\(|new\s+(XMLHttpRequest|EventSource|WebSocket)\b/;

/**
 * Returns why a file must not send requests, or null. In the viewer only
 * api/ sends HTTP requests. Shared code and domain/ and lib/ code send none.
 */
export function checkRequests(relativePath, source) {
  const where = locate(relativePath);
  const mustNotRequest =
    where.area === "shared" ||
    where.layer === "domain" ||
    where.layer === "lib" ||
    (where.area === "viewer" &&
      where.layer !== "api" &&
      where.layer !== "root");
  if (!mustNotRequest || !REQUEST_PATTERN.test(stripComments(source)))
    return null;
  return where.area === "viewer"
    ? "only the viewer layer api/ can send requests"
    : `${where.layer} code must not send requests`;
}

/** Whether a file is a test. Tests can use every layer of their own area. */
function isTest(relativePath) {
  return /\.test(-support)?\.(ts|mjs)$/.test(relativePath);
}

/** Returns all violations in the repository. */
export function findViolations(root = ROOT) {
  const violations = [];
  for (const top of ["viewer/src", "server", "shared"]) {
    for (const file of sourceFiles(path.join(root, top))) {
      const relativePath = path.relative(root, file).split(path.sep).join("/");
      const source = readFileSync(file, "utf8");
      const requestReason = isTest(relativePath)
        ? null
        : checkRequests(relativePath, source);
      if (requestReason) {
        violations.push({
          file: relativePath,
          specifier: "(request)",
          reason: requestReason,
        });
      }
      for (const specifier of importSpecifiers(source)) {
        const reason = checkImport(relativePath, specifier);
        if (!reason) continue;
        if (
          isTest(relativePath) &&
          !reason.includes("must not import service")
        ) {
          continue;
        }
        violations.push({ file: relativePath, specifier, reason });
      }
    }
  }
  return violations;
}

const invokedPath = process.argv[1]
  ? pathToFileURL(process.argv[1]).href
  : null;
if (invokedPath === import.meta.url) {
  const violations = findViolations();
  for (const { file, specifier, reason } of violations) {
    console.error(`${file}: "${specifier}": ${reason}`);
  }
  if (violations.length > 0) {
    console.error(`${violations.length} layer violation(s).`);
    process.exitCode = 1;
  } else {
    console.log("No layer violations.");
  }
}
