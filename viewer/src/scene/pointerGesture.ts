/**
 * Tells a click from a drag for a button that also drives the camera.
 *
 * The right button pans in every context (`applyControlScheme` gives it
 * `MOUSE.PAN`), so "open the menu" and "move the camera" are the same button
 * and can only be separated by how far the pointer travelled while it was
 * held (§1).
 *
 * The decision lives here, apart from the event handlers, for two reasons: the
 * handlers cannot be run without a browser, and the ordering they depend on is
 * exactly what is easy to get wrong.
 *
 * `contextmenu` cannot be the moment the decision is taken. It does not arrive
 * at a fixed point in the gesture: Chrome and Safari on macOS raise it with the
 * press, Firefox with the release, and a trackpad's two-finger tap raises it
 * with no right button reported at all. Deciding on the press reads a travel of
 * zero and opens the menu at the start of every pan, which is the behaviour
 * that kept coming back.
 *
 * So the menu is opened from the release instead — `endPress`, below — where
 * the travel is complete on every platform and input device, and `contextmenu`
 * is left to do one thing only: suppress the browser's own menu, and serve the
 * keyboard request that follows no press.
 */
export class DragGesture {
  private startX = 0;
  private startY = 0;
  private travel = 0;
  /** True while the button is down: gates movement tracking. */
  private held = false;
  /**
   * True from the press until the menu decision consumes it.
   *
   * Separate from `held` because `contextmenu` can arrive after the button is
   * released (macOS) or before it (Windows, Linux), and both orders must find
   * evidence that a press happened.
   */
  private pressed = false;
  /**
   * True from a release until the `contextmenu` that trails it is dismissed.
   *
   * Firefox raises `contextmenu` after `pointerup`, by which point the press is
   * spent and the event would otherwise look like a keyboard request and open
   * the menu a second time. One release arms this once; the next press or the
   * trailing event clears it.
   */
  private settled = false;

  constructor(private readonly thresholdPixels: number) {}

  /** The button went down. Starts a new gesture. */
  press(clientX: number, clientY: number): void {
    this.startX = clientX;
    this.startY = clientY;
    this.travel = 0;
    this.held = true;
    this.pressed = true;
    this.settled = false;
  }

  /**
   * The pointer moved. Only counted while the button is down.
   *
   * The largest distance from the press is kept, not the latest: a pan that
   * wanders away and comes back is still a pan, and comparing only the final
   * position would let it open the menu.
   */
  move(clientX: number, clientY: number): void {
    if (!this.held) return;
    this.travel = Math.max(
      this.travel,
      Math.hypot(clientX - this.startX, clientY - this.startY),
    );
  }

  /**
   * The button came up, or the gesture was cancelled. Ends the gesture and
   * answers whether it was a click that should open the menu.
   *
   * This is the only place a pointer gesture is judged, and it is reached with
   * the travel complete however the platform orders its events. A release with
   * no press behind it — the tail of a gesture that began before this viewport
   * was listening, or a second `pointercancel` — opens nothing.
   */
  endPress(): boolean {
    const clicked = this.pressed && this.travel < this.thresholdPixels;
    this.settled = this.pressed;
    this.held = false;
    this.pressed = false;
    this.travel = 0;
    return clicked;
  }

  /**
   * Whether a `contextmenu` event is a request in its own right — the
   * keyboard's Shift+F10 or menu key — rather than the platform's echo of a
   * right button that `endPress` already judged.
   *
   * Answered from this object's own state, never from the event's `button`:
   * `contextmenu` is a MouseEvent whose `button` is not reliably 2 for a right
   * click, and a trackpad's two-finger tap reports no button at all.
   *
   * A press still outstanding means the event belongs to that gesture, whether
   * the platform raised it before the release (Chrome, Safari on macOS) or
   * after it (Firefox). Either way the release decides, so this answers false.
   */
  isKeyboardRequest(): boolean {
    if (this.settled) {
      // The trailing event for the gesture just judged. Spent by reading it,
      // so a genuine keyboard request after it is still answered.
      this.settled = false;
      return false;
    }
    return !this.pressed && !this.held;
  }

  /** Test seam: how far this gesture has travelled so far. */
  travelledPixels(): number {
    return this.travel;
  }
}
