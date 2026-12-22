import { expect, it } from 'vite-plus/test';
import { T } from './projection';
import { parseTile } from './topdown-ground';
import { SHORE_TEXELS, surfField } from './topdown-surf';
import { paintedSrc, warmthCodes } from './topdown-terrain';

// Three by three: arctic land down the left, ocean in the middle and on the right.
const COLD = 'iooiooioo';

it('rounds both the tip of a headland and the crease in a bay', () => {
  // Sample 12 px along each axis from the tile corner. The painted beach cuts
  // inside a point and fills in a bay, unlike the distance to the squares.
  const diagonal = (codes: string) => {
    const f = surfField(codes, 2, 2);
    const i = SHORE_TEXELS + 1;
    return ((f.data[4 * (i * f.cols + i)] / 255 - 0.25) * T) / 0.6;
  };
  expect(diagonal('iooo')).toBeGreaterThan(19);
  expect(diagonal('iiio')).toBeLessThan(9);
});

it('gives the sea the warmth of the land near it, and none where no land is near', () => {
  expect(warmthCodes('iooiooioo', 3, 3)).toBe('000000000');
  expect(warmthCodes('eooeooeoo', 3, 3)).toBe('999999999');
  expect(warmthCodes('ooooooooo', 3, 3)).toBe('---------');
  // Between arctic and savannah the sea is in between, nearer the land that is nearer.
  const mixed = warmthCodes('iooooe', 6, 1);
  expect(Number(mixed[1])).toBeLessThan(Number(mixed[4]));
  expect(Number(mixed[1])).toBeGreaterThan(0);
});

it("names a coast's picture with its climate, and no other picture", () => {
  const shades = '-'.repeat(9);
  expect(parseTile(paintedSrc(COLD, shades, 3, 3, 1, 1)).climate).toBe('000000000');
  expect(parseTile(paintedSrc('ooooooooo', shades, 3, 3, 1, 1)).climate).toBe('');
  expect(parseTile(paintedSrc('iiiiiiiii', shades, 3, 3, 1, 1)).climate).toBe('');
});

it('draws surf on the sea tiles beside land, from a field of how far the land is', () => {
  const f = surfField(COLD, 3, 3);
  // The middle column is beside the land; the right one is a tile away from it.
  expect(f.indices.length).toBe(3 * 6);
  expect(f.positions.slice(0, 8)).toEqual([T, 0, 2 * T, 0, 2 * T, T, T, T]);
  const red = (x: number, y: number) => f.data[(y * f.cols + x) * 4];
  const K = SHORE_TEXELS;
  // Along the middle row: below the edge's value on the land, rising evenly out to sea.
  const row = Math.floor(1.5 * K);
  expect(red(K - 1, row)).toBeLessThan(0.25 * 255);
  expect(red(K, row)).toBeGreaterThan(0.25 * 255);
  for (let x = K; x < 2 * K; x++) expect(red(x + 1, row)).toBeGreaterThan(red(x, row));
  // Half a texel out from the land is 1/16 of a tile: 0.25 + 0.6/16 of full.
  expect(red(K, row)).toBe(Math.round(255 * (0.25 + 0.6 / (2 * K))));
  // The country is arctic all along.
  expect(f.data[(row * f.cols + K) * 4 + 1]).toBe(0);
});
