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
  float bank = 0.48 * (1.0 - smoothstep(0.2, 2.0 + vAA, d));
  float shelf = smoothstep(-2.1, -0.25, d);
  float light = sin(dot(vMap, vec2(0.39,0.23))) * sin(dot(vMap, vec2(-0.13,0.51)));
  vec2 phase = f.gb * 2.0 - 1.0;
  float wave = dot(phase, vClock);
  float crest = smoothstep(0.64, 1.1, wave + 0.45*light + 0.05*d);
  vec3 col = mix(vec3(0.12,0.34,0.43), vec3(0.44,0.63,0.61), shelf*(0.76+0.24*light));
  col += 0.055*light + 0.036*wave + crest*0.15;
  col = mix(col, vec3(0.28,0.58,0.64), 1.0-f.a);
  float edge = bank*(1.0-water)*f.a;
  finalColor = vec4(col*water + vec3(0.09,0.07,0.05)*edge, water+edge)*f.a;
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
