/**
 * Time-ordered event queue: a binary min-heap on (t, seq). `seq` is the insertion order, so
 * events at the same instant run first-in first-out and a run is fully deterministic.
 */
export class EventQueue {
  constructor() {
    this.items = [];
    this.seq = 0;
  }

  get size() {
    return this.items.length;
  }

  /** Add an event ({ t, type, ... }). Returns it with its sequence number set. */
  push(event) {
    event.seq = this.seq++;
    const items = this.items;
    items.push(event);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!before(items[i], items[parent])) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
    return event;
  }

  peek() {
    return this.items[0];
  }

  /** Remove and return the earliest event, or undefined when empty. */
  pop() {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < items.length && before(items[l], items[m])) m = l;
        if (r < items.length && before(items[r], items[m])) m = r;
        if (m === i) break;
        [items[i], items[m]] = [items[m], items[i]];
        i = m;
      }
    }
    return top;
  }
}

const before = (a, b) => a.t < b.t || (a.t === b.t && a.seq < b.seq);
