// WebGL2 per-clip processor for the live preview: chroma key + spill suppression + 3D LUT grade.
// The math mirrors FFmpeg's chromakey (3x3 chroma neighbourhood, BT.601), despill and lut3d
// (trilinear) filters used by the export.
const VS = `#version 300 es
in vec2 p; out vec2 vUv;
void main(){ vUv = (p + 1.0) * 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform sampler3D uLut; uniform sampler3D uInLut; uniform int uInOn; uniform float uInN;
uniform int uKey; uniform vec2 uKeyUV; uniform float uSim, uBlend, uSpill; uniform int uSpillGreen;
uniform int uLutOn; uniform float uLutN; uniform vec2 uTexel;
vec2 uvOf(vec3 c){ c *= 255.0; return vec2(-0.148223*c.r - 0.290993*c.g + 0.439216*c.b + 128.0, 0.439216*c.r - 0.367788*c.g - 0.071427*c.b + 128.0); }
// Tetrahedral interpolation (same as FFmpeg lut3d interp=tetrahedral) using exact texel fetches
vec3 tetra(vec3 c, float N) {
  vec3 p = clamp(c, 0.0, 1.0) * (N - 1.0);
  ivec3 i = ivec3(min(floor(p), vec3(N - 2.0)));
  vec3 f = p - vec3(i);
  vec3 c000 = texelFetch(uInLut, i, 0).rgb, c111 = texelFetch(uInLut, i + ivec3(1, 1, 1), 0).rgb;
  vec3 a, b; vec4 w;
  if (f.x > f.y) {
    if (f.y > f.z) { a = texelFetch(uInLut, i + ivec3(1,0,0), 0).rgb; b = texelFetch(uInLut, i + ivec3(1,1,0), 0).rgb; w = vec4(1.0 - f.x, f.x - f.y, f.y - f.z, f.z); }
    else if (f.x > f.z) { a = texelFetch(uInLut, i + ivec3(1,0,0), 0).rgb; b = texelFetch(uInLut, i + ivec3(1,0,1), 0).rgb; w = vec4(1.0 - f.x, f.x - f.z, f.z - f.y, f.y); }
    else { a = texelFetch(uInLut, i + ivec3(0,0,1), 0).rgb; b = texelFetch(uInLut, i + ivec3(1,0,1), 0).rgb; w = vec4(1.0 - f.z, f.z - f.x, f.x - f.y, f.y); }
  } else {
    if (f.z > f.y) { a = texelFetch(uInLut, i + ivec3(0,0,1), 0).rgb; b = texelFetch(uInLut, i + ivec3(0,1,1), 0).rgb; w = vec4(1.0 - f.z, f.z - f.y, f.y - f.x, f.x); }
    else if (f.z > f.x) { a = texelFetch(uInLut, i + ivec3(0,1,0), 0).rgb; b = texelFetch(uInLut, i + ivec3(0,1,1), 0).rgb; w = vec4(1.0 - f.y, f.y - f.z, f.z - f.x, f.x); }
    else { a = texelFetch(uInLut, i + ivec3(0,1,0), 0).rgb; b = texelFetch(uInLut, i + ivec3(1,1,0), 0).rgb; w = vec4(1.0 - f.y, f.y - f.x, f.x - f.z, f.z); }
  }
  return w.x * c000 + w.y * a + w.z * b + w.w * c111;
}
void main(){
  vec4 s = texture(uSrc, vUv);
  vec3 c = s.rgb; float a = s.a;
  if (uKey == 1) {
    float diff = 0.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 d = uvOf(texture(uSrc, vUv + vec2(float(i), float(j)) * uTexel).rgb) - uKeyUV;
      diff += sqrt(dot(d, d) / (255.0 * 255.0 * 2.0));
    }
    diff /= 9.0;
    float ka = uBlend > 0.0001 ? clamp((diff - uSim) / uBlend, 0.0, 1.0) : (diff > uSim ? 1.0 : 0.0);
    a *= ka;
    if (uSpill > 0.0) {
      if (uSpillGreen == 1) { float sm = max(c.g - (c.r * 0.5 + c.b * 0.5), 0.0); c.g = max(c.g - sm * uSpill, 0.0); }
      else { float sm = max(c.b - (c.r * 0.5 + c.g * 0.5), 0.0); c.b = max(c.b - sm * uSpill, 0.0); }
    }
  }
  if (uInOn == 1) c = tetra(c, uInN);
  if (uLutOn == 1) { vec3 tc = clamp(c, 0.0, 1.0) * (uLutN - 1.0) / uLutN + 0.5 / uLutN; c = texture(uLut, tc).rgb; }
  o = vec4(c * a, a);
}`;

export class FxGL {
  constructor() {
    this.canvas = document.createElement('canvas');
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, alpha: true, antialias: false });
    this.gl = gl;
    this.luts = new Map();
    if (!gl) return;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    this.prog = prog;
    gl.useProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = {};
    for (const n of ['uSrc', 'uLut', 'uInLut', 'uInOn', 'uInN', 'uKey', 'uKeyUV', 'uSim', 'uBlend', 'uSpill', 'uSpillGreen', 'uLutOn', 'uLutN', 'uTexel']) this.u[n] = gl.getUniformLocation(prog, n);
    this.src = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.src);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.uniform1i(this.u.uSrc, 0); gl.uniform1i(this.u.uLut, 1); gl.uniform1i(this.u.uInLut, 2);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  }
  get ok() { return !!this.gl && !!this.prog; }

  lutTexture(key, lut, nearest = false) {
    const gl = this.gl;
    let tex = this.luts.get(key);
    if (tex) return tex;
    if (this.luts.size > 48) { for (const t of this.luts.values()) gl.deleteTexture(t); this.luts.clear(); }
    const N = lut.size, d = lut.data, px = new Uint8Array(N * N * N * 4);
    for (let i = 0, j = 0; i < d.length; i += 3, j += 4) { px[j] = Math.round(d[i] * 255); px[j + 1] = Math.round(d[i + 1] * 255); px[j + 2] = Math.round(d[i + 2] * 255); px[j + 3] = 255; }
    tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, N, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    const filt = nearest ? gl.NEAREST : gl.LINEAR;
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filt], [gl.TEXTURE_MAG_FILTER, filt], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
    gl.activeTexture(gl.TEXTURE0);
    this.luts.set(key, tex);
    return tex;
  }

  /** opts: { key: {uv, sim, blend, spill, green} | null, input: {key, lut} | null (tetrahedral), lut: {key, lut} | null } -> canvas */
  process(source, w, h, opts) {
    const gl = this.gl;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.src);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    const k = opts.key;
    gl.uniform1i(this.u.uKey, k ? 1 : 0);
    if (k) { gl.uniform2f(this.u.uKeyUV, k.uv[0], k.uv[1]); gl.uniform1f(this.u.uSim, k.sim); gl.uniform1f(this.u.uBlend, k.blend); gl.uniform1f(this.u.uSpill, k.spill); gl.uniform1i(this.u.uSpillGreen, k.green ? 1 : 0); }
    gl.uniform2f(this.u.uTexel, 1 / w, 1 / h);
    if (opts.lut) {
      const tex = this.lutTexture(opts.lut.key, opts.lut.lut);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, tex); gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(this.u.uLutOn, 1); gl.uniform1f(this.u.uLutN, opts.lut.lut.size);
    } else gl.uniform1i(this.u.uLutOn, 0);
    if (opts.input) {
      const tex = this.lutTexture('in:' + opts.input.key, opts.input.lut, true);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_3D, tex); gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(this.u.uInOn, 1); gl.uniform1f(this.u.uInN, opts.input.lut.size);
    } else gl.uniform1i(this.u.uInOn, 0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.canvas;
  }
}
