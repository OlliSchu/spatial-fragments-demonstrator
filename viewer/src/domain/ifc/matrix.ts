/** A 4×4 matrix in column-major order, as three.js and `gom` store it. */
export type Matrix4 = number[];
export type Vector3 = [number, number, number];

export function identity(): Matrix4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function multiply(left: Matrix4, right: Matrix4): Matrix4 {
  const result = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let index = 0; index < 4; index += 1) {
        sum += left[index * 4 + row]! * right[column * 4 + index]!;
      }
      result[column * 4 + row] = sum;
    }
  }
  return result;
}

export function transformPoint(matrix: Matrix4, point: Vector3): Vector3 {
  const [x, y, z] = point;
  return [
    matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!,
    matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!,
    matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!,
  ];
}

export function normalize(vector: Vector3): Vector3 {
  const length = Math.hypot(...vector) || 1;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

export function cross(a: Vector3, b: Vector3): Vector3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot(a: Vector3, b: Vector3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Builds a right-handed frame from a Z axis and an approximate X axis, the
 * way IFC derives the axes of a placement: X is made perpendicular to Z, and
 * Y completes the frame.
 */
export function frame(
  origin: Vector3,
  zAxis: Vector3 = [0, 0, 1],
  xHint: Vector3 = [1, 0, 0],
  scale: Vector3 = [1, 1, 1],
): Matrix4 {
  const z = normalize(zAxis);
  const projected = dot(xHint, z);
  let x = normalize([
    xHint[0] - projected * z[0],
    xHint[1] - projected * z[1],
    xHint[2] - projected * z[2],
  ]);
  // A hint parallel to Z gives no X. Any perpendicular axis will do.
  if (!Number.isFinite(x[0]) || Math.hypot(...x) < 0.5) {
    x = normalize(cross(Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], z));
  }
  const y = cross(z, x);
  return [
    x[0] * scale[0],
    x[1] * scale[0],
    x[2] * scale[0],
    0,
    y[0] * scale[1],
    y[1] * scale[1],
    y[2] * scale[1],
    0,
    z[0] * scale[2],
    z[1] * scale[2],
    z[2] * scale[2],
    0,
    origin[0],
    origin[1],
    origin[2],
    1,
  ];
}
