// Singularity's black hole: a ray-traced Schwarzschild black hole drawn with WebGL, no dependencies.
// Every pixel's light ray is bent by gravity on its way in, so the far side of the accretion disk
// shows up over and under the hole and a thin photon ring hugs the shadow, like the real thing.

const VERT = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
const FRAG = `
precision highp float;
uniform vec2 res;     // canvas size, px
uniform vec2 ctr;     // hole centre, px (GL coords, y up)
uniform float T;      // disk phase time
uniform float size;   // shadow radius as a fraction of canvas height
uniform float roll;   // camera roll, radians
uniform float incl;   // camera height above the disk plane, radians
uniform float azim;   // camera angle around the hole, radians
uniform float dist;   // camera distance, Schwarzschild radii (30 at rest; larger during the fly-in)
uniform float fade;
uniform vec3 bg;
uniform float clear;  // 1: transparent background, so the page shows behind the hole
uniform vec2 jit;     // sub-pixel jitter, a new offset each frame; the frames are averaged (see draw)

const float RIN = 3.0;    // innermost stable orbit
const float ROUT = 15.0;

float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// d (0..1) fades out the fine octaves toward their average where they would alias into grain.
float fbm(vec3 p, float d) {
  float s = 0.0, a = 0.5, w = 1.0;
  for (int i = 0; i < 3; i++) { s += a * mix(0.5, noise(p), w); p = p * 2.07 + 13.1; a *= 0.5; w = d; }
  return s;
}

// Faint stars at infinity, looked up by where each bent ray ends up, so they lens too.
vec3 stars(vec3 d) {
  vec3 q = d * 90.0, i = floor(q), f = fract(q) - 0.5;
  float h = hash(i * 1.37 + 0.5);
  vec3 o = vec3(hash(i + 11.3), hash(i + 27.1), hash(i + 41.7)) - 0.5;
  float s = step(0.965, h) * smoothstep(0.2, 0.0, length(f - o * 0.6));
  return vec3(1.0, 0.94, 0.86) * s * (0.2 + 0.6 * fract(h * 53.0));
}

vec3 heat(float x) { // 0 cool outer gas .. 1 white-hot inner edge
  vec3 c = mix(vec3(0.40, 0.06, 0.005), vec3(1.0, 0.38, 0.05), smoothstep(0.0, 0.45, x));  // ember to amber
  c = mix(c, vec3(1.0, 0.72, 0.30), smoothstep(0.4, 0.75, x));                              // gold
  return mix(c, vec3(1.0, 0.95, 0.85), smoothstep(0.7, 1.0, x));                            // white-hot
}

// Gas density at one moment of the orbit. tau is how long the gas has been shearing.
float gas(float phi, float r, float tau, float seed, float detail) {
  float ang = phi - tau * 10.0 * pow(r, -1.5);       // Kepler: inner gas laps the outer gas
  vec2 c = vec2(cos(ang), sin(ang));                 // sampled on a circle, so no seam
  float clump = fbm(vec3(c * 4.5, r * 0.6 + seed + T * 0.05), detail);   // knots of gas you can watch orbit
  float streak = mix(0.47, fbm(vec3(c * 2.4, r * 1.3 + clump * 1.2 + seed), detail), 0.35 + 0.65 * detail);
  return 0.6 * clump + 0.55 * streak;
}

// Emission (rgb) and opacity (a) where a ray crosses the disk plane.
vec4 disk(vec3 q, vec3 dir, float bent) {
  float r = length(q.xz);
  if (r < RIN - 0.3 || r > ROUT) return vec4(0.0);
  float phi = atan(q.z, q.x);
  // Seen edge-on, or through the lens (light bent a long way), the disk's radial detail squeezes
  // into a few pixels and turns to grain. Drop the fine octaves there and keep the broad shapes.
  float detail = smoothstep(0.03, 0.25, abs(dir.y)) * smoothstep(0.9, 0.995, bent);
  // Shear winds any pattern into ever finer rings. Two copies that restart in turn, each faded
  // out while it resets, keep the gas orbiting forever without the rings tightening into grain.
  float P = 6.0, k = T / P, f1 = fract(k), f2 = fract(k + 0.5);
  float dens = gas(phi, r, 1.0 + f1 * P, floor(k) * 7.31, detail) * (1.0 - abs(2.0 * f1 - 1.0))
             + gas(phi, r, 1.0 + f2 * P, floor(k + 0.5) * 7.31 + 3.7, detail) * (1.0 - abs(2.0 * f2 - 1.0));
  dens = smoothstep(0.25, 0.9, dens);
  float x = 1.0 - (r - RIN) / (ROUT - RIN);          // 1 at the inner edge
  float edge = smoothstep(RIN - 0.3, RIN + 0.6, r) * smoothstep(ROUT, ROUT - 6.0, r);
  // Doppler beaming and gravitational redshift, softened so one side is brighter, not blown out.
  vec3 vel = vec3(-sin(phi), 0.0, cos(phi));
  float beta = sqrt(0.5 / r);
  float g = sqrt(1.0 - beta * beta) / (1.0 - beta * dot(vel, -dir)) * sqrt(1.0 - 1.0 / r);
  float boost = mix(1.0, g * g * g, 0.75);
  float a = edge * (0.08 + 0.92 * dens) * (0.3 + 0.7 * x);   // dark lanes between the streaks
  vec3 col = heat(clamp(x * 0.85 + (g - 0.8) * 0.4 + dens * 0.15, 0.0, 1.0)) * boost * (0.3 + 2.0 * x * x);
  return vec4(col * a * 2.0, clamp(a * 1.1, 0.0, 1.0));
}

// One ray: premultiplied colour and coverage (the hole is opaque, glowing gas only adds light).
vec4 trace(vec2 uv) {
  vec3 p = vec3(sin(azim) * cos(incl), sin(incl), -cos(azim) * cos(incl)) * dist;
  vec3 fw = -normalize(p), rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw)), up = cross(fw, rt);
  vec3 v = normalize(fw + (uv.x * rt + uv.y * up) * (2.598 / (30.0 * size)));  // shadow radius = sqrt(27)/2 at rest
  vec3 h = cross(p, v), v0 = v;
  float h2 = dot(h, h);
  vec3 col = vec3(0.0);
  float tr = 1.0, captured = 0.0, glow = 0.0, rmin = 1e3;
  for (int i = 0; i < 240; i++) {
    float r2 = dot(p, p), r = sqrt(r2);
    if (r < 1.0) { captured = 1.0; break; }
    if (r > dist + 1.0 && dot(p, v) > 0.0) break;
    float dt = 0.06 * r;
    // Thin glowing gas above and below the disk: makes it read as a volume, not a sheet.
    float rr = length(p.xz);
    glow += tr * smoothstep(RIN - 0.5, RIN + 1.0, rr) * pow(max(0.0, 1.0 - (rr - RIN) / (ROUT - RIN + 3.0)), 2.0) * exp(-abs(p.y) * 2.5) * dt;
    v += -1.5 * h2 * p / (r2 * r2 * r) * dt;          // photon orbit equation in Schwarzschild space
    vec3 pn = p + v * dt;
    // Closest approach along this step, not just at its ends: sampled ends make the thin ring dotted.
    rmin = min(rmin, length(p + v * dt * clamp(-dot(p, v) / (dot(v, v) * dt), 0.0, 1.0)));
    if (p.y * pn.y < 0.0) {
      vec4 d = disk(mix(p, pn, p.y / (p.y - pn.y)), normalize(v), dot(normalize(v), v0));
      col += tr * d.rgb;
      tr *= 1.0 - d.a;
      if (tr < 0.01) break;
    }
    p = pn;
    if (i == 239) captured = 1.0;
  }
  col += vec3(1.0, 0.62, 0.36) * glow * 0.07;
  // Rays that skim the photon sphere and escape glow: the bright rim around the shadow.
  col += tr * (1.0 - captured) * vec3(1.0, 0.85, 0.68) * (exp(-(rmin - 1.5) * 5.0) * 0.25 + exp(-(rmin - 1.5) * 40.0) * 1.1);
  col += tr * (1.0 - captured) * stars(normalize(v));
  vec3 haze = vec3(0.85, 0.5, 0.28) * exp(-length(uv) * 2.2) * 0.12 * (1.0 - captured);
  // Tone map on the brightest channel so orange gas stays orange; only the hottest light burns to white.
  float mx = max(col.r, max(col.g, col.b));
  vec3 tm = mix(col * (1.0 - exp(-mx * 1.2)) / max(mx, 1e-4), 1.0 - exp(-col * 1.2), smoothstep(0.8, 2.5, mx));
  return vec4(tm + tr * haze, 1.0 - tr + tr * captured);
}

void main() {
  vec2 uv = (gl_FragCoord.xy + jit - ctr) / res.y;
  float cr = cos(roll), sr = sin(roll);
  mat2 rot = mat2(cr, sr, -sr, cr);
  uv = rot * uv;
  // The photon ring and the lensed inner disk are thinner than a pixel: take 2 rays there (the
  // jittered frames averaged in draw() add more over time). One loop around a single trace() call:
  // the shader compiler inlines every call site, so separate calls made Windows (ANGLE/D3D) take
  // seconds to compile.
  float ring = size * 30.0 / dist, q = 0.25 / res.y;
  float n = abs(length(uv) - ring) < ring * 0.45 ? 2.0 : 1.0;
  vec4 c = vec4(0.0);
  for (int k = 0; k < 2; k++) {
    if (float(k) >= n) break;
    vec2 o = k == 0 ? vec2(-1.0, -1.0) : vec2(1.0, 1.0);
    c += trace(uv + rot * o * q * step(2.0, n));
  }
  c /= n;
  c.rgb += (hash(vec3(gl_FragCoord.xy, T)) - 0.5) / 255.0;  // dither
  if (clear > 0.5) gl_FragColor = c * fade;
  else gl_FragColor = vec4(bg + (c.rgb + (1.0 - c.a) * bg - bg) * fade, 1.0);
}`;

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const scenes = new Set();
let last = 0, running = false;
const val = (v) => (typeof v === 'function' ? v() : v);
const FLY = 2600; // fly-in length, ms

function frame(now) {
  requestAnimationFrame(frame);
  if (now - last < 32) return; // ~30 fps: the disk moves slowly, this halves the GPU work
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (document.hidden) return;
  for (const s of scenes) {
    if (!s.o.active() || (s.ready && !s.ready())) continue;
    const moving = !reduce.matches;
    // Glide to a new framing when the page asks for one (e.g. switching tabs).
    const tc = val(s.o.center), ts = val(s.o.size), g = moving ? Math.min(1, dt * 4) : 1;
    s.c = s.c ? [s.c[0] + (tc[0] - s.c[0]) * g, s.c[1] + (tc[1] - s.c[1]) * g] : tc;
    s.sz = s.sz ? s.sz + (ts - s.sz) * g : ts;
    if (moving) {
      s.speed += (s.target - s.speed) * Math.min(1, dt * 1.2); s.T += dt * s.speed;
      s.px += (s.tx - s.px) * Math.min(1, dt * 2.5); s.py += (s.ty - s.py) * Math.min(1, dt * 2.5);
    }
    // Adaptive quality: if this GPU can't keep ~25 fps, render fewer pixels; recover when it can.
    s.ema = s.ema * 0.95 + dt * 50;
    if (now - s.qAt > 1500 && (s.ema > 45 || (s.ema < 36 && s.q < 1))) { s.q = Math.max(0.35, Math.min(1, s.q * (s.ema > 45 ? 0.8 : 1.1))); s.qAt = now; }
    if (fit(s) || moving || s.dirty) draw(s, moving);
  }
}

// Size the drawing buffer; cap pixel count so phones stay cool.
function fit(s) {
  const { canvas } = s;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return false;
  const k = Math.min(devicePixelRatio || 1, 2, Math.sqrt((s.o.pixels * s.q) / (w * h)));
  const W = Math.round(w * k), H = Math.round(h * k);
  if (canvas.width === W && canvas.height === H) return false;
  canvas.width = W; canvas.height = H;
  return true;
}

// Halton sequence: well-spread sub-pixel offsets for the jitter.
const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };

// Each frame is ray-traced into a texture at a sub-pixel offset and blended into what is there, so
// detail finer than a pixel (photon ring, edge-on disk) averages out instead of crawling as grain.
// Anything that moves the picture (glide, fly-in, tilt) raises the blend so nothing smears.
function draw(s, moving) {
  const { gl, u, canvas, o } = s;
  const W = canvas.width, H = canvas.height;
  if (!W || !H) return;
  const c = s.c || val(o.center);
  if (s.tw !== W || s.th !== H) {
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    s.tw = W; s.th = H; s.fresh = true;
  }
  const f = s.fly0 == null ? 1 : Math.min(1, (performance.now() - s.fly0) / FLY);
  const shift = s.lc ? Math.hypot((c[0] - s.lc[0]) * W, (c[1] - s.lc[1]) * H) + Math.hypot(s.px - s.lpx, s.py - s.lpy) * W * 0.25 + Math.abs((s.sz || 0) - s.lsz) * H * 2 : 0;
  s.lc = c; s.lpx = s.px; s.lpy = s.py; s.lsz = s.sz || 0;
  const a = s.fresh || !moving || f < 1 ? 1 : Math.min(1, 0.22 + shift * 0.6);
  s.fresh = false;
  const k = (s.fi = (s.fi || 0) % 16 + 1);
  gl.useProgram(s.prog);
  gl.bindFramebuffer(gl.FRAMEBUFFER, s.fb);
  gl.viewport(0, 0, W, H);
  gl.uniform2f(u.jit, a < 1 ? halton(k, 2) - 0.5 : 0, a < 1 ? halton(k, 3) - 0.5 : 0);
  gl.enable(gl.BLEND);
  gl.blendColor(0, 0, 0, a);
  gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
  gl.uniform2f(u.res, W, H);
  gl.uniform2f(u.ctr, c[0] * W, (1 - c[1]) * H);
  gl.uniform1f(u.T, s.T);
  gl.uniform1f(u.size, s.sz || val(o.size));
  // Fly-in: the camera starts far out and off to the side, then swings in and lands (expo-out).
  const e = f >= 1 ? 1 : 1 - Math.pow(2, -10 * f), away = 1 - e;
  gl.uniform1f(u.dist, 30 + 210 * away);
  gl.uniform1f(u.azim, -1.3 * away + s.px * 0.16);
  gl.uniform1f(u.incl, val(o.incl) + 0.6 * away - s.py * 0.08);
  gl.uniform1f(u.roll, o.roll + 0.55 * away);
  gl.uniform1f(u.fade, Math.min(1, f * 5));
  gl.uniform3f(u.bg, o.bg[0] / 255, o.bg[1] / 255, o.bg[2] / 255);
  gl.uniform1f(u.clear, o.clear ? 1 : 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  // Copy the averaged picture to the screen.
  gl.disable(gl.BLEND);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.useProgram(s.blit);
  gl.uniform2f(s.ub, W, H);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  s.dirty = false;
}

/** Draws a black hole into `canvas`. Returns null when WebGL is unavailable. */
export function mount(canvas, opts = {}) {
  const gl = canvas.getContext('webgl', { alpha: !!opts.clear, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) { canvas.hidden = true; return null; }
  const sh = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); return x; };
  const link = (frag) => {
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    return p;
  };
  const prog = link(FRAG);
  const blit = link('precision mediump float; uniform sampler2D t; uniform vec2 res; void main() { gl_FragColor = texture2D(t, gl_FragCoord.xy / res); }');
  // The ray tracer takes a while to compile. Where the browser can, it compiles in the background
  // and the page keeps going; the hole appears (and flies in) once it is ready.
  const par = gl.getExtension('KHR_parallel_shader_compile');
  const u = {};
  const ready = () => {
    if (par && !gl.getProgramParameter(prog, par.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(prog)); canvas.hidden = true; scenes.delete(s); return false; }
    gl.useProgram(prog);
    s.prog = prog; s.blit = blit; s.ub = gl.getUniformLocation(blit, 'res');
    s.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    s.fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, s.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    s.tw = 1; s.th = 1;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    for (const n of ['res', 'ctr', 'T', 'size', 'roll', 'incl', 'azim', 'dist', 'fade', 'bg', 'clear', 'jit']) u[n] = gl.getUniformLocation(prog, n);
    if (s.fly0 != null) s.fly0 = performance.now(); // a fly-in asked for while compiling starts now
    s.ready = null;
    return true;
  };

  const o = { center: [0.5, 0.5], size: 0.2, roll: -0.12, incl: 0.1, bg: [8, 8, 11], pixels: 4e5, active: () => true, ...opts };
  const s = { canvas, gl, u, o, ready, T: 20, speed: 1, target: 1, dirty: true, q: 1, ema: 33, qAt: 0, fly0: null, tx: 0, ty: 0, px: 0, py: 0 };
  // Mouse tilt: the camera leans a little toward the pointer.
  if (o.tilt) addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse') { s.tx = ev.clientX / innerWidth - 0.5; s.ty = ev.clientY / innerHeight - 0.5; } }, { passive: true });
  scenes.add(s);
  new ResizeObserver(() => { s.dirty = true; }).observe(canvas);
  if (!running) { running = true; requestAnimationFrame(frame); }
  return {
    /** Camera flies in from far away. Skipped under reduced motion. */
    flyIn() { if (!reduce.matches) s.fly0 = performance.now(); },
    /** Disk speed: 1 idle, about 1.8 while music plays. Eases toward it. */
    setSpeed(v) { s.target = v; },
    /** Disk phase, for things that turn with it. */
    phase() { return s.T; },
    /** Hole centre and shadow radius in viewport px. */
    hole() {
      const b = canvas.getBoundingClientRect(), c = s.c || val(o.center);
      return { x: b.left + c[0] * b.width, y: b.top + c[1] * b.height, r: (s.sz || val(o.size)) * b.height };
    },
  };
}

/**
 * Gravitational lensing for the page (Chromium only, it needs SVG filters in backdrop-filter):
 * `el` sits over the hole and bends the pixels behind it, so content scrolling past curves
 * around the hole. Light from behind appears pushed outward; the effect fades to nothing at the rim.
 */
export function lens(scene, el, active) {
  if (!navigator.userAgentData?.brands?.some((b) => b.brand === 'Chromium')) return;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute';
  // feDisplacementMap samples the nearest pixel, so wherever the lens magnifies, text goes blocky.
  // A light blur of the displaced result, masked to where the warp is strong, stands in for the
  // smooth (bilinear) sampling the filter lacks; the far field stays sharp.
  svg.innerHTML = '<filter id="bh-lens" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">'
    + '<feImage result="map" preserveAspectRatio="none"/><feImage result="mask" preserveAspectRatio="none"/>'
    + '<feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G" result="d"/>'
    + '<feGaussianBlur in="d" stdDeviation="0.8" result="b"/>'
    + '<feComposite in="b" in2="mask" operator="in" result="bm"/><feComposite in="d" in2="mask" operator="out" result="dm"/>'
    + '<feComposite in="bm" in2="dm" operator="arithmetic" k2="1" k3="1"/></filter>';
  document.body.append(svg);
  const [img, maskImg] = svg.querySelectorAll('feImage'), disp = svg.querySelector('feDisplacementMap');
  let built = 0, builtAt = 0, at = '';
  // Displacement map: each pixel samples the page a little closer to the hole (point-lens deflection).
  const build = (r0) => {
    const L = Math.round(r0 * 5), R = L / 2, max = r0 * 0.28;
    const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const OX = new Float32Array(L * L), OY = new Float32Array(L * L);
    let peak = 0;
    for (let y = 0; y < L; y++) for (let x = 0; x < L; x++) {
      const dx = x + 0.5 - R, dy = y + 0.5 - R, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, th = Math.atan2(dy, dx);
      const m = Math.min(max, (0.8 * r0 * r0) / d) * (1 - smooth(0.45 * R, R, d));
      // Lens pull toward the centre, plus a slight uneven twist (frame dragging). Kept gentle: a
      // stronger twist sheared album art and panel edges into torn shapes.
      const rad = -m * (1 + 0.1 * Math.sin(3 * th + d / r0)), tan = m * 0.12 * Math.cos(2 * th);
      const i = y * L + x;
      OX[i] = ux * rad - uy * tan; OY[i] = uy * rad + ux * tan;
      peak = Math.max(peak, Math.abs(OX[i]), Math.abs(OY[i]));
    }
    // The map holds 8 bits per axis: spend all 255 steps on the range actually used, so each step
    // is as small as it can be (a coarser step shows up as stair-stepped edges).
    const S = 2 * peak + 1;
    const c = document.createElement('canvas'); c.width = c.height = L;
    const ctx = c.getContext('2d'), id = ctx.createImageData(L, L), px = id.data;
    for (let i = 0; i < L * L; i++) {
      const k = i * 4;
      px[k] = Math.round(127.5 + (OX[i] / S) * 255); px[k + 1] = Math.round(127.5 + (OY[i] / S) * 255); px[k + 2] = 128; px[k + 3] = 255;
    }
    ctx.putImageData(id, 0, 0);
    img.setAttribute('href', c.toDataURL());
    // Blur mask: low-res is fine (feImage scales it up smoothly); opaque where the warp is strong.
    const M = 96, mc = document.createElement('canvas'); mc.width = mc.height = M;
    const mctx = mc.getContext('2d'), mid = mctx.createImageData(M, M);
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      const d = Math.hypot((x + 0.5) / M - 0.5, (y + 0.5) / M - 0.5) * L;
      const k = (y * M + x) * 4;
      mid.data[k] = mid.data[k + 1] = mid.data[k + 2] = 255;
      mid.data[k + 3] = 255 * Math.min(1, (0.8 * r0 * r0) / Math.max(d, 1) / max) * (1 - smooth(0.3 * R, 0.8 * R, d));
    }
    mctx.putImageData(mid, 0, 0);
    maskImg.setAttribute('href', mc.toDataURL());
    for (const e of [img, maskImg]) { e.setAttribute('width', L); e.setAttribute('height', L); }
    el.style.width = el.style.height = `${L}px`;
    disp.setAttribute('scale', S.toFixed(1));
    built = r0; builtAt = performance.now();
  };
  el.style.backdropFilter = 'url(#bh-lens)';
  (function tick() {
    requestAnimationFrame(tick);
    const on = active();
    el.hidden = !on;
    if (!on) return;
    const h = scene.hole();
    if (!h.r) return;
    if (Math.abs(h.r - built) > Math.max(2, built * 0.08) && performance.now() - builtAt > 250) build(h.r);
    // Static unless the hole moves: every change re-runs the filter over the backdrop, and running
    // it each frame (to turn and breathe the warp) made the whole page slow.
    const L = parseFloat(el.style.width);
    const next = `translate(${Math.round(h.x - L / 2)}px, ${Math.round(h.y - L / 2)}px)`;
    if (next !== at) el.style.transform = at = next;
  })();
}
