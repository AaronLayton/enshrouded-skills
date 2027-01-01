// A small WebGL2 sprite batcher. Everything is a textured quad with
// premultiplied alpha, which is how the game's own UI textures are stored: a
// texel with colour but little alpha adds light, an opaque one covers.

export type Rect = { u0: number; v0: number; u1: number; v1: number };
const FULL: Rect = { u0: 0, v0: 0, u1: 1, v1: 1 };

const FLOATS = 15; // x y w h | cos sin add | uv rect | rgba
const VERTEX = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec4 box;
layout(location=2) in vec3 turn;
layout(location=3) in vec4 uvRect;
layout(location=4) in vec4 tint;
uniform vec2 viewport;
out vec2 uv;
out vec4 color;
out float add;
void main() {
  vec2 local = (corner - 0.5) * box.zw;
  vec2 p = box.xy + vec2(local.x * turn.x - local.y * turn.y, local.x * turn.y + local.y * turn.x);
  gl_Position = vec4(p.x / viewport.x * 2.0 - 1.0, 1.0 - p.y / viewport.y * 2.0, 0.0, 1.0);
  uv = mix(uvRect.xy, uvRect.zw, corner);
  color = tint;
  add = turn.z;
}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D tex;
in vec2 uv;
in vec4 color;
in float add;
out vec4 result;
void main() {
  vec4 t = texture(tex, uv, -1.5 * add);
  result = vec4(t.rgb * color.rgb, t.a * (1.0 - add)) * color.a;
}`;

export type Texture = { handle: WebGLTexture; width: number; height: number };

export class Sprites {
  readonly gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private viewport: WebGLUniformLocation;
  private vao: WebGLVertexArrayObject;
  private buffer: WebGLBuffer;
  private data = new Float32Array(FLOATS * 2048);
  private count = 0;
  private texture: Texture | null = null;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(gl.getShaderInfoLog(shader) ?? "Shader failed to compile");
      }
      return shader;
    };
    this.program = gl.createProgram()!;
    gl.attachShader(this.program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(this.program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(this.program);
    this.viewport = gl.getUniformLocation(this.program, "viewport")!;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    let offset = 0;
    [4, 3, 4, 4].forEach((size, i) => {
      gl.enableVertexAttribArray(i + 1);
      gl.vertexAttribPointer(i + 1, size, gl.FLOAT, false, FLOATS * 4, offset);
      gl.vertexAttribDivisor(i + 1, 1);
      offset += size * 4;
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  createTexture(source: TexImageSource & { width: number; height: number }, { premultiply = false, mipmaps = true } = {}): Texture {
    const { gl } = this;
    const handle = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, handle);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (mipmaps) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 3);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    return { handle, width: source.width, height: source.height };
  }

  deleteTexture(texture: Texture) {
    this.gl.deleteTexture(texture.handle);
  }

  begin(width: number, height: number) {
    const { gl } = this;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(this.viewport, width, height);
  }

  use(texture: Texture) {
    if (this.texture !== texture) this.flush();
    this.texture = texture;
  }

  /** Centre, size (px), tint rgb, alpha, uv rect, how additive (0-1) and rotation. */
  quad(x: number, y: number, w: number, h: number, r: number, g: number, b: number, a: number, uv: Rect = FULL, add = 0, cos = 1, sin = 0) {
    if (a <= 0) return;
    if (this.count * FLOATS >= this.data.length) this.flush();
    const d = this.data;
    let i = this.count++ * FLOATS;
    d[i++] = x; d[i++] = y; d[i++] = w; d[i++] = h;
    d[i++] = cos; d[i++] = sin; d[i++] = add;
    d[i++] = uv.u0; d[i++] = uv.v0; d[i++] = uv.u1; d[i++] = uv.v1;
    d[i++] = r; d[i++] = g; d[i++] = b; d[i] = a;
  }

  flush() {
    const { gl } = this;
    if (this.count && this.texture) {
      gl.bindTexture(gl.TEXTURE_2D, this.texture.handle);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.count * FLOATS);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    }
    this.count = 0;
  }
}
