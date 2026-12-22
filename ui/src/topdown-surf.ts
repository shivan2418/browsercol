// The surf of the Top-down view (#530): waves that come in to the beach and run out on it, drawn by a shader over
// the painted coast. One mesh of the sea tiles beside land, and one small texture of the whole map that says how
// far each point is from the land and how warm the country is.
import { BufferImageSource, Geometry } from 'pixi.js';
import { ShaderSurface } from './map-water';
import { T } from './projection';
import { rank } from './topdown-ground';
import { warmthCodes } from './topdown-terrain';

/** Texels of the shore field to a tile, across and down. */
export const SHORE_TEXELS = 8;
/** The field's red is 0.25 at the land's edge and grows by 0.6 a tile out to sea. */
const [EDGE, PER_TILE] = [0.25, 0.6];

/**
 * The shore of a map, from every tile's code (groundCodes): a field of the whole map, SHORE_TEXELS to a tile, whose
 * red is the rounded distance to land, blue the original distance and green how warm the
 * country is there; and a square for every sea tile with land beside it.
 */
export function surfField(codes: string, w: number, h: number) {
  const K = SHORE_TEXELS;
  const [cols, rows] = [w * K, h * K];
  const land = new Uint8Array(w * h);
  const sea = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    land[i] = rank(codes[i]) >= 0 ? 1 : 0;
    sea[i] = codes[i] === 'o' || codes[i] === 's' ? 1 : 0;
  }
  const warmth = warmthCodes(codes, w, h);
  const warm = (x: number, y: number) => {
    const c = warmth[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    return c === '-' ? -1 : Number(c) / 9;
  };
  const data = new Uint8Array(cols * rows * 4);
  const positions: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // The tiles round this one that the distance is to: land for the sea, anything else for the land.
      const others: number[] = [];
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          if (land[ny * w + nx] !== land[i]) others.push(nx, ny);
        }
      const coast = sea[i] === 1 && others.length > 0;
      if (coast) {
        const v = positions.length / 2;
        positions.push(x * T, y * T, (x + 1) * T, y * T, (x + 1) * T, (y + 1) * T, x * T, (y + 1) * T);
        uv.push(x / w, y / h, (x + 1) / w, y / h, (x + 1) / w, (y + 1) / h, x / w, (y + 1) / h);
        indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
      }
      for (let ty = 0; ty < K; ty++)
        for (let tx = 0; tx < K; tx++) {
          const [px, py] = [x + (tx + 0.5) / K, y + (ty + 0.5) / K];
          let d = 1.25;
          for (let n = 0; n < others.length; n += 2) {
            const ox = Math.max(others[n] - px, 0, px - others[n] - 1);
            const oy = Math.max(others[n + 1] - py, 0, py - others[n + 1] - 1);
            d = Math.min(d, Math.hypot(ox, oy));
          }
          // Warmth between the tiles' middles; a tile with no land near counts as its neighbour does.
          const [fx, fy] = [px - 0.5, py - 0.5];
          const [x0, y0] = [Math.floor(fx), Math.floor(fy)];
          let [sum, total] = [0, 0];
          for (let cy = 0; cy < 2; cy++)
            for (let cx = 0; cx < 2; cx++) {
              const t = warm(x0 + cx, y0 + cy);
              if (t < 0) continue;
              const k = (cx ? fx - x0 : 1 - fx + x0) * (cy ? fy - y0 : 1 - fy + y0);
              sum += t * k;
              total += k;
            }
          const p = ((y * K + ty) * cols + x * K + tx) * 4;
          data[p + 2] = Math.round(255 * Math.min(1, Math.max(0, EDGE + PER_TILE * (land[i] ? -d : d))));
          data[p + 1] = Math.round(255 * (total > 0 ? sum / total : 1));
        }
    }
  // A binomial blur of the signed distance leaves a straight slope alone but cuts
  // across a headland and fills in a bay. Work across tile boundaries, using alpha
  // for the horizontal pass. Six coin flips give a spread of about ten map pixels.
  const weights = [1, 6, 15, 20, 15, 6, 1];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      let sum = 0;
      for (let k = -3; k <= 3; k++) {
        const sx = Math.max(0, Math.min(cols - 1, x + k));
        sum += weights[k + 3] * data[(y * cols + sx) * 4 + 2];
      }
      data[(y * cols + x) * 4 + 3] = Math.round(sum / 64);
    }
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      let sum = 0;
      for (let k = -3; k <= 3; k++) {
        const sy = Math.max(0, Math.min(rows - 1, y + k));
        sum += weights[k + 3] * data[(sy * cols + x) * 4 + 3];
      }
      data[(y * cols + x) * 4] = Math.round(sum / 64);
    }
  return { cols, rows, data, positions, uv, indices };
}

const vertex = /* glsl */ `precision highp float;
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;
out vec2 vMap;
out float vAA;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
  mat3 model = uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((uProjectionMatrix * model * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vMap = aPosition;
  vUV = aUV;
  vAA = max(0.5, 0.7 / length(model[0].xy));
}`;

// The beach lies inside the sea's tile: the painted waterline is about WATERLINE pixels out from the land's tiles.
const fragment = /* glsl */ `precision highp float;
in vec2 vUV;
in vec2 vMap;
in float vAA;
out vec4 finalColor;
uniform sampler2D uShore;
uniform float uTime;
const float WATERLINE = 11.5;
// A wave is SPACING pixels behind the one before it and comes in every PERIOD seconds.
const float SPACING = 16.0;
const float PERIOD = 7.5;
float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec4 f = texture(uShore, vUV);
  vec2 d = (f.rb - ${EDGE.toFixed(2)}) / ${PER_TILE.toFixed(2)} * ${T}.0;
  if (d.y < 2.0 || d.x > 40.0) { finalColor = vec4(0.0); return; }
  float warm = f.g;
  float x = d.x - WATERLINE + 2.8 * (vnoise(vMap / 15.0) - 0.5);
  // Keep each breaker together from four pixels ahead to twelve behind.
  // Both ends are transparent where the wave number and foam pattern change.
  float lag = 1.6 * vnoise(vMap / 82.0) + 0.38 * vnoise(vMap / 29.0 + 9.0);
  float phase = (x + 4.0) / SPACING + uTime / PERIOD + lag;
  float id = floor(phase);
  float behind = fract(phase) * SPACING - 4.0;
  float crest = x - behind;
  float surge = 1.0 - smoothstep(0.0, 8.0, crest);
  float strength = smoothstep(-8.0, -2.0, crest) * (1.0 - smoothstep(5.0, 15.0, crest));
  // Short ripples spread out as they break, leaving flecks in the wash.
  float patchiness = vnoise(vMap / 18.0 + id * vec2(17.31, 7.7));
  float arcs = smoothstep(0.33, 0.72, patchiness + 0.17 * surge);
  float lace = vnoise(vMap / 3.1 + id * 3.1);
  float front = smoothstep(-1.2 - vAA, 0.0, behind);
  float wash = 1.0 - smoothstep(0.0, 3.0 + surge * 8.0, behind);
  float foam = front * wash * strength * arcs * mix(0.48, 1.0, surge) * (0.36 + 0.64 * lace);
  float a = foam * smoothstep(-6.0, -2.0, x) * smoothstep(2.0, 6.0, d.y) * mix(0.32, 0.67, warm);
  vec3 col = mix(vec3(0.84, 0.89, 0.93), vec3(0.97, 1.0, 0.99), warm);
  finalColor = vec4(col * a, a);
}`;

/** The surf of a map (latestMap), or null if it has no coast or its field is more than the GPU takes. */
export function topSurf(map: { w: number; h: number; codes: string }, max: number) {
  if (map.w * SHORE_TEXELS > max || map.h * SHORE_TEXELS > max) return null;
  const field = surfField(map.codes, map.w, map.h);
  if (!field.indices.length) return null;
  const geometry = new Geometry({
    attributes: {
      aPosition: { buffer: new Float32Array(field.positions), format: 'float32x2' },
      aUV: { buffer: new Float32Array(field.uv), format: 'float32x2' },
    },
    indexBuffer: field.indices,
  });
  const uShore = new BufferImageSource({
    resource: field.data,
    width: field.cols,
    height: field.rows,
    format: 'rgba8unorm',
    alphaMode: 'no-premultiply-alpha',
    scaleMode: 'linear',
  });
  return new ShaderSurface(vertex, fragment, { uTime: { value: 0, type: 'f32' } }, { uShore }, undefined, geometry);
}
