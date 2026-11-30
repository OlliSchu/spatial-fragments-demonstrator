import { Euler, Vector3, type Camera } from "three";

/**
 * Pointer-lock walk-through navigation (§11).
 *
 * The one alternative to the standard controls, and the only mode the viewer
 * has: everything else — hover, cycling, selection, the query menu — works
 * without a mode switch. This exists because walking a building is a different
 * question from orbiting a model, not because picking needs a mode.
 *
 * Movement is delta-time based, so a slow frame moves the same distance as a
 * fast one rather than a smaller one.
 */

export interface FpsSpeeds {
  /** Scene units per second while walking. */
  base: number;
  /** Multiplier applied while Shift is held. */
  sprint: number;
  /** Units per second for Q/E and C/Space. Defaults to `base`. */
  vertical?: number;
}

/** The keys that mean each direction, so a layout is stated once. */
const MOVEMENT_KEYS = new Map<string, keyof MovementState>([
  ["KeyW", "forward"],
  ["KeyS", "backward"],
  ["KeyA", "left"],
  ["KeyD", "right"],
  ["KeyQ", "down"],
  ["KeyC", "down"],
  ["KeyE", "up"],
  ["Space", "up"],
]);

interface MovementState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
}

/** How far a pixel of mouse movement turns the view, in radians. */
const LOOK_SENSITIVITY = 0.0022;

/** Just short of straight up and down, so the view cannot invert. */
const MAXIMUM_PITCH = Math.PI / 2 - 0.001;

export class FpsControls {
  private readonly movement: MovementState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    up: false,
    down: false,
  };
  private sprinting = false;
  private active = false;
  private lastFrameAt = 0;
  /**
   * The camera's orientation as yaw and pitch, held apart from the camera.
   *
   * Accumulating mouse movement onto the camera's own quaternion lets roll
   * creep in, which tilts the horizon of a walk-through. Z is up in this
   * viewer, so yaw turns about Z and pitch about the camera's own X.
   */
  private readonly orientation = new Euler(Math.PI / 2, 0, 0, "ZYX");
  private readonly disposers: Array<() => void> = [];

  constructor(
    private readonly camera: () => Camera,
    private readonly domElement: HTMLElement,
    private readonly speeds: FpsSpeeds,
    /** Called when pointer lock ends for any reason, including Escape. */
    private readonly onExit: () => void,
    /** Called each frame with the camera's position, for the overlay. */
    private readonly onMove?: (position: Vector3) => void,
  ) {}

  isActive(): boolean {
    return this.active;
  }

  /** Asks for pointer lock. The mode only truly starts once it is granted. */
  async enter(): Promise<void> {
    if (this.active) return;
    this.bind();
    try {
      await this.domElement.requestPointerLock();
    } catch {
      // A browser can refuse the lock (no user gesture, or a policy). The
      // listeners are removed again rather than left waiting for a change
      // event that will never come.
      this.release();
      throw new Error(
        "The browser refused pointer lock. Click the viewer, then try again.",
      );
    }
  }

  /** Leaves the mode, releasing the lock if this control still holds it. */
  exit(): void {
    if (document.pointerLockElement === this.domElement) {
      document.exitPointerLock();
      return;
    }
    this.release();
  }

  /**
   * Advances the camera for one frame.
   *
   * Returns `false` when the mode is not running, so the caller can leave the
   * orbit controls in charge without asking twice.
   */
  update(): boolean {
    if (!this.active) return false;
    const now = performance.now();
    // Clamped: a tab that was in the background returns with a huge delta,
    // which would teleport the camera across the building on the first frame.
    const delta = Math.min((now - this.lastFrameAt) / 1000, 0.1);
    this.lastFrameAt = now;

    const camera = this.camera();
    const speed =
      this.speeds.base * (this.sprinting ? this.speeds.sprint : 1) * delta;
    const verticalSpeed =
      (this.speeds.vertical ?? this.speeds.base) *
      (this.sprinting ? this.speeds.sprint : 1) *
      delta;

    const forward = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const step = new Vector3();
    if (this.movement.forward) step.addScaledVector(forward, speed);
    if (this.movement.backward) step.addScaledVector(forward, -speed);
    if (this.movement.right) step.addScaledVector(right, speed);
    if (this.movement.left) step.addScaledVector(right, -speed);
    // Vertical movement is along the world's up, not the camera's: looking at
    // the floor and pressing "up" should still rise, not fly forward.
    if (this.movement.up) step.z += verticalSpeed;
    if (this.movement.down) step.z -= verticalSpeed;

    if (step.lengthSq() > 0) {
      camera.position.add(step);
      this.onMove?.(camera.position);
    }
    return true;
  }

  private bind(): void {
    const onPointerLockChange = (): void => {
      const locked = document.pointerLockElement === this.domElement;
      if (locked) {
        this.active = true;
        this.lastFrameAt = performance.now();
        this.syncOrientationFromCamera();
        return;
      }
      // Escape releases the lock without any key event reaching this page, so
      // the browser's own change event is the only reliable exit signal.
      this.release();
      this.onExit();
    };
    const onMouseMove = (event: MouseEvent): void => {
      if (!this.active) return;
      this.orientation.z -= event.movementX * LOOK_SENSITIVITY;
      this.orientation.x -= event.movementY * LOOK_SENSITIVITY;
      this.orientation.x = Math.max(
        0.001,
        Math.min(Math.PI - 0.001, this.orientation.x),
      );
      this.camera().quaternion.setFromEuler(this.orientation);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!this.active) return;
      // Movement must not fire while the user is typing (§11). Pointer lock
      // normally rules that out, but a field can still hold focus underneath.
      if (isTextEntry(event.target)) return;
      const direction = MOVEMENT_KEYS.get(event.code);
      if (direction) {
        // Space would otherwise scroll the page beneath the locked viewer.
        event.preventDefault();
        this.movement[direction] = true;
      }
      if (event.shiftKey) this.sprinting = true;
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      const direction = MOVEMENT_KEYS.get(event.code);
      if (direction) this.movement[direction] = false;
      if (!event.shiftKey) this.sprinting = false;
    };
    // A window that loses focus never delivers the matching keyup, which
    // leaves the camera drifting forever once focus returns.
    const onBlur = (): void => this.stopMoving();

    document.addEventListener("pointerlockchange", onPointerLockChange);
    document.addEventListener("mousemove", onMouseMove);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    this.disposers.push(
      () =>
        document.removeEventListener("pointerlockchange", onPointerLockChange),
      () => document.removeEventListener("mousemove", onMouseMove),
      () => window.removeEventListener("keydown", onKeyDown),
      () => window.removeEventListener("keyup", onKeyUp),
      () => window.removeEventListener("blur", onBlur),
    );
  }

  /** Reads the camera's current facing, so entering the mode does not snap. */
  private syncOrientationFromCamera(): void {
    this.orientation.setFromQuaternion(this.camera().quaternion, "ZYX");
  }

  private stopMoving(): void {
    for (const key of Object.keys(this.movement) as Array<
      keyof MovementState
    >) {
      this.movement[key] = false;
    }
    this.sprinting = false;
  }

  /** Detaches every listener. Safe to call more than once. */
  private release(): void {
    this.active = false;
    this.stopMoving();
    for (const disposer of this.disposers.splice(0)) disposer();
  }

  dispose(): void {
    this.exit();
    this.release();
  }
}

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}
