import { BufferImageSource, Geometry } from 'pixi.js';
import { ShaderSurface } from './map-water';
import { riverAtlas, type RiverNet } from './topdown-rivers';

const vertex = /* glsl */ `precision highp float;
in vec2 aPosition;
in vec2 aUV;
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
  vAA = max(0.45, 0.65 / length(model[0].xy));
  // Distance increases upstream, so adding time moves a crest downstream.
  vClock = vec2(cos(uTime * 1.45), -sin(uTime * 1.45));
}`;

const fragment = /* glsl */ `precision highp float;
in vec2 vUV;
in vec2 vMap;
in vec2 vClock;
in float vAA;
out vec4 finalColor;
uniform sampler2D uChannel;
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
void main() {
  vec4 f = texture(uChannel, vUV);
  // Brushwork, fixed to the map: a soft one a few pixels across and a fine one.
  float soft = vnoise(vMap / 7.0);
  float fine = vnoise(vMap / 2.2 + 31.0);
  // The bank is uneven, as the lakes' shores are: never a ruled line.
  float d = (255.0*f.r - 128.0)/16.0 + 1.5*(soft - 0.5) + 0.7*(fine - 0.5);
  if (d > 6.0) discard;
  float water = 1.0 - smoothstep(-vAA, vAA, d);
  // The lakes' water: pale clear shallows along the bank, darker out in the middle.
  float depth = smoothstep(-0.2, -2.8, d);
  vec3 col = mix(vec3(0.33,0.63,0.61), vec3(0.12,0.45,0.49), depth);
  col *= 0.94 + 0.12*soft;
  // What moves, downstream: strokes that lie along the current and break up, and a few glints out in the middle.
  vec2 phase = f.gb * 2.0 - 1.0;
  float wave = dot(phase, vClock);
  float lines = sin(2.4*d + 5.0*soft);
  float stroke = lines * smoothstep(-0.2, 0.9, wave + 1.2*(fine - 0.5));
  col += 0.045*stroke*depth;
  float glint = smoothstep(1.15, 1.6, wave + 0.9*(soft - 0.5) + 0.9*fine) * depth;
  col += 0.16*glint;
  // Into a lake or the sea the river takes that water's colour as it fades.
  col = mix(col, vec3(0.22,0.66,0.70), 1.0-f.a);
  // The ground beside it is damp: darker, most at the water, gone a few pixels off.
  float damp = 0.3 * (1.0 - smoothstep(0.0, 3.2 + vAA, d)) * (1.0-water) * f.a;
  finalColor = vec4(col*water + vec3(0.13,0.11,0.06)*damp, water+damp)*f.a;
}`;

export function topCurrent(net: RiverNet, max: number) {
  const atlas = riverAtlas(net, max);
  if (!atlas) return null;
  const geometry = new Geometry({
    attributes: {
      aPosition: { buffer: new Float32Array(atlas.positions), format: 'float32x2' },
      aUV: { buffer: new Float32Array(atlas.uv), format: 'float32x2' },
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
  return new ShaderSurface(vertex, fragment, { uTime: { value: 0, type: 'f32' } }, { uChannel }, undefined, geometry);
}
