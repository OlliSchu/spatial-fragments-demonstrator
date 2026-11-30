import earcut from "earcut";

import {
  cross,
  frame,
  identity,
  multiply,
  transformPoint,
  type Matrix4,
  type Vector3,
} from "./matrix.js";
import { parseStep, type StepEntity, type StepValue } from "./step.js";

export interface ReferenceViewMesh {
  /**
   * Vertex positions in metres, in the coordinate system of the IFC project:
   * every placement is applied, and the length unit is converted.
   */
  positions: Float32Array;
  /** Vertex colours as red, green, and blue from 0 to 1. */
  colors: Float32Array;
  /** The opaque triangles first, then the transparent ones. */
  indices: Uint32Array;
  /** The number of indices that belong to opaque triangles. */
  opaqueIndexCount: number;
  bounds: { min: Vector3; max: Vector3 };
  /** The length of one model unit in metres. */
  metresPerUnit: number;
  /** The products that have drawn geometry, counted by IFC type. */
  products: Record<string, number>;
  /** The representation items the reader cannot draw, counted by IFC type. */
  skipped: Record<string, number>;
  /** The faces without area, which the reader does not draw. */
  degenerateFaces: number;
}

export interface ReadReferenceViewOptions {
  /**
   * Product types whose geometry is not drawn. An opening is a void that
   * Reference View has already cut, and a space would cover the building.
   */
  skipTypes?: string[];
}

interface Colour {
  r: number;
  g: number;
  b: number;
  /** 1 is opaque. */
  a: number;
}

const DEFAULT_SKIP = ["IFCOPENINGELEMENT", "IFCSPACE"];
/** The representation identifiers that carry the shape of a product. */
const BODY_IDENTIFIERS = new Set(["Body", "Facetation"]);
/** The representation types of a body, for a representation without identifier. */
const BODY_TYPES = new Set([
  "Tessellation",
  "MappedRepresentation",
  "SurfaceModel",
  "Brep",
  "AdvancedBrep",
  "SweptSolid",
  "AdvancedSweptSolid",
  "CSG",
  "Clipping",
  "SolidModel",
]);
const DEFAULT_COLOUR: Colour = { r: 0.82, g: 0.82, b: 0.8, a: 1 };

const SI_PREFIX: Record<string, number> = {
  EXA: 1e18,
  PETA: 1e15,
  TERA: 1e12,
  GIGA: 1e9,
  MEGA: 1e6,
  KILO: 1e3,
  HECTO: 1e2,
  DECA: 1e1,
  DECI: 1e-1,
  CENTI: 1e-2,
  MILLI: 1e-3,
  MICRO: 1e-6,
  NANO: 1e-9,
};

/**
 * Reads the geometry of an IFC4 Reference View file into one mesh.
 *
 * Reference View is the IFC exchange for viewing: every body is a
 * tessellation (`IfcPolygonalFaceSet`, `IfcTriangulatedFaceSet`), shared
 * shapes are mapped items, and openings are already cut. So the reader needs
 * placements, faces, and colours, and no solid modelling. An item of another
 * kind, such as an extrusion, is counted in `skipped` and not drawn.
 *
 * Each polygon keeps its own vertices, so a renderer that computes normals
 * shades it flat instead of smoothing across the edges of a wall.
 */
export function readReferenceView(
  text: string,
  options: ReadReferenceViewOptions = {},
): ReferenceViewMesh {
  const entities = parseStep(text);
  const skipTypes = new Set(options.skipTypes ?? DEFAULT_SKIP);

  const entity = (value: StepValue | undefined): StepEntity | undefined =>
    value?.kind === "ref" ? entities.get(value.id) : undefined;
  const numbers = (value: StepValue | undefined): number[] =>
    value?.kind === "list"
      ? value.items.map((item) => (item.kind === "number" ? item.value : 0))
      : [];
  const list = (value: StepValue | undefined): StepValue[] =>
    value?.kind === "list" ? value.items : [];
  const number = (value: StepValue | undefined, fallback: number): number => {
    if (value?.kind === "number") return value.value;
    if (value?.kind === "typed") return number(value.value, fallback);
    return fallback;
  };

  const point = (value: StepValue | undefined): Vector3 => {
    const [x = 0, y = 0, z = 0] = numbers(entity(value)?.args[0]);
    return [x, y, z];
  };
  const direction = (value: StepValue | undefined): Vector3 | undefined =>
    entity(value) ? point(value) : undefined;

  const placementMatrix = (value: StepValue | undefined): Matrix4 => {
    const placement = entity(value);
    if (!placement || placement.type !== "IFCAXIS2PLACEMENT3D") {
      return identity();
    }
    return frame(
      point(placement.args[0]),
      direction(placement.args[1]),
      direction(placement.args[2]),
    );
  };

  // The length unit of the project scales every coordinate at the end.
  const metresPerUnit = (() => {
    const project = [...entities.values()].find(
      (item) => item.type === "IFCPROJECT",
    );
    const assignment = entity(project?.args[8]);
    for (const unit of list(assignment?.args[0])) {
      const resolved = entity(unit);
      if (
        resolved?.type === "IFCSIUNIT" &&
        resolved.args[1]?.kind === "enum" &&
        resolved.args[1].value === "LENGTHUNIT"
      ) {
        const prefix = resolved.args[2];
        return prefix?.kind === "enum" ? (SI_PREFIX[prefix.value] ?? 1) : 1;
      }
      if (
        resolved?.type === "IFCCONVERSIONBASEDUNIT" &&
        resolved.args[1]?.kind === "enum" &&
        resolved.args[1].value === "LENGTHUNIT"
      ) {
        const factor = entity(resolved.args[3]);
        return number(factor?.args[0], 1);
      }
    }
    return 1;
  })();

  // A placement without a parent is relative to the world coordinate system
  // of the model context.
  const worldMatrix = (() => {
    const context = [...entities.values()].find(
      (item) =>
        item.type === "IFCGEOMETRICREPRESENTATIONCONTEXT" &&
        number(item.args[2], 0) === 3,
    );
    return placementMatrix(context?.args[4]);
  })();

  const localPlacements = new Map<number, Matrix4>();
  const localPlacement = (value: StepValue | undefined): Matrix4 => {
    const placement = entity(value);
    if (!placement || placement.type !== "IFCLOCALPLACEMENT") {
      return worldMatrix;
    }
    const cached = localPlacements.get(placement.id);
    if (cached) return cached;
    const parent =
      placement.args[0]?.kind === "ref"
        ? localPlacement(placement.args[0])
        : worldMatrix;
    const result = multiply(parent, placementMatrix(placement.args[1]));
    localPlacements.set(placement.id, result);
    return result;
  };

  const transformOperator = (value: StepValue | undefined): Matrix4 => {
    const operator = entity(value);
    if (!operator) return identity();
    const scale = number(operator.args[3], 1);
    const nonUniform =
      operator.type === "IFCCARTESIANTRANSFORMATIONOPERATOR3DNONUNIFORM";
    return frame(
      point(operator.args[2]),
      direction(operator.args[4]),
      direction(operator.args[0]),
      [
        scale,
        nonUniform ? number(operator.args[5], scale) : scale,
        nonUniform ? number(operator.args[6], scale) : scale,
      ],
    );
  };

  // Colours. A styled item names the representation item it colours. An
  // indexed colour map colours single faces of a face set.
  const colourOf = (value: StepValue | undefined): Colour | undefined => {
    const colour = entity(value);
    if (colour?.type !== "IFCCOLOURRGB") return undefined;
    return {
      r: number(colour.args[1], 0.8),
      g: number(colour.args[2], 0.8),
      b: number(colour.args[3], 0.8),
      a: 1,
    };
  };
  const surfaceColour = (style: StepEntity | undefined): Colour | undefined => {
    if (!style) return undefined;
    if (style.type === "IFCPRESENTATIONSTYLEASSIGNMENT") {
      for (const inner of list(style.args[0])) {
        const found = surfaceColour(entity(inner));
        if (found) return found;
      }
      return undefined;
    }
    if (style.type !== "IFCSURFACESTYLE") return undefined;
    for (const element of list(style.args[2])) {
      const shading = entity(element);
      if (
        shading?.type === "IFCSURFACESTYLERENDERING" ||
        shading?.type === "IFCSURFACESTYLESHADING"
      ) {
        const colour = colourOf(shading.args[0]);
        if (colour) {
          colour.a = 1 - number(shading.args[1], 0);
          return colour;
        }
      }
    }
    return undefined;
  };
  const itemColours = new Map<number, Colour>();
  const faceColours = new Map<number, { colours: Colour[]; index: number[] }>();
  for (const item of entities.values()) {
    if (item.type === "IFCSTYLEDITEM" && item.args[0]?.kind === "ref") {
      for (const style of list(item.args[1])) {
        const colour = surfaceColour(entity(style));
        if (colour) {
          itemColours.set(item.args[0].id, colour);
          break;
        }
      }
    }
    if (item.type === "IFCINDEXEDCOLOURMAP" && item.args[0]?.kind === "ref") {
      const opacity = number(item.args[1], 1);
      const colours = list(entity(item.args[2])?.args[0]).map((rgb) => {
        const [r = 0.8, g = 0.8, b = 0.8] = numbers(rgb);
        return { r, g, b, a: opacity };
      });
      faceColours.set(item.args[0].id, {
        colours,
        index: numbers(item.args[3]),
      });
    }
  }

  const positions: number[] = [];
  const colors: number[] = [];
  const opaque: number[] = [];
  const transparent: number[] = [];
  const skipped: Record<string, number> = {};
  /** Faces without area, which are not drawn. */
  let degenerate = 0;
  const products: Record<string, number> = {};

  const addPolygon = (
    outer: Vector3[],
    holes: Vector3[][],
    colour: Colour,
  ): void => {
    if (outer.length < 3) return;
    const all = [outer, ...holes].flat();
    // Newell's method gives the normal of a polygon that is not convex.
    let normal: Vector3 = [0, 0, 0];
    for (let index = 0; index < outer.length; index += 1) {
      const a = outer[index]!;
      const b = outer[(index + 1) % outer.length]!;
      normal = [
        normal[0] + (a[1] - b[1]) * (a[2] + b[2]),
        normal[1] + (a[2] - b[2]) * (a[0] + b[0]),
        normal[2] + (a[0] - b[0]) * (a[1] + b[1]),
      ];
    }
    // A face without area draws nothing, but its points would still widen
    // the bounds. Exporters write such faces: one Bonsai roof has a face set
    // whose points all coincide at the world origin. IfcOpenShell drops them
    // too.
    let extent = 0;
    for (const vertex of outer) {
      extent = Math.max(
        extent,
        Math.abs(vertex[0] - outer[0]![0]),
        Math.abs(vertex[1] - outer[0]![1]),
        Math.abs(vertex[2] - outer[0]![2]),
      );
    }
    if (Math.hypot(...normal) <= 1e-9 * extent * extent || extent === 0) {
      degenerate += 1;
      return;
    }
    // Triangulate in the plane that the polygon covers most.
    const axis = normal.map(Math.abs);
    const drop =
      axis[0]! > axis[1]! && axis[0]! > axis[2]!
        ? 0
        : axis[1]! > axis[2]!
          ? 1
          : 2;
    const flat: number[] = [];
    for (const vertex of all) {
      flat.push(...vertex.filter((_, index) => index !== drop));
    }
    const holeStarts: number[] = [];
    let offset = outer.length;
    for (const hole of holes) {
      holeStarts.push(offset);
      offset += hole.length;
    }
    let triangles = earcut(flat, holeStarts, 2);
    if (triangles.length === 0 && holes.length === 0) {
      // A degenerate projection. A fan is better than a missing face.
      triangles = [];
      for (let index = 1; index < outer.length - 1; index += 1) {
        triangles.push(0, index, index + 1);
      }
    }
    const base = positions.length / 3;
    for (const vertex of all) {
      positions.push(...vertex);
      colors.push(colour.r, colour.g, colour.b);
    }
    // earcut picks its own winding. Each triangle gets the winding of the
    // face, so the front side of the face stays the front side.
    const target = colour.a < 1 ? transparent : opaque;
    for (let index = 0; index < triangles.length; index += 3) {
      const a = triangles[index]!;
      const b = triangles[index + 1]!;
      const c = triangles[index + 2]!;
      const p = all[a]!;
      const q = all[b]!;
      const t = all[c]!;
      const own = cross(
        [q[0] - p[0], q[1] - p[1], q[2] - p[2]],
        [t[0] - p[0], t[1] - p[1], t[2] - p[2]],
      );
      const agrees =
        own[0] * normal[0] + own[1] * normal[1] + own[2] * normal[2] >= 0;
      if (agrees) target.push(base + a, base + b, base + c);
      else target.push(base + a, base + c, base + b);
    }
  };

  const drawItem = (
    value: StepValue | undefined,
    matrix: Matrix4,
    inherited: Colour,
  ): void => {
    const item = entity(value);
    if (!item) return;
    const colour = itemColours.get(item.id) ?? inherited;

    if (item.type === "IFCMAPPEDITEM") {
      const source = entity(item.args[0]);
      const mapped = entity(source?.args[1]);
      const mappedMatrix = multiply(
        matrix,
        multiply(
          transformOperator(item.args[1]),
          placementMatrix(source?.args[0]),
        ),
      );
      for (const inner of list(mapped?.args[3])) {
        drawItem(inner, mappedMatrix, colour);
      }
      return;
    }

    const polygonal = item.type === "IFCPOLYGONALFACESET";
    const triangulated =
      item.type === "IFCTRIANGULATEDFACESET" ||
      item.type === "IFCTRIANGULATEDIRREGULARNETWORK";
    if (!polygonal && !triangulated) {
      skipped[item.type] = (skipped[item.type] ?? 0) + 1;
      return;
    }

    const coordinates = list(entity(item.args[0])?.args[0]).map((entry) =>
      transformPoint(matrix, numbers(entry) as Vector3),
    );
    // A point index list renumbers the coordinates. Indices are 1-based.
    const pnIndex = numbers(item.args[polygonal ? 3 : 4]);
    const vertexAt = (index: number): Vector3 =>
      coordinates[(pnIndex.length ? pnIndex[index - 1]! : index) - 1] ?? [
        0, 0, 0,
      ];
    const faceColour = faceColours.get(item.id);
    const colourOfFace = (face: number): Colour => {
      if (!faceColour) return colour;
      const index = faceColour.index[face];
      return (index && faceColour.colours[index - 1]) || colour;
    };

    if (triangulated) {
      list(item.args[3]).forEach((triangle, face) => {
        addPolygon(numbers(triangle).map(vertexAt), [], colourOfFace(face));
      });
      return;
    }
    list(item.args[2]).forEach((reference, face) => {
      const polygon = entity(reference);
      if (!polygon) return;
      const outer = numbers(polygon.args[0]).map(vertexAt);
      const holes =
        polygon.type === "IFCINDEXEDPOLYGONALFACEWITHVOIDS"
          ? list(polygon.args[1]).map((hole) => numbers(hole).map(vertexAt))
          : [];
      addPolygon(outer, holes, colourOfFace(face));
    });
  };

  const text_ = (value: StepValue | undefined): string | undefined =>
    value?.kind === "string" ? value.value : undefined;

  /**
   * Whether a representation is the body of its product.
   *
   * The identifier is optional in IFC, and some exporters leave it unset.
   * Then the identifier of the representation context decides, and then the
   * representation type. A footprint, an axis, or a bounding box is never a
   * body, whatever its type.
   */
  const isBody = (representation: StepEntity): boolean => {
    const identifier =
      text_(representation.args[1]) ??
      text_(entity(representation.args[0])?.args[0]);
    if (identifier !== undefined) return BODY_IDENTIFIERS.has(identifier);
    return BODY_TYPES.has(text_(representation.args[2]) ?? "");
  };

  for (const product of entities.values()) {
    const shape = entity(product.args[6]);
    if (
      shape?.type !== "IFCPRODUCTDEFINITIONSHAPE" ||
      skipTypes.has(product.type)
    ) {
      continue;
    }
    const matrix = localPlacement(product.args[5]);
    let drawn = false;
    for (const reference of list(shape.args[2])) {
      const representation = entity(reference);
      if (!representation || !isBody(representation)) continue;
      const before = positions.length;
      for (const item of list(representation!.args[3])) {
        drawItem(item, matrix, DEFAULT_COLOUR);
      }
      drawn ||= positions.length > before;
    }
    if (drawn) products[product.type] = (products[product.type] ?? 0) + 1;
  }

  const scaled = new Float32Array(positions.length);
  const min: Vector3 = [Infinity, Infinity, Infinity];
  const max: Vector3 = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 1) {
    const value = positions[index]! * metresPerUnit;
    scaled[index] = value;
    const axis = index % 3;
    if (value < min[axis]!) min[axis] = value;
    if (value > max[axis]!) max[axis] = value;
  }

  return {
    positions: scaled,
    colors: new Float32Array(colors),
    indices: new Uint32Array([...opaque, ...transparent]),
    opaqueIndexCount: opaque.length,
    bounds: { min, max },
    metresPerUnit,
    products,
    skipped,
    degenerateFaces: degenerate,
  };
}
