# Data

Each folder below `data/` is one project. The graph gateway lists these folders as projects.

| Project                 | Content                                     |
| ----------------------- | ------------------------------------------- |
| [`domhof-6`](domhof-6/) | Domhof 6, Aachen: pictures, plans, IFC, BCF |
| [`nbw`](nbw/)           | Nibelungenbrücke Worms: plan sections, IFC  |

## `project.json`

Each project has a `project.json`:

```json
{
  "title": "Domhof 6, Aachen",
  "graph": ["dataset/graph/scene.ttl", "spatial-history.trig", "bcf.trig"],
  "mutations": "mutations.trig",
  "assets": {
    "/assets/images/": "dataset/pictures/"
  }
}
```

- `title`: the name of the project in the viewer and in the gateway.
- `graph`: the Turtle and TriG files that the gateway loads, in this order.
- `mutations`: optional. A journal of commits that the gateway replays after it loads the graph files.
- `assets`: maps a path of the graph to a folder of the project. The gateway serves the files of the folder at this path.

All paths are relative to the project folder.

## Changes

The graph files are data. Change them only on request, and record each hand edit here. The gateway does not write to this folder. A write at run time stays in memory, and a restart loads the files again.

**Domhof 6.** The scene is `graph/scene.ttl` of the [Domhof 6 dataset](https://doi.org/10.5281/zenodo.24663057) 1.0.0, without changes. `spatial-history.trig` and `bcf.trig` belong to this repository.

**NBW.** The graph files are based on `Nibelungen_Spaces_Public.ttl` of [SPOT_PoC_BridgeData](https://github.com/Design-Computation-RWTH/SPOT_PoC_BridgeData) `v1.0.0` (CC BY 4.0), with changes: the IRIs start with `http://localhost:4000/scene/`, pictures, distributions, units, bounding boxes, the IFC model, and the history are added, and the subspace links, the comments, and three duplicate appearances are removed. The 9 pictures and 16 plans of the graph are not in this repository.
