// The parts of drag-to-reorder that don't need React or a real DOM, so they
// can be unit-tested (see use-drag-reorder.ts).

export const MOUSE_START_PX = 6;
export const TOUCH_SLOP_PX = 8;

type PointerLike = Event & { pointerId: number; clientX: number; clientY: number; pointerType?: string; buttons?: number };

/**
 * Follows one pointer from press to release on `target` (window in the app).
 * The end of a drag can't rely on the tile: reordering the preview moves the
 * tile's DOM node, which drops its pointer capture, so a release away from
 * the tiles never reaches it (QA, 11 Dec). Stops listening by itself on
 * release or cancel; the returned function stops it early.
 */
export function watchPointer(
  target: EventTarget,
  pointerId: number,
  on: {
    move: (at: { x: number; y: number }) => void;
    end: (at: { x: number; y: number }) => void;
    cancel: () => void;
  }
): () => void {
  const mine = (e: Event): e is PointerLike => (e as PointerLike).pointerId === pointerId;
  const at = (e: PointerLike) => ({ x: e.clientX, y: e.clientY });

  function onMove(e: Event) {
    if (!mine(e)) return;
    // The mouse button came up outside the browser: no pointerup arrives.
    if (e.pointerType === "mouse" && e.buttons === 0) {
      unwatch();
      on.end(at(e));
      return;
    }
    on.move(at(e));
  }
  function onUp(e: Event) {
    if (!mine(e)) return;
    unwatch();
    on.end(at(e));
  }
  function onCancel(e: Event) {
    if (!mine(e)) return;
    unwatch();
    on.cancel();
  }
  function unwatch() {
    target.removeEventListener("pointermove", onMove);
    target.removeEventListener("pointerup", onUp);
    target.removeEventListener("pointercancel", onCancel);
  }

  target.addEventListener("pointermove", onMove);
  target.addEventListener("pointerup", onUp);
  target.addEventListener("pointercancel", onCancel);
  return unwatch;
}

/**
 * What a pointer move means for a press: a mouse picks the tile up after
 * MOUSE_START_PX; touch moving more than TOUCH_SLOP_PX before the long press
 * is a scroll; once picked up it's a drag.
 */
export function pressStep(
  press: { startX: number; startY: number; mouse: boolean; active: boolean },
  x: number,
  y: number
): "wait" | "pickup" | "scroll" | "drag" {
  if (press.active) return "drag";
  const moved = Math.hypot(x - press.startX, y - press.startY);
  if (press.mouse) return moved > MOUSE_START_PX ? "pickup" : "wait";
  return moved > TOUCH_SLOP_PX ? "scroll" : "wait";
}
