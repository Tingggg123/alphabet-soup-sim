// Alphabet soup engine: a JavaScript port of firmware/soup_imu/soup_imu.ino
// (physics, sentence layout, soup background and the flat-shaded 3D letter rasteriser).
// Keep the constants in step with the firmware so the web screen behaves like the device.
import { MESH_UNIT, MESH_V, MESH_T, MESH_L } from './letters.js';

export const W = 240, H = 240;
const CX = 120, CY = 120;
const RIM_INNER = 113, RIM_OUTER = 120;
const WALL_R = 100;

const NUM_LETTERS = 30;
const LETTER_PX = 26;
const MIN_DIST = 22;
const MIN_DDEPTH = 0.25;

const PERSP = 0.6;
const FOG_MIN = 0.18;
const WORD_DEPTH = 0.0;
const SINK_DEPTH = 0.75;
// Preview branch art/cereal-letter-preview (4c9ee43): while a sentence is up, the other letters
// sink and fade out; they fade back in when it breaks up. Not in the firmware yet.
const FADE_OUT_RATE = 1.6;   // 1/s
const FADE_IN_RATE = 1.2;    // 1/s
const DEPTH_TURB = 9.0;
const TUMBLE_ACC = 40.0;
const FACEUP_K = 6.0;

export const OMEGA_MAX = 7.0;
const FLUID_SPINUP = 3.0;
const FLUID_COAST = 0.6;
const COUPLING = 2.5;
const DRIFT_ACC = 10.0;
const TURB_ACC = 260.0;

export const STIR_GAIN = 0.8;
const STIR_ACC_MIN = 0.05;
const STIR_ACC_FULL = 0.25;
const STIR_W_MAX = 25.0;
const GRAV_TAU = 1.0;
export const SCATTER_STIR = 2.0;
const SCATTER_GRACE_MS = 800;
export const SCOOP_SHAKE_G = 1.3;
const SCOOP_COOLDOWN_MS = 1000;

export const VIB_SCOOP_MS = 120;
export const VIB_SCATTER_MS = 60;

const TILT_ACC = 900.0;
const TILT_DEADZONE = 0.03;
const TILT_DEEP = 0.7;

const LIGHT_X = -0.38, LIGHT_Y = -0.48, LIGHT_Z = 0.79;
const AMBIENT = 0.22;

const SOUP_BANDS = 8;
const ZB = 64;

// same as soup_imu.ino; A-Z and spaces only (no punctuation meshes). The new-look preview
// (cereal.js) is given this list too.
export const SENTENCES = [
  'SCOOP UP', 'YES', 'NO', 'TRY AGAIN', 'HA HA NO', 'SUIT YOURSELF',
];
const MAX_SENT_LETTERS = 18;
const SENT_R = 92;
const LETTER_ADV = 19;
const LINE_H = 30;

const TWO_PI = Math.PI * 2;
const clampf = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const frand = (a, b) => a + Math.random() * (b - a);
function wrapPi(a) {
  a = (a + Math.PI) % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a - Math.PI;
}

// RGBA as a little-endian uint32 (ImageData order)
const grey32 = new Uint32Array(256);
for (let i = 0; i < 256; i++) grey32[i] = 0xff000000 | (i << 16) | (i << 8) | i;

// ---------------------------------------------------------------------------
// IMU gesture reading (port of updateImu). Feed it accelerometer (g, gravity
// included) and gyro (rad/s, bias removed) in screen-aligned axes:
// x = screen right, y = screen up, z = out of the screen.
// ---------------------------------------------------------------------------
export class ImuReader {
  constructor() { this.reset(); }
  reset(a) {
    this.gEst = a ? [a[0], a[1], a[2]] : [0, 0, 1];
    this.stirW = 0; this.stirAmp = 0; this.stirLastAng = 0; this.stirLastValid = false;
    this.shakeG = 0; this.shakePeak = 0; this.scoopReadyAt = 0;
    this.stir = 0; this.tiltX = 0; this.tiltY = 0;
  }
  // returns true once per scoop gesture; quiet = the motor is running
  update(a, w, dt, nowMs, quiet) {
    const g = this.gEst;
    const c0 = w[1] * g[2] - w[2] * g[1];
    const c1 = w[2] * g[0] - w[0] * g[2];
    const c2 = w[0] * g[1] - w[1] * g[0];
    g[0] -= c0 * dt; g[1] -= c1 * dt; g[2] -= c2 * dt;
    const kg = clampf(dt / GRAV_TAU, 0, 1);
    for (let k = 0; k < 3; k++) g[k] += (a[k] - g[k]) * kg;
    const gn = Math.hypot(g[0], g[1], g[2]);
    if (gn < 0.2) return false;
    const up = [g[0] / gn, g[1] / gn, g[2] / gn];

    const lin = [a[0] - g[0], a[1] - g[1], a[2] - g[2]];
    const lv = lin[0] * up[0] + lin[1] * up[1] + lin[2] * up[2];
    const hx = lin[0] - lv * up[0], hy = lin[1] - lv * up[1];
    const amp = Math.hypot(hx, hy);
    this.stirAmp += (amp - this.stirAmp) * clampf(dt / 0.15, 0, 1);

    // downhill on the screen: x right, y down (pixel axes)
    this.tiltX = -up[0];
    this.tiltY = up[1];

    if (quiet) { this.stirLastValid = false; this.shakeG = 0; return false; }

    const yaw = w[0] * up[0] + w[1] * up[1] + w[2] * up[2];
    const flip = up[2] >= 0 ? 1 : -1;
    if (amp > STIR_ACC_MIN) {
      const ang = Math.atan2(hy, hx);
      if (this.stirLastValid) {
        let ccw = wrapPi(ang - this.stirLastAng) / dt * flip + yaw;
        ccw = clampf(ccw, -STIR_W_MAX, STIR_W_MAX);
        this.stirW += (-ccw - this.stirW) * clampf(dt / 0.25, 0, 1);
      }
      this.stirLastAng = ang;
      this.stirLastValid = true;
    } else {
      this.stirLastValid = false;
      this.stirW *= Math.exp(-dt / 0.3);
    }
    const drive = clampf((this.stirAmp - STIR_ACC_MIN) / (STIR_ACC_FULL - STIR_ACC_MIN), 0, 1);
    this.stir = this.stirW * STIR_GAIN * drive;

    this.shakeG = Math.hypot(lin[0], lin[1], lin[2]);
    this.shakePeak = Math.max(this.shakeG, this.shakePeak * Math.exp(-dt / 0.5));
    if (this.shakeG > SCOOP_SHAKE_G && nowMs >= this.scoopReadyAt) {
      this.scoopReadyAt = nowMs + SCOOP_COOLDOWN_MS;
      return true;
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// The soup
// ---------------------------------------------------------------------------
export class Soup {
  constructor(canvas) {
    this.ctx = canvas.getContext('2d');
    this.img = this.ctx.createImageData(W, H);
    this.buf = new Uint32Array(this.img.data.buffer);
    this.zbuf = new Float32Array(ZB * ZB);
    this.under = new Uint32Array(ZB * ZB);   // pixels under a fading letter, for blending
    this.angTab = new Uint8Array(W * H);
    this.radTab = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const dx = x - CX + 0.5, dy = y - CY + 0.5;
        const a = Math.atan2(dy, dx);
        this.angTab[y * W + x] = Math.round((a + Math.PI) * (256 / TWO_PI)) & 0xff;
        this.radTab[y * W + x] = Math.min(255, Math.floor(Math.hypot(dx, dy)));
      }
    }
    this.rimLUT = new Uint32Array(256);
    for (let r = 0; r < 256; r++) {
      if (r < RIM_INNER) this.rimLUT[r] = 0xff000000;
      else if (r < RIM_INNER + 2) this.rimLUT[r] = grey32[235];
      else if (r < RIM_OUTER) this.rimLUT[r] = grey32[60];
      else this.rimLUT[r] = 0xff000000;
    }
    this.soupLUT = Array.from({ length: SOUP_BANDS }, () => new Uint32Array(256));
    this.sinTab = new Float32Array(256);
    for (let i = 0; i < 256; i++) this.sinTab[i] = Math.sin(i * (TWO_PI * 3 / 256));
    this.vx = new Float32Array(128); this.vy = new Float32Array(128); this.vz = new Float32Array(128);

    this.fluidOmega = 0;
    this.bgPhase = 0;
    this.forming = false;
    this.formedAt = 0;
    this.lastSentence = -1;
    this.sentence = '';
    this.hideSunk = true;   // fade the non-sentence letters while a sentence is up
    this.initLetters();
  }

  get intensity() { return clampf(Math.abs(this.fluidOmega) / OMEGA_MAX, 0, 1); }

  initLetters() {
    this.L = [];
    for (let i = 0; i < NUM_LETTERS; i++) {
      const r = Math.sqrt(Math.random()) * (WALL_R - 5);
      const a = frand(0, TWO_PI);
      const restDepth = frand(0.45, 1.0);
      this.L.push({
        x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0,
        ang: frand(0, 360), av: frand(-20, 20),
        phase: frand(0, TWO_PI),
        spinBias: frand(0.6, 1.6) * (Math.random() < 0.5 ? 1 : -1),
        ch: Math.floor(Math.random() * 26),
        inWord: false, tx: 0, ty: 0, tAng: 0, tRx: 0, tRy: 0,
        d: restDepth, vd: 0, restDepth, vis: 1,
        rx: frand(-0.3, 0.3), ry: frand(-0.3, 0.3), wx: 0, wy: 0,
      });
    }
  }

  // ---- sentences ----
  layoutSentence(sent) {
    const words = sent.split(' ').filter(Boolean);
    for (let lines = 1; lines <= 5; lines++) {
      const lineOf = [], used = [0, 0, 0, 0, 0];
      let ln = 0, ok = true;
      for (let w = 0; w < words.length && ok; w++) {
        for (;;) {
          const ly = (ln - (lines - 1) * 0.5) * LINE_H;
          const cap = Math.floor(2 * Math.sqrt(Math.max(SENT_R * SENT_R - ly * ly, 0)) / LETTER_ADV);
          const need = used[ln] + (used[ln] ? 1 : 0) + words[w].length;
          if (need <= cap) { used[ln] = need; lineOf[w] = ln; break; }
          if (used[ln] === 0 || ++ln >= lines) { ok = false; break; }
        }
      }
      if (!ok) continue;
      const nl = ln + 1;
      const pts = [], col = [0, 0, 0, 0, 0];
      for (let w = 0; w < words.length; w++) {
        const li = lineOf[w];
        if (col[li]) col[li]++;
        const ly = (li - (nl - 1) * 0.5) * LINE_H;
        for (let c = 0; c < words[w].length; c++, col[li]++) {
          pts.push([(col[li] - (used[li] - 1) * 0.5) * LETTER_ADV, ly]);
        }
      }
      return pts;
    }
    return [];
  }

  startForming(nowMs) {
    let pick;
    do pick = Math.floor(Math.random() * SENTENCES.length);
    while (SENTENCES.length > 1 && pick === this.lastSentence);
    this.lastSentence = pick;
    const sent = SENTENCES[pick];
    const pts = this.layoutSentence(sent).slice(0, MAX_SENT_LETTERS);

    const rot = frand(-0.15, 0.15), cr = Math.cos(rot), sr = Math.sin(rot);
    const shiftX = frand(-6, 6), shiftY = frand(-6, 6);
    const used = new Array(NUM_LETTERS).fill(false);
    const L = this.L;
    let k = 0;
    for (const chr of sent) {
      if (k >= pts.length) break;
      if (chr === ' ') continue;
      const want = chr.charCodeAt(0) - 65;
      const [px, py] = pts[k];
      let best = -1, bestD = 1e9;
      for (let i = 0; i < NUM_LETTERS; i++) {
        if (used[i] || L[i].ch !== want) continue;
        const jx = px - L[i].x, jy = py - L[i].y, dd = jx * jx + jy * jy;
        if (dd < bestD) { bestD = dd; best = i; }
      }
      if (best < 0) {
        let deep = -1;
        for (let i = 0; i < NUM_LETTERS; i++) if (!used[i] && L[i].d > deep) { deep = L[i].d; best = i; }
        if (best < 0) break;
        L[best].ch = want;
      }
      const l = L[best];
      used[best] = true;
      l.inWord = true;
      const jx = px + frand(-3, 3), jy = py + frand(-4, 4);
      l.tx = jx * cr - jy * sr + shiftX;
      l.ty = jx * sr + jy * cr + shiftY;
      l.tAng = rot * 57.3 + frand(-14, 14);
      l.tRx = frand(-0.25, 0.25);
      l.tRy = frand(-0.25, 0.25);
      k++;
    }
    this.forming = true;
    this.formedAt = nowMs;
    this.sentence = sent;
  }

  scatter() {
    for (const l of this.L) {
      if (l.inWord) {
        l.vx += frand(-60, 60);
        l.vy += frand(-60, 60);
        l.av += frand(-200, 200);
      }
      l.inWord = false;
    }
    this.forming = false;
    this.sentence = '';
  }

  // Scoop gesture: rise a sentence, or scatter the one that is up. Returns 'scoop' | 'scatter'.
  scoop(nowMs) {
    if (this.forming) { this.scatter(); return 'scatter'; }
    this.startForming(nowMs);
    return 'scoop';
  }

  // One frame. stir = soup rad/s target (+ = clockwise on screen); tilt in g, pixel axes.
  // Returns 'scatter' when stirring broke up the sentence.
  step(dt, t, nowMs, stir, tiltX, tiltY) {
    let event = null;
    if (this.forming && Math.abs(stir) > SCATTER_STIR && nowMs - this.formedAt > SCATTER_GRACE_MS) {
      this.scatter();
      event = 'scatter';
    }
    const targetOmega = this.forming ? 0 : clampf(stir, -OMEGA_MAX, OMEGA_MAX);
    const rate = Math.abs(targetOmega) > Math.abs(this.fluidOmega) ? FLUID_SPINUP : FLUID_COAST;
    this.fluidOmega += (targetOmega - this.fluidOmega) * (1 - Math.exp(-dt * rate));
    this.bgPhase += this.fluidOmega * dt * (256 / TWO_PI) * 0.8 + 2 * dt;
    this.bgPhase = ((this.bgPhase % 256) + 256) % 256;
    this.stepPhysics(dt, t, tiltX, tiltY);
    return event;
  }

  stepPhysics(dt, t, tiltX, tiltY) {
    const L = this.L, fluidOmega = this.fluidOmega;
    const intensity = this.intensity;
    const kFollow = 1 - Math.exp(-dt * COUPLING);
    const tm = Math.hypot(tiltX, tiltY);

    for (const l of L) {
      if (l.inWord) {
        const k = 14, c = 5;
        const bx = l.tx + 2.5 * Math.sin(t * 0.9 + l.phase);
        const by = l.ty + 2.5 * Math.cos(t * 0.7 + l.phase * 1.3);
        l.vx += (k * (bx - l.x) - c * l.vx) * dt;
        l.vy += (k * (by - l.y) - c * l.vy) * dt;
        let a = (l.ang - (l.tAng + 6 * Math.sin(t * 0.8 + l.phase))) % 360;
        if (a > 180) a -= 360;
        if (a < -180) a += 360;
        l.ang -= a * clampf(dt * 3, 0, 1);
        l.av = 0;
      } else {
        const fvx = -l.y * fluidOmega, fvy = l.x * fluidOmega;
        l.vx += (fvx - l.vx) * kFollow;
        l.vy += (fvy - l.vy) * kFollow;
        if (tm > TILT_DEADZONE) {
          const k = TILT_ACC * (tm - TILT_DEADZONE) / tm * (1 - (1 - TILT_DEEP) * clampf(l.d, 0, 1));
          l.vx += tiltX * k * dt;
          l.vy += tiltY * k * dt;
        }
        const turb = TURB_ACC * intensity * intensity;
        l.vx += (DRIFT_ACC * Math.sin(t * 0.7 + l.phase) + frand(-turb, turb)) * dt;
        l.vy += (DRIFT_ACC * Math.cos(t * 0.53 + l.phase * 1.3) + frand(-turb, turb)) * dt;
        const targetAv = fluidOmega * 57.3 * (1 + 0.8 * l.spinBias * intensity) + 8 * l.spinBias;
        l.av += (targetAv - l.av) * kFollow;
        l.ang += l.av * dt;
      }
      l.x += l.vx * dt;
      l.y += l.vy * dt;

      let dT = l.inWord ? WORD_DEPTH + 0.06 * Math.sin(t * 1.1 + l.phase)
                        : l.restDepth * (1 - 0.6 * intensity) + 0.05 * Math.sin(t * 0.8 + l.phase);
      if (this.forming && !l.inWord) dT = Math.max(dT, SINK_DEPTH);
      const kD = l.inWord ? 5 : 1.2 + 1.5 * (1 - intensity);
      l.vd += (kD * (dT - l.d) - 2.5 * l.vd + frand(-1, 1) * DEPTH_TURB * intensity) * dt;
      l.d += l.vd * dt;
      const visT = this.forming && !l.inWord && this.hideSunk ? 0 : 1;
      l.vis += (visT - l.vis) * Math.min(1, dt * (visT < l.vis ? FADE_OUT_RATE : FADE_IN_RATE));
      if (l.d > 1) { l.d = 1; if (l.vd > 0) l.vd = -0.3 * l.vd; }
      if (l.d < -0.25) { l.d = -0.25; if (l.vd < 0) l.vd = 0; }

      if (l.inWord) {
        const k = clampf(dt * 3, 0, 1);
        const trx = l.tRx + 0.12 * Math.sin(t * 0.9 + l.phase);
        const tryy = l.tRy + 0.12 * Math.cos(t * 0.75 + l.phase * 1.5);
        l.rx = trx + wrapPi(l.rx - trx) * (1 - k);
        l.ry = tryy + wrapPi(l.ry - tryy) * (1 - k);
        l.wx = l.wy = 0;
      } else {
        const calm = 1 - intensity;
        l.wx += (frand(-1, 1) * TUMBLE_ACC * intensity - FACEUP_K * calm * wrapPi(l.rx) - 1.8 * l.wx) * dt;
        l.wy += (frand(-1, 1) * TUMBLE_ACC * intensity - FACEUP_K * calm * wrapPi(l.ry) - 1.8 * l.wy) * dt;
        l.rx += (l.wx + 0.25 * Math.cos(t * 0.6 + l.phase)) * dt;
        l.ry += (l.wy + 0.25 * Math.sin(t * 0.5 + l.phase * 1.7)) * dt;
      }
    }

    for (let i = 0; i < NUM_LETTERS; i++) {
      for (let j = i + 1; j < NUM_LETTERS; j++) {
        const A = L[i], B = L[j];
        const dx = B.x - A.x, dy = B.y - A.y, d2 = dx * dx + dy * dy;
        if (d2 >= MIN_DIST * MIN_DIST || d2 < 1e-4) continue;
        if (Math.abs(A.d - B.d) > MIN_DDEPTH) continue;
        const d = Math.sqrt(d2), push = (MIN_DIST - d) / d;
        const wi = A.inWord ? 0 : (B.inWord ? 1 : 0.5);
        const wj = B.inWord ? 0 : (A.inWord ? 1 : 0.5);
        A.x -= dx * push * wi; A.y -= dy * push * wi;
        B.x += dx * push * wj; B.y += dy * push * wj;
      }
    }

    for (const l of L) {
      const r = Math.hypot(l.x, l.y);
      if (r > WALL_R) {
        const nx = l.x / r, ny = l.y / r;
        l.x = nx * WALL_R; l.y = ny * WALL_R;
        const vn = l.vx * nx + l.vy * ny;
        if (vn > 0) { l.vx -= 1.4 * vn * nx; l.vy -= 1.4 * vn * ny; }
      }
    }
  }

  // ---- rendering ----
  render() {
    const intensity = this.intensity;
    // soup LUT
    const thresh = 0.9 - 0.3 * intensity;
    for (let b = 0; b < SOUP_BANDS; b++) {
      const rr = (b + 0.5) / SOUP_BANDS;
      const shade = 1 - 0.6 * rr * rr;
      const cb = grey32[Math.floor(34 * shade)];
      const ca = grey32[Math.floor((34 + 70 * intensity) * shade)];
      const lut = this.soupLUT[b];
      for (let i = 0; i < 256; i++) lut[i] = (this.sinTab[i] > thresh && intensity > 0.05) ? ca : cb;
    }
    // soup background
    const twist = (0.25 + 0.85 * intensity) * (this.fluidOmega >= 0 ? -1 : 1);
    const tw = Math.trunc(twist * 256), ph = Math.trunc(this.bgPhase);
    const buf = this.buf, radTab = this.radTab, angTab = this.angTab, rimLUT = this.rimLUT, soupLUT = this.soupLUT;
    for (let p = 0; p < W * H; p++) {
      const r = radTab[p];
      if (r >= RIM_INNER) { buf[p] = rimLUT[r]; continue; }
      const idx = (angTab[p] + ((r * tw) >> 8) + ph) & 0xff;
      buf[p] = soupLUT[Math.floor(r * SOUP_BANDS / RIM_INNER)][idx];
    }
    // letters back to front
    const order = this.L.slice().sort((a, b) => b.d - a.d);
    for (const l of order) this.drawLetter(l);
    this.ctx.putImageData(this.img, 0, 0);
  }

  drawLetter(l) {
    const vis = l.vis;
    if (vis < 0.01) return;
    const v0 = MESH_L[l.ch * 4], nv = MESH_L[l.ch * 4 + 1], t0 = MESH_L[l.ch * 4 + 2], nt = MESH_L[l.ch * 4 + 3];
    const s = 1 / (1 + PERSP * l.d);
    const S = LETTER_PX * s * (MESH_UNIT / 127);
    const ox = CX + l.x * s, oy = CY + l.y * s;
    const fog = l.d <= 0 ? 1 : 1 - (1 - FOG_MIN) * l.d;

    const yaw = l.ang * 0.01745329;
    const cz = Math.cos(yaw), sz = Math.sin(yaw), cy = Math.cos(l.ry), sy = Math.sin(l.ry), cx = Math.cos(l.rx), sx = Math.sin(l.rx);
    const a0 = cy, a1 = sy * sx, a2 = sy * cx;
    const b0 = 0, b1 = cx, b2 = -sx;
    const c0 = -sy, c1 = cy * sx, c2 = cy * cx;
    const m00 = cz * a0 - sz * b0, m01 = cz * a1 - sz * b1, m02 = cz * a2 - sz * b2;
    const m10 = sz * a0 + cz * b0, m11 = sz * a1 + cz * b1, m12 = sz * a2 + cz * b2;
    const m20 = c0, m21 = c1, m22 = c2;

    const vx = this.vx, vy = this.vy, vz = this.vz;
    let minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
    for (let i = 0; i < nv; i++) {
      const o = (v0 + i) * 3, x = MESH_V[o], y = MESH_V[o + 1], z = MESH_V[o + 2];
      vx[i] = ox + (m00 * x + m01 * y + m02 * z) * S;
      vy[i] = oy + (m10 * x + m11 * y + m12 * z) * S;
      vz[i] = (m20 * x + m21 * y + m22 * z) * S * 16;
      if (vx[i] < minx) minx = vx[i]; if (vx[i] > maxx) maxx = vx[i];
      if (vy[i] < miny) miny = vy[i]; if (vy[i] > maxy) maxy = vy[i];
    }
    let wx0 = Math.floor(minx), wy0 = Math.floor(miny);
    let wx1 = Math.min(Math.ceil(maxx), wx0 + ZB - 1), wy1 = Math.min(Math.ceil(maxy), wy0 + ZB - 1);
    wx0 = Math.max(wx0, 0); wy0 = Math.max(wy0, 0); wx1 = Math.min(wx1, W - 1); wy1 = Math.min(wy1, H - 1);
    if (wx0 > wx1 || wy0 > wy1) return;
    const zbuf = this.zbuf, buf = this.buf, under = this.under, fading = vis < 0.99;
    zbuf.fill(-1e9);
    if (fading) {
      for (let y = wy0; y <= wy1; y++) {
        const row = y * W, zr = (y - wy0) * ZB - wx0;
        for (let x = wx0; x <= wx1; x++) under[zr + x] = buf[row + x];
      }
    }

    for (let t = 0; t < nt; t++) {
      const o = (t0 + t) * 6;
      const nx = MESH_T[o + 3], ny = MESH_T[o + 4], nz = MESH_T[o + 5];
      const tz = m20 * nx + m21 * ny + m22 * nz;
      if (tz <= 0) continue;
      const tx = m00 * nx + m01 * ny + m02 * nz;
      const ty = m10 * nx + m11 * ny + m12 * nz;
      const ndl = (tx * LIGHT_X + ty * LIGHT_Y + tz * LIGHT_Z) / 127;
      const lum = (AMBIENT + (1 - AMBIENT) * clampf(ndl / LIGHT_Z, 0, 1)) * fog;
      const col = grey32[Math.floor(clampf(lum, 0, 1) * 255)];
      const i0 = MESH_T[o] - v0, i1 = MESH_T[o + 1] - v0, i2 = MESH_T[o + 2] - v0;
      this.rasterTri(vx[i0], vy[i0], vz[i0], vx[i1], vy[i1], vz[i1], vx[i2], vy[i2], vz[i2], col, wx0, wy0, wx1, wy1);
    }

    // fading: draw the letter solid (so its own faces still hide each other), then mix it
    // back toward what was under it
    if (fading) {
      const a = Math.round(vis * 256), b = 256 - a;
      for (let y = wy0; y <= wy1; y++) {
        const row = y * W, zr = (y - wy0) * ZB - wx0;
        for (let x = wx0; x <= wx1; x++) {
          if (zbuf[zr + x] < -1e8) continue;   // not covered by this letter
          const f = buf[row + x], u = under[zr + x];
          const r = (((f & 0xff) * a + (u & 0xff) * b) >> 8);
          const g = ((((f >> 8) & 0xff) * a + ((u >> 8) & 0xff) * b) >> 8);
          const bl = ((((f >> 16) & 0xff) * a + ((u >> 16) & 0xff) * b) >> 8);
          buf[row + x] = 0xff000000 | (bl << 16) | (g << 8) | r;
        }
      }
    }
  }

  rasterTri(ax, ay, az, bx, by, bz, cx, cy, cz, col, wx0, wy0, wx1, wy1) {
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1) return;
    const inv = 1 / area;
    const dzdx = ((bz - az) * (cy - ay) - (cz - az) * (by - ay)) * inv;
    const dzdy = ((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) * inv;
    let t;
    if (by < ay) { t = ax; ax = bx; bx = t; t = ay; ay = by; by = t; t = az; az = bz; bz = t; }
    if (cy < ay) { t = ax; ax = cx; cx = t; t = ay; ay = cy; cy = t; t = az; az = cz; cz = t; }
    if (cy < by) { t = bx; bx = cx; cx = t; t = by; by = cy; cy = t; t = bz; bz = cz; cz = t; }
    let ys = Math.ceil(ay - 0.5), ye = Math.ceil(cy - 0.5) - 1;
    if (ys < wy0) ys = wy0;
    if (ye > wy1) ye = wy1;
    if (ys > ye) return;
    const sAC = (cx - ax) / (cy - ay);
    const sAB = (by - ay) > 1e-6 ? (bx - ax) / (by - ay) : 0;
    const sBC = (cy - by) > 1e-6 ? (cx - bx) / (cy - by) : 0;
    const buf = this.buf, zbuf = this.zbuf;
    for (let y = ys; y <= ye; y++) {
      const py = y + 0.5;
      let xa = ax + (py - ay) * sAC;
      let xb = py < by ? ax + (py - ay) * sAB : bx + (py - by) * sBC;
      if (xa > xb) { t = xa; xa = xb; xb = t; }
      let xs = Math.ceil(xa - 0.5), xe = Math.ceil(xb - 0.5) - 1;
      if (xs < wx0) xs = wx0;
      if (xe > wx1) xe = wx1;
      if (xs > xe) continue;
      let zf = az + dzdx * (xs + 0.5 - ax) + dzdy * (py - ay);
      const row = y * W, zr = (y - wy0) * ZB - wx0;
      for (let x = xs; x <= xe; x++, zf += dzdx) {
        if (zf > zbuf[zr + x]) { zbuf[zr + x] = zf; buf[row + x] = col; }
      }
    }
  }
}
