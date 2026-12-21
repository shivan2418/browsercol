import { BufferImageSource, Geometry } from 'pixi.js';
import { ShaderSurface } from './map-water';
import { LAKE_GRADE, SAND_GRADE, SEA_GRADE } from './topdown-ground';
import { riverAtlas, type RiverNet } from './topdown-rivers';

const vertex = /* glsl */ `precision highp float;
in vec2 aPosition;
in vec2 aUV;
in vec3 aTone;
in float aWarm;
in float aLake;
out vec3 vTone;
out float vWarm;
out float vLake;
out vec2 vUV;
out vec2 vMap;
out vec2 vClock;
out float vAA;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
uniform float uTime;
void main() {
  mat3 model = uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((uProjectionMatrix * model * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vMap = aPosition;
  vUV = aUV;
  vTone = aTone;
  vWarm = aWarm;
  vLake = aLake;
  vAA = max(0.45, 0.65 / length(model[0].xy));
  // Distance increases upstream, so adding time moves a crest downstream.
  vClock = vec2(cos(uTime * 1.45), -sin(uTime * 1.45));
}`;

const vec4Of = (g: number[]) => `vec4(${g.map((v) => v.toFixed(3)).join(', ')})`;

const fragment = /* glsl */ `precision highp float;
const vec4 SEA_COLD = ${vec4Of(SEA_GRADE[0])};
const vec4 SEA_MILD = ${vec4Of(SEA_GRADE[1])};
const vec4 SAND_COLD = ${vec4Of(SAND_GRADE[0])};
const vec4 SAND_MILD = ${vec4Of(SAND_GRADE[1])};
const vec4 LAKE_COLD = ${vec4Of(LAKE_GRADE[0])};
const vec4 LAKE_MILD = ${vec4Of(LAKE_GRADE[1])};
const vec4 LAKE_WARM = ${vec4Of(LAKE_GRADE[2])};
in vec2 vUV;
in vec3 vTone;
in float vWarm;
in float vLake;
in vec2 vMap;
in vec2 vClock;
in float vAA;
out vec4 finalColor;
uniform sampler2D uChannel;
uniform float uStyle;
// The sea's and the beach's colours by climate, as the ground paints them (SEA_GRADE, SAND_GRADE).
vec3 graded(vec3 c, float warmth, vec4 cold, vec4 mild, vec4 warm) {
  float t = warmth < 0.55 ? max(0.0, (warmth - 0.1) / 0.45) : 1.0 + min(1.0, (warmth - 0.55) / 0.35);
  vec4 g = t < 1.0 ? mix(cold, mild, t) : mix(mild, warm, t - 1.0);
  float light = dot(c, vec3(0.3, 0.59, 0.11));
  return (light + (c - light) * g.x) * g.yzw;
}
float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u*u*(3.0 - 2.0*u);
  return mix(mix(hash(i), hash(i + vec2(1.0,0.0)), u.x), mix(hash(i + vec2(0.0,1.0)), hash(i + vec2(1.0,1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 3; i++) { s += a*vnoise(p); p = p*2.03 + 17.0; a *= 0.5; }
  return s;
}
void main() {
  vec4 f = texture(uChannel, vUV);
  float soft = vnoise(vMap / 7.0);
  float fine = vnoise(vMap / 2.2 + 31.0);
  float wide = vnoise(vMap / 13.0 + 7.0);
  float d0 = (255.0*f.r - 128.0)/16.0;
  if (d0 > 7.5) discard;
  vec2 phase = f.gb * 2.0 - 1.0;
  // The vector's length is how near the sea the river is: 0 inland, 1 where it meets the water.
  float plen = max(length(phase), 0.001);
  float sea = clamp((1.0 - plen) / 0.75, 0.0, 1.0);
  phase /= plen;
  float wave = dot(phase, vClock);
  float d; vec3 col; vec3 bank; float bankA;
  if (uStyle < 0.5) {
    // The look: clear water. The bed shows through the shallows and darkens with depth, to the colour of the
    // river's country (vTone); slow ripples bend the bed and catch the light.
    d = d0 + 1.5*(soft - 0.5) + 0.6*(fine - 0.5);
    float deep = max(-d, 0.0);
    // The field holds how far downstream as an angle, so the ripples are drawn round a circle and repeat along it.
    vec2 turn = vec2(wave, phase.y*vClock.x - phase.x*vClock.y);
    vec2 q = turn*1.3 + vec2(d/5.0 + 2.0*wide, 3.0*soft);
    float h0 = fbm(q), hx = fbm(q + vec2(0.09, 0.0)), hy = fbm(q + vec2(0.0, 0.09));
    vec2 nrm = vec2(hx - h0, hy - h0) * 10.0;
    vec2 bp = vMap + nrm*3.0;
    vec3 bed = mix(vec3(0.50,0.43,0.28), vec3(0.27,0.27,0.19), vnoise(bp/3.2)) * (0.85 + 0.3*vnoise(bp/1.5));
    vec3 thru = exp(-deep*vec3(0.60,0.27,0.22));
    col = bed*thru + mix(vec3(0.03,0.14,0.18), vTone*0.7, 0.6)*(1.0 - thru.g);
    col += 0.2*smoothstep(0.75, 1.25, nrm.x*1.3 + nrm.y*0.9 + 0.25)*smoothstep(1.0, 4.0, deep);
    bank = vec3(0.11,0.09,0.05);
    bankA = 0.5*(1.0 - smoothstep(0.0, 4.5, d));
  } else if (uStyle < 1.5) {
    // A: sand banks. The coast in small: a strip of pale sand and gravel, clear water, a line of foam at the edge.
    d = d0 + 1.8*(soft - 0.5) + 0.8*(fine - 0.5);
    float depth = smoothstep(-0.1, -3.0, d);
    col = mix(vec3(0.47,0.80,0.76), vec3(0.10,0.50,0.58), depth) * (0.95 + 0.1*soft);
    col += 0.22*(1.0 - smoothstep(0.0, 0.9, -d))*smoothstep(0.35, 0.8, fine);
    col += 0.2*smoothstep(1.2, 1.6, wave + 0.9*(soft - 0.5) + 0.9*fine)*depth;
    bank = vec3(0.80,0.70,0.47) * (0.88 + 0.24*fine);
    bankA = 0.92*(1.0 - smoothstep(1.6, 4.2, d + 3.0*(wide - 0.5)));
  } else if (uStyle < 2.5) {
    // B: a deep cut. Dark blue-green water low between earth banks: strong against any ground.
    d = d0 + 1.3*(soft - 0.5) + 0.5*(fine - 0.5);
    float depth = smoothstep(0.0, -2.2, d);
    col = mix(vec3(0.16,0.40,0.45), vec3(0.06,0.25,0.34), depth) * (0.92 + 0.16*soft);
    col += 0.07*sin(2.6*d + 5.0*soft)*smoothstep(0.0, 0.9, wave + 1.2*(fine - 0.5))*depth;
    col += 0.22*smoothstep(1.25, 1.6, wave + 0.9*(soft - 0.5) + 0.9*fine)*depth;
    bank = mix(vec3(0.34,0.25,0.13), vec3(0.15,0.11,0.06), 1.0 - smoothstep(0.0, 1.6, d)) * (0.85 + 0.3*fine);
    bankA = 0.75*(1.0 - smoothstep(0.8, 3.0, d + 1.4*(wide - 0.5)));
  } else if (uStyle < 3.5) {
    // C: a shallow stream. It swells and narrows, pale over a sandy bed, with bars of sand in it.
    float swell = sin(atan(phase.y, phase.x) + 6.0*wide);
    d = d0 + 1.1*swell + 2.2*(soft - 0.5) + 0.8*(fine - 0.5) - 0.6;
    float depth = smoothstep(-0.2, -3.6, d);
    col = mix(vec3(0.56,0.80,0.72), vec3(0.20,0.58,0.62), depth) * (0.95 + 0.1*soft);
    float bar = smoothstep(0.66, 0.74, vnoise(vMap / 4.5 + 90.0)) * (1.0 - smoothstep(0.3, 0.9, depth));
    col = mix(col, vec3(0.80,0.72,0.50), 0.85*bar);
    col += 0.18*smoothstep(1.1, 1.5, wave + 0.9*(soft - 0.5) + 0.9*fine)*depth;
    bank = vec3(0.62,0.55,0.36) * (0.9 + 0.2*fine);
    bankA = 0.55*(1.0 - smoothstep(0.3, 2.6, d));
  } else {
    // D: a map river. Even, clear blue with a dark edge and a light line down the middle: read first, painted second.
    d = d0 + 0.5*(soft - 0.5);
    float mid = smoothstep(-2.0, -4.0, d);
    col = mix(vec3(0.17,0.44,0.66), vec3(0.36,0.64,0.82), mid*(0.55 + 0.45*smoothstep(-0.4, 0.6, wave + fine - 0.5)));
    bank = vec3(0.07,0.18,0.30);
    bankA = 0.85*(1.0 - smoothstep(0.6, 1.5 + vAA, d));
  }
  float feather = vAA + 2.8*smoothstep(0.62,1.0,sea);
  float water = 1.0 - smoothstep(-feather, feather, d);
  // A deeper thread through pale shallows, with the same moving glints as upstream.
  float tide = sea*sea;
  float shelf = smoothstep(-6.0, 0.0, d + 2.0*(wide-0.5));
  vec3 clear = mix(vec3(0.13,0.62,0.71), vec3(0.42,0.82,0.75), shelf);
  clear *= 0.79 + 0.25*soft + 0.14*fine + 0.06*wave;
  clear = graded(clear, vWarm, SEA_COLD, SEA_MILD, vec4(1.0));
  // A lake's water is its own green, paler along the shore, whatever the climate.
  float lake = smoothstep(0.35, 0.65, vLake);
  vec3 still = graded(vec3(0.165,0.596,0.557), vWarm, LAKE_COLD, LAKE_MILD, LAKE_WARM);
  // The lake's own water, with no pale shelf along the channel: a light line out in a lake is no part of it.
  still *= 0.9 + 0.08*soft + 0.04*fine;
  clear = mix(clear, still, lake);
  col = mix(col, clear, mix(0.48*sea+0.38*tide, smoothstep(0.0, 0.85, sea), lake));
  float sand = smoothstep(0.45,0.94,sea)*smoothstep(0.5,1.0,f.a)*(1.0-lake);
  bank = mix(bank,graded(vec3(0.93,0.80,0.52), vWarm, SAND_COLD, SAND_MILD, vec4(1.0))*(0.8+0.32*fine),sand);
  bankA *= 1.0 - smoothstep(0.73,0.99,sea);
  float edge = bankA*(1.0-water)*f.a;
  finalColor = vec4(col*water + bank*edge, water+edge)*f.a;
}`;

// ?tdriver=a..d: a look for the rivers to compare, while their look is being chosen; none is the look as it was.
const STYLE = Math.max(
  0,
  ' abcd'.indexOf(new URLSearchParams(globalThis.location?.search ?? '').get('tdriver')?.[0] ?? ' '),
);

export function topCurrent(net: RiverNet, max: number) {
  const atlas = riverAtlas(net, max);
  if (!atlas) return null;
  const geometry = new Geometry({
    attributes: {
      aPosition: { buffer: new Float32Array(atlas.positions), format: 'float32x2' },
      aUV: { buffer: new Float32Array(atlas.uv), format: 'float32x2' },
      aTone: { buffer: new Float32Array(atlas.tones), format: 'float32x3' },
      aWarm: { buffer: new Float32Array(atlas.warms), format: 'float32' },
      aLake: { buffer: new Float32Array(atlas.lakes), format: 'float32' },
    },
    indexBuffer: atlas.indices,
  });
  const uChannel = new BufferImageSource({
    resource: atlas.data,
    width: atlas.cols,
    height: atlas.rows,
    format: 'rgba8unorm',
    alphaMode: 'no-premultiply-alpha',
    scaleMode: 'linear',
  });
  return new ShaderSurface(
    vertex,
    fragment,
    { uTime: { value: 0, type: 'f32' }, uStyle: { value: STYLE, type: 'f32' } },
    { uChannel },
    undefined,
    geometry,
  );
}
