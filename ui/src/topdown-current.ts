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
void main() {
  vec4 f = texture(uChannel, vUV);
  float d = (255.0*f.r - 128.0)/16.0;
  if (d > 5.0) discard;
  float water = 1.0 - smoothstep(-vAA, vAA, d);
  // The water is painted like the ground and the lakes: a muted blue-green, lighter toward the banks, mottled as
  // by a brush. No outline: the ground beside it is only a little darker, as wet soil.
  float slow = sin(dot(vMap, vec2(0.21,0.13))) * sin(dot(vMap, vec2(-0.09,0.27)));
  float fine = sin(dot(vMap, vec2(0.83,0.47)) + 2.0*slow) * sin(dot(vMap, vec2(-0.52,0.71)) - 1.3*slow);
  float depth = smoothstep(0.2, -2.6, d);
  vec3 col = mix(vec3(0.34,0.56,0.56), vec3(0.20,0.44,0.50), depth);
  col += 0.03*slow + 0.02*fine;
  // What moves: faint glints that drift downstream, unevenly spaced and broken up, never a row of bright bands.
  vec2 phase = f.gb * 2.0 - 1.0;
  float wave = dot(phase, vClock);
  float glint = smoothstep(1.0, 1.7, wave + 0.95*slow + 0.5*fine) * depth;
  col += 0.075*glint + 0.012*wave;
  col = mix(col, vec3(0.26,0.60,0.66), 1.0-f.a);
  float edge = 0.2 * (1.0 - smoothstep(0.0, 2.6 + vAA, d)) * (1.0-water) * f.a;
  finalColor = vec4(col*water + vec3(0.16,0.14,0.08)*edge, water+edge)*f.a;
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
