// Where each computer sits on the house map: this computer in the middle, awake ones on the inner
// ring, asleep ones further out, and computers found on the network (not saved yet) on the edge.
// Positions come from each item's seed (its MAC), so a computer keeps its place between checks.

export type Ring = 0 | 1 | 2;
export type MapItem = { key: string; ring: Ring; seed: string };
export type Point = { x: number; y: number };

/** How far out each ring is, as a share of the space from the centre to the edge. */
export const RING_SCALE = [0.42, 0.72, 1] as const;

/** A stable number in [0, 1) from a string (FNV-1a). */
export function hash(seed: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0x100000000;
}

/** The ellipse each ring is drawn on, for a map `w`×`h` with room left for labels. */
export function rings(w: number, h: number, pad = { x: 100, y: 88 }) {
  const rx = Math.max(60, w / 2 - pad.x);
  const ry = Math.max(60, h / 2 - pad.y);
  return RING_SCALE.map((k) => ({ rx: rx * k, ry: ry * k }));
}

const TOP = -Math.PI / 2;
const TURNS = 48;
/** A node is about this big on screen (tile, name and status): distances are measured in node sizes. */
const NODE = { w: 190, h: 110 };

const gap = (a: Point, b: Point) => Math.hypot((a.x - b.x) / NODE.w, (a.y - b.y) / NODE.h);

export function layout(items: MapItem[], w: number, h: number): Record<string, Point> {
  const cx = w / 2;
  const cy = h / 2;
  const ellipses = rings(w, h);
  const out: Record<string, Point> = {};
  // Places already taken: this computer and its name, the ring labels, and the map's corners (title, legend, chip).
  const taken: Point[] = [
    { x: cx, y: cy },
    { x: cx, y: cy + 70 }, // its name, under it
    ...ellipses.map((e) => ({ x: cx, y: cy - e.ry })),
    { x: 120, y: 30 },
    { x: 150, y: h - 20 },
    { x: w - 160, y: h - 20 },
  ];
  for (const ring of [0, 1, 2] as const) {
    const here = items.filter((i) => i.ring === ring).sort((a, b) => hash(a.seed) - hash(b.seed) || a.key.localeCompare(b.key));
    if (!here.length) continue;
    const { rx, ry } = ellipses[ring];
    const at = (angle: number): Point => ({ x: Math.round(cx + rx * Math.cos(angle)), y: Math.round(cy + ry * Math.sin(angle)) });
    // Evenly spaced around the ring, turned to sit as far as possible from everything already placed.
    const step = (2 * Math.PI) / here.length;
    let best = TOP;
    let bestGap = -1;
    for (let k = 0; k < TURNS; k++) {
      const start = TOP + (k * step) / TURNS;
      const nearest = Math.min(...here.map((_, i) => Math.min(...taken.map((t) => gap(at(start + i * step), t)))));
      if (nearest > bestGap + 1e-9) {
        bestGap = nearest;
        best = start;
      }
    }
    here.forEach((item, i) => {
      const p = at(best + i * step);
      taken.push(p);
      out[item.key] = p;
    });
  }
  return out;
}
