# Spatial Fragments Demonstrator

The Spatial Fragments demonstrator for Oliver Schulz's dissertation at Design Computation, RWTH Aachen University.

- **SPOT** places documents, pictures, plans, and models in one spatial context. The SPOT-Q satellite answers spatial queries over it.
- **Provenance** records who changed which statement and when, with RDF 1.2 reifiers and PROV-O.
- **bcfOWL** connects the documentation to BCF-based issue management. The BCF service gives the graph as the BCF 3.0 API and as BCF XML.

The demonstrator is a research prototype for one user on one computer.

## Components

```text
viewer ──> graph gateway (SPARQL, port 4000) ──> Oxigraph
   │            └─ SERVICE ──> SPOT-Q satellite (port 4001)
   └─────> BCF service (BCF API, port 4004) ──> graph gateway
```

- **Graph gateway** (`server/gateway`): the only SPARQL endpoint. It loads a project from `data/`. It checks each write with SHACL and writes the provenance.
- **SPOT-Q satellite** (`vendor/spot-q`): spatial functions over SPOT.
- **BCF service** (`server/bcf`): the BCF 3.0 API and the BCF XML export, from a projection of the graph. It sends BCF writes to the graph gateway.
- **Viewer** (`viewer/`): shows the Asset Space and the Document Spaces, runs spatial queries, plays the provenance, reads and writes BCF, and runs the evaluations E1 to E3.

The conventions of the graph are in `semantic/profiles/`, as [PROF](https://www.w3.org/TR/dx-prof/) profiles. The gateway publishes them at `/profiles`.

## Setup

Requirements: Node.js 22 or newer, npm, and git.

1. Clone the repository with its submodules:

   ```bash
   git clone --recurse-submodules https://github.com/OlliSchu/spatial-fragments-demonstrator.git
   ```

2. Install the packages:

   ```bash
   npm install
   ```

3. Validate the repository:

   ```bash
   npm run validate
   ```

The project `data/domhof-6` takes its dataset from the submodule `data/domhof-6/dataset`. In an existing clone, run `git submodule update --init` before `npm install`.

## Start

1. Start the three services:

   ```bash
   npm start
   ```

2. When the services are ready, start the viewer in a second terminal:

   ```bash
   npm run viewer:dev
   ```

3. Open `http://localhost:5173/`.

You can switch the project in the viewer.

Open `http://localhost:4000/` to read what the graph contains and which profiles it conforms to. Add `/graph-view` to see the graph as a diagram.

The ports are fixed in `services.json`:

| Service          | URL                               |
| ---------------- | --------------------------------- |
| Graph gateway    | `http://localhost:4000/sparql`    |
| SPOT-Q satellite | `http://localhost:4001/fs/spot-q` |
| BCF service      | `http://localhost:4004/bcf/3.0`   |
| Viewer           | `http://localhost:5173/`          |

If a port is in use, the start stops with a message. Stop the other process first.

> **Port 4000:** The IRIs of the graphs start with `http://localhost:4000/`. If the graph gateway runs on another port, the viewer and the graph do not resolve these IRIs and files correctly.

Writes stay in memory. A restart or a project switch loads the files in `data/` again.

## Commands

| Command                            | What it does                                                 |
| ---------------------------------- | ------------------------------------------------------------ |
| `npm start`                        | Starts the three services                                    |
| `npm run viewer:dev`               | Starts the viewer                                            |
| `npm run dataset:validate`         | SHACL validation and query checks of each project in `data/` |
| `npm run eval:e1`                  | Evaluation E1: implicit links                                |
| `npm run eval:e2`                  | Evaluation E2: provenance, writes the report                 |
| `npm run eval:e3`                  | Evaluation E3: the ablation and the `.bcfzip` check          |
| `npm run eval:e3:bcfzip -- <file>` | Checks a downloaded `.bcfzip` against the BCF 3.0 schemas    |

## Evaluation

| Evaluation           | Question                                                                |
| -------------------- | ----------------------------------------------------------------------- |
| [E1](evaluation/e1/) | Does a spatial query find pictures that no statement links to a damage? |
| [E2](evaluation/e2/) | Can every earlier state of the spatial data be rebuilt from provenance? |
| [E3](evaluation/e3/) | Does the BCF workflow stay intact on top of the spatial layer?          |

The evaluations need no running service. The viewer shows them in its Evaluation mode. Their queries are in `semantic/queries/evaluation/`.

E2 rebuilds which appearance a space had at the time `?t`, and who set it. A step moves `spot:hasAppearance` to another appearance, and the earlier appearances stay in the graph. E2 does not rebuild a value that changed in place.

## Projects

| Project                           | Content                                                  |
| --------------------------------- | -------------------------------------------------------- |
| [`data/domhof-6`](data/domhof-6/) | Domhof 6, Aachen: pictures, plans, an IFC model, and BCF |
| [`data/nbw`](data/nbw/)           | Nibelungenbrücke Worms: plan sections and an IFC model   |

The NBW graph refers to 9 pictures and 16 plans that are not in this repository. The viewer shows a placeholder for each of them.

## Source repositories

| Path                    | Repository                                                                                          | Version              |
| ----------------------- | --------------------------------------------------------------------------------------------------- | -------------------- |
| `vendor/spot-q`         | [OlliSchu/spot-q-demonstrator](https://github.com/OlliSchu/spot-q-demonstrator)                     | `0.3.0` (`5032047`)  |
| `vendor/bcfOWL`         | [Design-Computation-RWTH/bcfOWL](https://github.com/Design-Computation-RWTH/bcfOWL)                 | `v1.0.0` (`053ada5`) |
| `vendor/bcf-shapes`     | [Design-Computation-RWTH/bcf-shapes](https://github.com/Design-Computation-RWTH/bcf-shapes)         | `1.0.0` (`9cad7f3`)  |
| `data/domhof-6/dataset` | [Design-Computation-RWTH/domhof-dataset](https://github.com/Design-Computation-RWTH/domhof-dataset) | `1.0.0`              |

These are git submodules. Each one pins one commit. Do not change their files here. Change them in their own repository, then move the submodule.

Some files are copies:

| Path                                   | Source                                                                              | Version                             |
| -------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------- |
| `contracts/bcf-api/openapi.yaml`       | [buildingSMART/BCF-API](https://github.com/buildingSMART/BCF-API/tree/release_3_0)  | branch `release_3_0`                |
| `contracts/bcf-xml/*.xsd`              | [buildingSMART/BCF-XML](https://github.com/buildingSMART/BCF-XML/tree/v3.0/Schemas) | `v3.0` (`5834466`), no license file |
| `viewer/src/components/sparql-editor/` | [OlliSchu/sparql-editor](https://github.com/OlliSchu/sparql-editor)                 | `3e7093e`, MIT                      |

The files in `contracts/` are unchanged. `contracts/bcf-api/overlay.yaml` describes the one path that the BCF service adds, `GET /bcf/{version}/projects/{id}/bcfzip`.

## Acknowledgments

The SPOT ontologies were developed during the SPP 100+ Raumlink and Spatio-B-RAG projects, funded by the Deutsche Forschungsgemeinschaft (DFG, German Research Foundation), project numbers 501812634 and 562882930.

## Authors and license

Oliver Schulz developed this repository with the aid of agentic coding tools (Claude and Codex). All content is the responsibility of Oliver Schulz, [Design Computation, RWTH Aachen University](https://dc.rwth-aachen.de/).

The code is [MIT](LICENSE). The data in `data/` and the submodules in `vendor/` have their own licenses.

| Files                                               | License                                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Code                                                | [MIT](LICENSE), Copyright Oliver Schulz                                                     |
| `data/domhof-6/dataset/graph/`, `pictures/`, `ifc/` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), see the dataset repository       |
| `data/domhof-6/spatial-history.trig`, `bcf.trig`    | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)                                   |
| `data/domhof-6/dataset/plans/`                      | All rights reserved, rights holder: Domkapitel Aachen/Dombauhütte                           |
| `data/domhof-6/dataset/source/`                     | CC BY 4.0, except `blender/textures/` (all rights reserved, Domkapitel Aachen/Dombauhütte)  |
| `data/nbw/*.ttl`, `data/nbw/*.trig`                 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), after SPOT_PoC_BridgeData v1.0.0 |
| `data/nbw/assets/ifc/`                              | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), non-commercial use only    |

The IFC model of the Nibelungenbrücke is "3D-Modell auf Grundlage der Bestandsunterlagen" by Cedric Eisermann, published by the Institut für Massivbau, TU Dresden.

## Cite as

Schulz, O. (2026). _Spatial Fragments Demonstrator_ (Version 1.0.0) [Computer software]. Zenodo. https://doi.org/10.5281/zenodo.24666128

[`CITATION.cff`](CITATION.cff) contains the same metadata in a machine-readable format.
