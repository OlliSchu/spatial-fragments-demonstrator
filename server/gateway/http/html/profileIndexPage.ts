import { pageStyle } from "./pageStyle.js";
import type { LoadedProfile } from "../../domain/profiles.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const STYLE = pageStyle("profile-index");

/** Lists every profile this deployment publishes. */
export function renderProfileIndexHtml(options: {
  profiles: LoadedProfile[];
}): string {
  const cards = options.profiles
    .map(
      (profile) => `<div class="card">
      <h3><a href="${escapeHtml(profile.iri)}">${escapeHtml(profile.title)}</a></h3>
      <div class="token">${escapeHtml(profile.iri)}</div>
      ${profile.description ? `<p>${escapeHtml(profile.description)}</p>` : ""}
      ${
        profile.isProfileOf.length
          ? `<p class="builds">Builds on ${profile.isProfileOf
              .map((token) => escapeHtml(token))
              .join(", ")}</p>`
          : ""
      }
    </div>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Profiles</title>
<link rel="alternate" type="text/turtle" href="?format=turtle">
<style>${STYLE}</style>
</head>
<body>
<main>
  <header class="index">
    <h1>Profiles</h1>
    <p class="lede">Each profile is a machine-readable statement of one set of
    conventions this dataset follows. They compose, so a dataset conforms to
    several at once. Declare conformance with
    <span class="identifier">dcterms:conformsTo</span>.</p>
    <nav class="formats">
      <a href="?format=turtle">Turtle</a>
      <a href="?format=jsonld">JSON-LD</a>
      <a href="/sparql">Service description</a>
      <a href="/">Overview</a>
      <a href="/graph-view">Graph view</a>
    </nav>
  </header>
  ${cards}
</main>
</body>
</html>`;
}
