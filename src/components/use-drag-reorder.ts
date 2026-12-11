import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { movePortfolioItemTo } from "@/lib/portfolio-order";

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

const MOUSE_START_PX = 6;
const LONG_PRESS_MS = 375;
const TOUCH_SLOP_PX = 8;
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
  const latest = useRef({ ids, onReorder });
  useEffect(() => {
    latest.current = { ids, onReorder };
  });

  const stop = useCallback(() => {
    const p = press.current;
    if (!p) return;
    press.current = null;
    if (p.timer !== null) window.clearTimeout(p.timer);
    if (p.raf !== null) cancelAnimationFrame(p.raf);
    if (p.el.hasPointerCapture?.(p.pointerId)) p.el.releasePointerCapture(p.pointerId);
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
    function tick() {
      const p = press.current;
      if (!p?.active) return;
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

  function onPointerDown(e: ReactPointerEvent<HTMLElement>) {
    const id = e.currentTarget.dataset.itemId;
    if (!id || disabled || press.current || !e.isPrimary) return;
    const mouse = e.pointerType === "mouse";
    if (mouse && e.button !== 0) return;
    if ((e.target as Element).closest(NO_DRAG)) return;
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
      active: false,
      to: -1,
    };
    // Keeps mouse moves coming even when the pointer leaves the tile.
    if (mouse) e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: ReactPointerEvent<HTMLElement>) {
    const p = press.current;
    if (!p || e.pointerId !== p.pointerId) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (!p.active) {
      const moved = Math.hypot(p.x - p.startX, p.y - p.startY);
      if (p.mouse && moved > MOUSE_START_PX) pickUp();
      else if (!p.mouse && moved > TOUCH_SLOP_PX) stop(); // a scroll, not a drag
      if (!press.current?.active) return;
    }
    e.preventDefault();
    retarget();
  }

  function onPointerUp(e: ReactPointerEvent<HTMLElement>) {
    const p = press.current;
    if (!p || e.pointerId !== p.pointerId) return;
    const { active, id, to } = p;
    stop();
    if (!active || disabled) return;
    const { ids: current, onReorder: save } = latest.current;
    const next = movePortfolioItemTo(current, id, to);
    if (next.some((x, i) => x !== current[i])) save(next);
  }

  function onPointerCancel(e: ReactPointerEvent<HTMLElement>) {
    if (press.current?.pointerId === e.pointerId) stop();
  }

  const dragging = disabled ? null : drag;
  return {
    /** The order to show: a live preview while dragging. */
    order: dragging ? movePortfolioItemTo(ids, dragging.id, dragging.to) : ids,
    draggingId: dragging?.id ?? null,
    gridRef,
    /** Spread on each tile, next to data-item-id={id}. */
    tileHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      // Taking capture from the <img> (touch captures it implicitly) fires
      // this on the img and it bubbles here: only the tile's own loss counts.
      onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => {
        if (e.target === e.currentTarget) onPointerCancel(e);
      },
      // No "Save image" menu or callout from the long press.
      onContextMenu: (e: { preventDefault: () => void }) => {
        if (press.current) e.preventDefault();
      },
    },
  };
}
