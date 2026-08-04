export interface KnobOpts {
  min: number;
  max: number;
  bipolar?: boolean;
  /** Called with the new value while dragging/wheeling. `big` = coarse step. */
  onChange: (value: number, big: boolean) => void;
  /** Called when interaction starts/ends (for p-lock hold semantics). */
  onStart?: () => void;
  onEnd?: () => void;
  isBig?: () => boolean;
}

/** A draggable knob/encoder bound to a numeric range. */
export class Knob {
  private value = 0;
  private dragging = false;
  private lastY = 0;
  private acc = 0;

  constructor(private el: HTMLElement, private opts: KnobOpts) {
    el.addEventListener("pointerdown", this.onDown);
    el.addEventListener("wheel", this.onWheel, { passive: false });
    el.addEventListener("dblclick", this.onDbl);
  }

  setValue(v: number) {
    this.value = v;
    this.render();
  }
  getValue() {
    return this.value;
  }

  private range() {
    return this.opts.max - this.opts.min;
  }

  private render() {
    const t = (this.value - this.opts.min) / this.range();
    const rot = -135 + t * 270;
    this.el.style.setProperty("--rot", `${rot}deg`);
  }

  private onDown = (e: PointerEvent) => {
    e.preventDefault();
    this.dragging = true;
    this.lastY = e.clientY;
    this.acc = 0;
    this.el.setPointerCapture(e.pointerId);
    this.opts.onStart?.();
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
  };

  private onMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    const dy = this.lastY - e.clientY;
    this.lastY = e.clientY;
    const big = this.opts.isBig?.() ?? e.shiftKey;
    // sensitivity: full range over ~220px of travel (finer with modifier off)
    const perPx = this.range() / 220;
    this.acc += dy * perPx;
    if (Math.abs(this.acc) >= (big ? 1 : 0.25)) {
      let next = this.value + this.acc;
      this.acc = 0;
      next = Math.max(this.opts.min, Math.min(this.opts.max, next));
      this.value = next;
      this.render();
      this.opts.onChange(Math.round(next), big);
    }
  };

  private onUp = (e: PointerEvent) => {
    this.dragging = false;
    try {
      this.el.releasePointerCapture(e.pointerId);
    } catch {}
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    this.opts.onEnd?.();
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const big = this.opts.isBig?.() ?? e.shiftKey;
    const dir = e.deltaY < 0 ? 1 : -1;
    const stepSize = big ? Math.max(1, Math.round(this.range() / 24)) : 1;
    let next = this.value + dir * stepSize;
    next = Math.max(this.opts.min, Math.min(this.opts.max, next));
    if (next !== this.value) {
      this.value = next;
      this.render();
      this.opts.onChange(next, big);
    }
  };

  private onDbl = () => {
    // double-click resets bipolar knobs to center
    if (this.opts.bipolar) {
      this.value = 0;
      this.render();
      this.opts.onChange(0, false);
    }
  };
}
