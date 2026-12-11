import { describe, expect, it, vi } from "vitest";
import { pressStep, watchPointer } from "@/components/drag-press";

// QA 11 Dec: reordering the preview moves the dragged tile's DOM node, which
// drops its pointer capture, so a release outside any tile never reached the
// tile's handlers and the drag stayed stuck. The end of a press is now
// watched on window, by pointerId.

function pointer(type: string, init: { pointerId: number; x?: number; y?: number; pointerType?: string; buttons?: number }) {
  return Object.assign(new Event(type), {
    pointerId: init.pointerId,
    clientX: init.x ?? 0,
    clientY: init.y ?? 0,
    pointerType: init.pointerType ?? "touch",
    buttons: init.buttons ?? 1,
  });
}

function setup() {
  const target = new EventTarget();
  const handlers = { move: vi.fn(), end: vi.fn(), cancel: vi.fn() };
  const unwatch = watchPointer(target, 7, handlers);
  return { target, handlers, unwatch };
}

describe("watchPointer", () => {
  it("ends the press on a pointerup anywhere on the page (not just on a tile)", () => {
    const { target, handlers } = setup();
    target.dispatchEvent(pointer("pointermove", { pointerId: 7, x: 10, y: 20 }));
    expect(handlers.move).toHaveBeenCalledWith({ x: 10, y: 20 });
    target.dispatchEvent(pointer("pointerup", { pointerId: 7, x: 30, y: 40 }));
    expect(handlers.end).toHaveBeenCalledWith({ x: 30, y: 40 });
  });

  it("stops listening once the press has ended", () => {
    const { target, handlers } = setup();
    target.dispatchEvent(pointer("pointerup", { pointerId: 7 }));
    target.dispatchEvent(pointer("pointerup", { pointerId: 7 }));
    target.dispatchEvent(pointer("pointermove", { pointerId: 7 }));
    expect(handlers.end).toHaveBeenCalledTimes(1);
    expect(handlers.move).not.toHaveBeenCalled();
  });

  it("cancels on pointercancel", () => {
    const { target, handlers } = setup();
    target.dispatchEvent(pointer("pointercancel", { pointerId: 7 }));
    expect(handlers.cancel).toHaveBeenCalledTimes(1);
    expect(handlers.end).not.toHaveBeenCalled();
  });

  it("ignores other pointers (a second finger)", () => {
    const { target, handlers } = setup();
    target.dispatchEvent(pointer("pointermove", { pointerId: 8 }));
    target.dispatchEvent(pointer("pointerup", { pointerId: 8 }));
    target.dispatchEvent(pointer("pointercancel", { pointerId: 8 }));
    expect(handlers.move).not.toHaveBeenCalled();
    expect(handlers.end).not.toHaveBeenCalled();
    expect(handlers.cancel).not.toHaveBeenCalled();
  });

  it("ends a mouse drag whose button was released outside the browser", () => {
    const { target, handlers } = setup();
    target.dispatchEvent(pointer("pointermove", { pointerId: 7, pointerType: "mouse", buttons: 0, x: 5, y: 6 }));
    expect(handlers.end).toHaveBeenCalledWith({ x: 5, y: 6 });
    expect(handlers.move).not.toHaveBeenCalled();
  });

  it("can be stopped from outside (Escape, unmount)", () => {
    const { target, handlers, unwatch } = setup();
    unwatch();
    target.dispatchEvent(pointer("pointerup", { pointerId: 7 }));
    expect(handlers.end).not.toHaveBeenCalled();
  });
});

describe("pressStep", () => {
  const start = { startX: 0, startY: 0 };

  it("picks up a mouse press after 6px of movement", () => {
    expect(pressStep({ ...start, mouse: true, active: false }, 3, 3)).toBe("wait");
    expect(pressStep({ ...start, mouse: true, active: false }, 7, 0)).toBe("pickup");
  });

  it("treats touch movement before the hold as a scroll", () => {
    expect(pressStep({ ...start, mouse: false, active: false }, 5, 5)).toBe("wait");
    expect(pressStep({ ...start, mouse: false, active: false }, 0, 9)).toBe("scroll");
  });

  it("keeps dragging once picked up, however far it moves", () => {
    expect(pressStep({ ...start, mouse: false, active: true }, 0, 500)).toBe("drag");
    expect(pressStep({ ...start, mouse: true, active: true }, 1, 1)).toBe("drag");
  });
});
