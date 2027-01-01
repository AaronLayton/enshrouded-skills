export const VERTEX = `#version 300 es
layout(std140) uniform Bones { vec4 bone[306]; };
uniform mat4 uView;
uniform mat4 uProjection;
uniform vec3 uLow;
uniform vec3 uSpan;
in vec3 aPosition;
in vec3 aNormal;
in vec2 aUv;
in uvec4 aJoints;
in vec4 aWeights;
out vec3 vPosition;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vec4 p = vec4(uLow + uSpan * aPosition, 1.0);
  vec3 position = vec3(0.0);
  vec3 normal = vec3(0.0);
  float total = dot(aWeights, vec4(1.0));
  for (int i = 0; i < 4; i++) {
    float w = aWeights[i] / total;
    if (w == 0.0) continue;
    int b = int(aJoints[i]) * 3;
    position += w * vec3(dot(bone[b], p), dot(bone[b + 1], p), dot(bone[b + 2], p));
    normal += w * vec3(dot(bone[b].xyz, aNormal), dot(bone[b + 1].xyz, aNormal), dot(bone[b + 2].xyz, aNormal));
  }
  vec4 seen = uView * vec4(position, 1.0);
  vPosition = seen.xyz;
  vNormal = mat3(uView) * normal;
  vUv = aUv;
  gl_Position = uProjection * seen;
}`;

// The game's own lighting is not in its files, so this is set up by eye to
// match it: a warm key from the front left, a cool rim, and a dim room for the
// metal to reflect.
export const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uAlbedo;
uniform sampler2D uSurface;
uniform sampler2D uRough;
uniform sampler2D uTint;
uniform vec3 uBase;
uniform vec2 uScale;
uniform vec3 uColors[3];
uniform bool uCut;
uniform bool uHair;
uniform bool uFade; // how much of it a strand covers goes out as alpha
uniform vec3 uShades[8]; // of hair, from the darkest strand to the lightest
in vec3 vPosition;
in vec3 vNormal;
in vec2 vUv;
out vec4 color;

const float PI = 3.14159265;
vec3 gloss = vec3(1.0);
vec3 linear(vec3 c) { return pow(c, vec3(2.2)); }

vec3 shadingNormal(vec3 n, vec2 bump) {
  vec3 dx = dFdx(vPosition), dy = dFdy(vPosition);
  vec2 ux = dFdx(vUv), uy = dFdy(vUv);
  vec3 a = cross(dy, n), b = cross(n, dx);
  vec3 t = a * ux.x + b * uy.x, s = a * ux.y + b * uy.y;
  float size = max(dot(t, t), dot(s, s));
  if (size < 1e-20) return n;
  float z = sqrt(max(0.05, 1.0 - dot(bump, bump)));
  float k = inversesqrt(size);
  return normalize(t * k * bump.x + s * k * bump.y + n * z);
}
float box(vec3 d, vec3 to, float width, float soft) { return smoothstep(width - soft, width + soft, dot(d, to)); }
vec3 room(vec3 d, float rough) {
  float soft = 0.05 + rough * 0.6;
  vec3 c = mix(vec3(0.055, 0.045, 0.045), vec3(0.22, 0.22, 0.26), smoothstep(-0.7, 0.9, d.y));
  c += vec3(2.1, 1.85, 1.5) * box(d, normalize(vec3(-0.55, 0.45, 0.7)), 0.86 - rough * 0.25, soft) / (1.0 + rough * 2.5);
  c += vec3(0.75, 0.95, 1.5) * box(d, normalize(vec3(0.9, 0.25, -0.1)), 0.84 - rough * 0.25, soft) / (1.0 + rough * 2.5);
  c += vec3(0.5, 0.42, 0.34) * box(d, normalize(vec3(0.3, -0.25, 0.9)), 0.8 - rough * 0.2, soft) / (1.0 + rough * 2.0);
  return c;
}
vec3 lit(vec3 n, vec3 v, vec3 l, vec3 light, vec3 diffuse, vec3 f0, float rough) {
  float nl = dot(n, l);
  if (nl <= 0.0) return vec3(0.0);
  vec3 h = normalize(l + v);
  float nv = max(dot(n, v), 0.02), nh = max(dot(n, h), 0.0), a = rough * rough, a2 = a * a;
  float d = nh * nh * (a2 - 1.0) + 1.0;
  float k = a * 0.5;
  float spread = a2 / (PI * d * d) * 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
  vec3 f = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return (diffuse / PI * (1.0 - f) + spread * f * gloss) * light * nl;
}
void main() {
  vec2 uv = vUv * uScale;
  vec4 albedo = texture(uAlbedo, uv);
  // Strands soften only at their edges; shaved hair, a small repeated tile, lets the skin through.
  float cover = uScale.x > 1.0 ? albedo.a : smoothstep(0.1, 0.45, albedo.a);
  if (uCut && (uHair ? cover < 0.04 : albedo.a < 0.5)) discard;
  vec4 surface = texture(uSurface, uv);
  vec4 masks = texture(uTint, uv);
  vec3 base = linear(albedo.rgb) * uBase;
  if (uHair) {
    float strand = linear(albedo.rgb).r * 7.0;
    int low = min(int(strand), 6);
    base = linear(mix(uShades[low], uShades[low + 1], strand - float(low)));
  }
  // Hair shines in its own colour; white light would bleach it where it is seen edge-on.
  if (uHair) gloss = base / max(max(base.r, base.g), max(base.b, 0.001)) * 0.5;
  // Where two tints meet, each counts for its share; one after the other would leave a pale seam.
  base *= uColors[0] * masks.r + uColors[1] * masks.g + uColors[2] * masks.b + max(0.0, 1.0 - masks.r - masks.g - masks.b);
  float metal = surface.a, rough = clamp(texture(uRough, uv).r, 0.08, 1.0), shade = surface.b;
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  n = shadingNormal(n, surface.rg * 2.0 - 1.0);
  vec3 v = normalize(-vPosition);
  vec3 f0 = mix(vec3(0.04), base, metal), diffuse = base * (1.0 - metal);
  float nv = max(dot(n, v), 0.0);
  vec3 edge = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - nv, 5.0);
  vec3 c = diffuse * mix(vec3(0.13, 0.12, 0.12), vec3(0.3, 0.3, 0.35), n.y * 0.5 + 0.5) * shade;
  c += room(reflect(-v, n), rough) * edge * gloss * mix(shade, 1.0, 0.25);
  float open = mix(shade, 1.0, 0.6);
  c += open * lit(n, v, normalize(vec3(-0.55, 0.55, 0.75)), vec3(2.6, 2.25, 1.9), diffuse, f0, rough);
  c += open * lit(n, v, normalize(vec3(0.85, 0.35, -0.55)), vec3(1.8, 2.1, 2.9) * (uHair ? 0.3 : 1.0), diffuse, f0, rough);
  c += open * lit(n, v, normalize(vec3(0.5, 0.0, 0.85)), vec3(0.4, 0.36, 0.33), diffuse, f0, rough);
  c = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14);
  color = vec4(pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)), uFade ? cover : 1.0);
}`;
