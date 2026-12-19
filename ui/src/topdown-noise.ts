// Numbers that look random but are the same every time, for the Top-down view's painted terrain: what is scattered or
// bent by them is the same whenever a tile is drawn, and runs on unbroken from tile to tile.

/** A number in 0..1 from three whole numbers. */
export const rnd = (x: number, y: number, n: number) => {
  let s = Math.imul(x + 7919, 2246822519) ^ Math.imul(y + 104729, 3266489917) ^ Math.imul(n + 1, 374761393);
  s = Math.imul(s ^ (s >>> 15), 2246822519);
  s = Math.imul(s ^ (s >>> 13), 3266489917);
  return ((s ^ (s >>> 16)) >>> 0) / 4294967296;
};
/** Smooth noise in -1..1, one bump to a unit. */
export const noise = (x: number, y: number, n: number) => {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [u, v] = [ease(x - ix), ease(y - iy)];
  const at = (dx: number, dy: number) => rnd(ix + dx, iy + dy, n);
  return ((at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v) * 2 - 1;
};
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
