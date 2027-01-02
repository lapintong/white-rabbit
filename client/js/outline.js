// Tidies the outline of a person: loose pieces of the room go, and small holes in the person close.

const SURE = 128, MAYBE = 30; // from 0 to 255: more likely the person than the room, and not clearly the room
const LOOSE = 0.012, HOLE = 0.004; // parts of the picture: a smaller piece isn't a person or a hand, and a larger gap is a view past an arm

/** Changes `mask` in place and returns it. */
export function tidy(mask, width, height) {
  const seen = new Uint8Array(mask.length), piece = new Int32Array(mask.length);
  /** Collects everything connected to a dot for which `inside` holds. */
  const collect = (start, inside) => {
    let size = 1, sure = 0, edge = false;
    piece[0] = start;
    seen[start] = 1;
    for (let i = 0; i < size; i++) {
      const p = piece[i], x = p % width;
      if (mask[p] >= SURE) sure++;
      if (x === 0 || x === width - 1 || p < width || p >= mask.length - width) edge = true;
      const add = (q) => { if (!seen[q] && inside(mask[q])) { seen[q] = 1; piece[size++] = q; } };
      if (x > 0) add(p - 1);
      if (x < width - 1) add(p + 1);
      if (p >= width) add(p - width);
      if (p < mask.length - width) add(p + width);
    }
    return { size, sure, edge };
  };
  const each = (inside, act) => {
    seen.fill(0);
    for (let p = 0; p < mask.length; p++) if (!seen[p] && inside(mask[p])) act(collect(p, inside));
  };
  const fill = (size, value) => { for (let i = 0; i < size; i++) mask[piece[i]] = value; };
  each((v) => v >= MAYBE, ({ size, sure }) => { if (sure < LOOSE * mask.length) fill(size, 0); });
  each((v) => v < SURE, ({ size, edge }) => { if (!edge && size < HOLE * mask.length) fill(size, 255); });
  return mask;
}

/** From 0, which hides more of the room, to 1, which keeps more of the person. */
export const EDGE = 0.2;
/** How sure the model must be before a dot starts to show, and before it shows fully. */
export const limits = (edge = EDGE) => [0.65 - 0.6 * edge, 0.9 - 0.55 * edge];
