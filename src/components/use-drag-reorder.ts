import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { movePortfolioItemTo } from "@/lib/portfolio-order";
import { pressStep, watchPointer } from "@/components/drag-press";

// Drag to reorder a grid of tiles marked data-item-id, with plain Pointer
// Events (11 Dec 2026: a vendor asked to drag photos into order).
//
// Mouse: press and move past MOUSE_START_PX to pick the tile up.
// Touch and pen: press and hold LONG_PRESS_MS without moving to pick it up.
// Moving first is a scroll, so the press is dropped and the page scrolls as
// normal. Scrolling is only blocked once a tile is picked up (a non-passive
// touchmove listener on the grid), never with touch-action up front.
//
// While dragging, the order shown is a live preview; on release it calls
// onReorder with the new order (only if it changed). Escape or
// pointercancel puts everything back.
//
// Move, release and cancel are watched on window from the moment of the
// press (drag-press.ts), never on the tile: the live preview moves the
// tile's DOM node, which drops its pointer capture (QA, 11 Dec).

const LONG_PRESS_MS = 375;
const EDGE_PX = 64;
const MAX_SCROLL_PX = 14;
// Controls inside a tile keep working: no drag starts from them.
const NO_DRAG = "button, a, input, select, textarea, video, [data-no-drag]";

type Press = {
  id: string;
  pointerId: number;
  mouse: boolean;
  startX: number;
  startY: number;
  x: number;
  y: number;
  el: HTMLElement;
  timer: number | null;
  raf: number | null;
  unwatch: () => void;
  active: boolean;
  to: number;
};

export function useDragReorder({
  ids,
  disabled,
  onReorder,
}: {
  ids: string[];
  disabled: boolean;
  onReorder: (next: string[]) => void;
}) {
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  const press = useRef<Press | null>(null);
  const grid = useRef<HTMLElement | null>(null);
  const latest = useRef({ ids, onReorder, disabled });
  useEffect(() => {
    latest.current = { ids, onReorder, disabled };
  });

  const stop = useCallback(() => {
    const p = press.current;
    if (!p) return;
    press.current = null;
    p.unwatch();
    if (p.timer !== null) window.clearTimeout(p.timer);
    if (p.raf !== null) cancelAnimationFrame(p.raf);
    p.raf = null;
    if (p.el.isConnected && p.el.hasPointerCapture?.(p.pointerId)) p.el.releasePointerCapture(p.pointerId);
    setDrag(null);
  }, []);

  // Finds the tile under the pointer and moves the dragged one to its place.
  const retarget = useCallback(() => {
    const p = press.current;
    if (!p?.active) return;
    const over = document.elementFromPoint(p.x, p.y)?.closest<HTMLElement>("[data-item-id]");
    if (!over || !grid.current?.contains(over)) return;
    const overId = over.dataset.itemId;
    if (!overId || overId === p.id) return;
    const index = movePortfolioItemTo(latest.current.ids, p.id, p.to).indexOf(overId);
    if (index < 0 || index === p.to) return;
    p.to = index;
    setDrag({ id: p.id, to: index });
  }, []);

  // Scrolls the page while the pointer is near the top or bottom edge, so a
  // photo can be dragged past what fits on a phone screen.
  const startAutoScroll = useCallback(() => {
    const owner = press.current;
    function tick() {
      const p = press.current;
      // Ends with its own press: stop() clears press.current.
      if (!p?.active || p !== owner) return;
      const bottom = window.innerHeight - EDGE_PX;
      const dy =
        p.y < EDGE_PX
          ? -Math.ceil(((EDGE_PX - p.y) / EDGE_PX) * MAX_SCROLL_PX)
          : p.y > bottom
            ? Math.ceil(((p.y - bottom) / EDGE_PX) * MAX_SCROLL_PX)
            : 0;
      if (dy) {
        window.scrollBy(0, dy);
        retarget();
      }
      p.raf = requestAnimationFrame(tick);
    }
    tick();
  }, [retarget]);

  const pickUp = useCallback(() => {
    const p = press.current;
    if (!p || p.active) return;
    p.timer = null;
    p.active = true;
    p.to = latest.current.ids.indexOf(p.id);
    try {
      // Nice to have, but the drag doesn't depend on it: window listeners
      // see every move and the release.
      p.el.setPointerCapture(p.pointerId);
    } catch {
      // The pointer is already gone (lifted between the timer and now).
    }
    setDrag({ id: p.id, to: p.to });
    startAutoScroll();
  }, [startAutoScroll]);

  // Once a tile is picked up on a touch screen, the finger drags it instead
  // of scrolling. Registered up front (and non-passive) so the browser waits
  // for it; it only cancels while a drag is active.
  const gridRef = useCallback((node: HTMLElement | null) => {
    grid.current = node;
    if (!node) return;
    const block = (e: TouchEvent) => {
      if (press.current?.active && e.cancelable) e.preventDefault();
    };
    node.addEventListener("touchmove", block, { passive: false });
    return () => {
      node.removeEventListener("touchmove", block);
      grid.current = null;
    };
  }, []);

  useEffect(() => {
    if (!drag) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drag, stop]);

  useEffect(() => stop, [stop]);

  // A release: saves the new order if the photo was picked up and moved.
  const finish = useCallback(() => {
    const p = press.current;
    if (!p) return;
    const { active, id, to } = p;
    stop();
    const { ids: current, onReorder: save, disabled: off } = latest.current;
    if (!active || off) return;
    const next = movePortfolioItemTo(current, id, to);
    if (next.some((x, i) => x !== current[i])) save(next);
  }, [stop]);

  const move = useCallback(
    (at: { x: number; y: number }) => {
      const p = press.current;
      if (!p) return;
      p.x = at.x;
      p.y = at.y;
      const step = pressStep(p, at.x, at.y);
      if (step === "scroll") return stop(); // moved before the hold: a scroll, not a drag
      if (step === "pickup") pickUp();
      if (press.current?.active) retarget();
    },
    [pickUp, retarget, stop]
  );

  function onPointerDown(e: ReactPointerEvent<HTMLElement>) {
    const id = e.currentTarget.dataset.itemId;
    if (!id || disabled || !e.isPrimary) return;
    const mouse = e.pointerType === "mouse";
    if (mouse && e.button !== 0) return;
    if ((e.target as Element).closest(NO_DRAG)) return;
    // A press that somehow never ended must not block this one.
    if (press.current) stop();
    press.current = {
      id,
      pointerId: e.pointerId,
      mouse,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      el: e.currentTarget,
      timer: mouse ? null : window.setTimeout(pickUp, LONG_PRESS_MS),
      raf: null,
      // Move, release and cancel come from window, whatever is under the
      // pointer and wherever the tile's node has moved.
      unwatch: watchPointer(window, e.pointerId, { move, end: finish, cancel: stop }),
      active: false,
      to: -1,
    };
    // Keeps mouse moves coming when the pointer leaves the browser window.
    if (mouse) e.currentTarget.setPointerCapture(e.pointerId);
  }

  const dragging = disabled ? null : drag;
  return {
    /** The order to show: a live preview while dragging. */
    order: dragging ? movePortfolioItemTo(ids, dragging.id, dragging.to) : ids,
    draggingId: dragging?.id ?? null,
    gridRef,
    /** Spread on each tile that can be dragged, next to data-item-id={id}. */
    tileHandlers: {
      onPointerDown,
      // No "Save image" menu or callout from the long press.
      onContextMenu: (e: { preventDefault: () => void }) => {
        if (press.current) e.preventDefault();
      },
    },
  };
}
