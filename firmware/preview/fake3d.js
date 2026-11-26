// 2D "fake 3D" letters: no meshes. Each letter is a small pre-baked image holding
// coverage (alpha) + a surface normal per pixel, made from the font's outline:
//   glyph mask -> distance to the edge -> rounded dome height -> normals.
// At run time a letter is only rotated / scaled / squashed in 2D (one inverse-mapped
// sample per screen pixel), but the lighting is computed from the normals with the light
// fixed on the screen, so the highlight stays top-left while the letter spins — it reads
// as a puffy 3D piece of cereal. An oblique side wall and a drop shadow add thickness.
//
// This is what the ESP32 would do too: bake the maps with a Python tool into flash
// (26 letters x 48x48 x 3 bytes ≈ 180 KB), then per frame ~30 letters x ~700 px of
// lookups + a dot product — much cheaper than rasterising 260 triangles per letter.
"use strict";

const F2D = {   // tunables (sliders change these)
  SPR: 80,          // baked image size, px
  FONT_PX: 54,      // font size inside the image
  GROW: 2.5,        // px: fatten the strokes with a round stroke (puffier, rounder corners)
  PUFF: 7,          // px: dome radius from the edge inward (bigger = rounder, softer edges)
  SIDE: 0.9,        // side wall depth in screen px per 10 px of letter size (0 = off)
  SHADOW: 1,        // drop shadow strength for letters at the surface
  SPEC: 0.55,       // glossy highlight strength
  SHINE: 18,        // highlight tightness
  TOON: false,      // cartoon colour bands instead of smooth shading
  OUTLINE: false,   // dark outline (toon look)
  RING: "none",     // outer outline around the whole letter: "none" | "white" | "dark" (sticker look)
  RING_W: 1.5,      // its width in screen px
  LEAN_TILT: 0.8,   // per g of tilt: surface letters lean (foreshortened, uphill side wall shows)
  SINK_TILT: 1.2,   // per g of tilt: surface letters sink on the downhill side (up to half)
};
const RING_DIRS = Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6)]);

// CSS family to draw with, per font key (installed system fonts via local())
const FONT_FAMILY = {
  arial_rounded: '"Arial Rounded MT Bold"', cooper_black: '"Cooper Black"', snap: '"Snap ITC"',
  gill_ultra: '"Gill Sans Ultra Bold"', bauhaus: '"Bauhaus 93"', berlin_sans: '"Berlin Sans FB Demi"',
  huninn: '"jf-openhuninn-2.1"', bakudai: '"Bakudai"', comic_bold: '"Comic Sans MS"',
};

const FONT_WEIGHT = { comic_bold: "bold " };   // goes before the size in a CSS font string
let sprites = null;      // [26] {a, nx, ny, nz: Float32Array(SPR*SPR), cu, cv, cap, r}
let spriteKey = "";

async function fontReady(key) {
  const fam = FONT_FAMILY[key];
  if (!fam) return false;
  try { await document.fonts.load(`${FONT_WEIGHT[key] || ""}${F2D.FONT_PX}px ${fam}`, "ABCSQ"); } catch (e) {}
  return document.fonts.check(`${FONT_WEIGHT[key] || ""}${F2D.FONT_PX}px ${fam}`, "A");
}

function buildSprites(key) {
  const N = F2D.SPR, fam = FONT_FAMILY[key] || '"Arial Rounded MT Bold"';
  const c = document.createElement("canvas"); c.width = c.height = N;
  const g = c.getContext("2d", { willReadFrequently: true });
  const out = [];
  g.font = `${FONT_WEIGHT[key] || ""}${F2D.FONT_PX}px ${fam}`;
  const capH = g.measureText("H").actualBoundingBoxAscent || F2D.FONT_PX * 0.7;
  for (let i = 0; i < 26; i++) {
    const ch = String.fromCharCode(65 + i);
    g.clearRect(0, 0, N, N);
    g.font = `${FONT_WEIGHT[key] || ""}${F2D.FONT_PX}px ${fam}`;
    g.textAlign = "center"; g.textBaseline = "alphabetic";
    g.fillStyle = g.strokeStyle = "#fff"; g.lineJoin = "round"; g.lineWidth = F2D.GROW * 2;
    const by = N / 2 + capH / 2;
    g.fillText(ch, N / 2, by);
    if (F2D.GROW > 0) g.strokeText(ch, N / 2, by);
    const px = g.getImageData(0, 0, N, N).data;
    const a = new Float32Array(N * N);
    let x0 = N, x1 = 0, y0 = N, y1 = 0;
    for (let p = 0; p < N * N; p++) {
      a[p] = px[4 * p + 3] / 255;
      if (a[p] > 0.5) { const x = p % N, y = (p / N) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    // distance to the outside (chamfer 3-4), in px
    const INF = 1e6, d = new Float32Array(N * N);
    for (let p = 0; p < N * N; p++) d[p] = a[p] > 0.5 ? INF : 0;
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      const p = y * N + x; if (!d[p]) continue;
      d[p] = Math.min(d[p], d[p - 1] + 3, d[p - N] + 3, d[p - N - 1] + 4, d[p - N + 1] + 4);
    }
    for (let y = N - 2; y > 0; y--) for (let x = N - 2; x > 0; x--) {
      const p = y * N + x; if (!d[p]) continue;
      d[p] = Math.min(d[p], d[p + 1] + 3, d[p + N] + 3, d[p + N + 1] + 4, d[p + N - 1] + 4);
    }
    // dome: quarter circle of radius PUFF from the edge (soft coverage gives a sub-pixel edge)
    const R = Math.max(1, F2D.PUFF), h = new Float32Array(N * N);
    for (let p = 0; p < N * N; p++) {
      const dist = d[p] ? d[p] / 3 - 0.5 + a[p] : a[p] * 0.5;
      const t = Math.min(dist / R, 1);
      h[p] = R * Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
    }
    // smooth a little, then normals from the slope
    const hs = new Float32Array(N * N);
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      const p = y * N + x;
      hs[p] = (4 * h[p] + 2 * (h[p - 1] + h[p + 1] + h[p - N] + h[p + N]) + h[p - N - 1] + h[p - N + 1] + h[p + N - 1] + h[p + N + 1]) / 16;
    }
    const nx = new Float32Array(N * N), ny = new Float32Array(N * N), nz = new Float32Array(N * N);
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      const p = y * N + x, gx = (hs[p + 1] - hs[p - 1]) / 2, gy = (hs[p + N] - hs[p - N]) / 2;
      const il = 1 / Math.hypot(gx, gy, 1);
      nx[p] = -gx * il; ny[p] = -gy * il; nz[p] = il;
    }
    const cu = (x0 + x1 + 1) / 2, cv = (y0 + y1 + 1) / 2;
    out.push({ a, nx, ny, nz, cu, cv, cap: capH + 2 * F2D.GROW, r: Math.hypot(x1 - x0 + 2, y1 - y0 + 2) / 2 });
  }
  return out;
}

async function ensureSprites(key) {
  const want = key + "|" + F2D.GROW + "|" + F2D.PUFF;
  if (want === spriteKey) return;
  spriteKey = want;
  await fontReady(key);
  sprites = buildSprites(key);
}

// bilinear sample of one channel at sprite coords (u, v)
function samp(ch, u, v, N) {
  const x = u - 0.5, y = v - 0.5, ix = Math.floor(x), iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= N - 1 || iy >= N - 1) return 0;
  const fx = x - ix, fy = y - iy, p = iy * N + ix;
  return (ch[p] * (1 - fx) + ch[p + 1] * fx) * (1 - fy) + (ch[p + N] * (1 - fx) + ch[p + N + 1] * fx) * fy;
}

// per-letter transform shared by the shadow and the letter passes
function letterXform(l) {
  const sp = sprites[l.ch];
  const s = 1 / (1 + PERSP * l.d), S = LETTER_PX * s / sp.cap;           // screen px per sprite px
  const yaw = (l.ang + (l.jang || 0)) * 0.01745329;
  const rx = l.rx + (l.jrx || 0), ry = l.ry + (l.jry || 0);
  const cxr = Math.cos(rx), cyr = Math.cos(ry);
  const qx = 1, qy = 1;   // no squash: a tilt only moves the highlight, so no flat side ever shows
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  // light & view in the letter's own frame: undo yaw, then the tilt (ry about y, rx about x)
  const lx = LIGHT_X * c + LIGHT_Y * sn, ly = -LIGHT_X * sn + LIGHT_Y * c, lz = LIGHT_Z;
  const sy_ = Math.sin(ry), sx_ = Math.sin(rx);
  let Lx = lx * cyr - lz * sy_, Lz = lx * sy_ + lz * cyr, Ly = ly;
  const Ly2 = Ly * cxr + Lz * sx_, Lz2 = -Ly * sx_ + Lz * cxr; Ly = Ly2; Lz = Lz2;
  let Vx = -sy_, Vy = 0, Vz = cyr;                                         // view (0,0,1) the same way
  const Vy2 = Vy * cxr + Vz * sx_, Vz2 = -Vy * sx_ + Vz * cxr; Vy = Vy2; Vz = Vz2;
  let hx = Lx + Vx, hy = Ly + Vy, hz = Lz + Vz; const hl = 1 / Math.hypot(hx, hy, hz); hx *= hl; hy *= hl; hz *= hl;
  return { sp, s, S, c, sn, qx, qy, ox: CX + l.x * s + (l.jx || 0), oy: CY + l.y * s + (l.jy || 0),
           Lx, Ly, Lz, hx, hy, hz, fog: l.d <= 0 ? 1 : 1 - (1 - FOG_MIN) * l.d };
}

// soft dark shadow on the soup, offset away from the light
function drawShadow2D(l) {
  const vis = l.vis ?? 1;
  if (!sprites || F2D.SHADOW <= 0 || vis < 0.01) return;
  const X = letterXform(l), N = F2D.SPR, sp = X.sp;
  const off = (2 + LETTER_PX * 0.12) * X.s * (1 - clamp(l.d, 0, 1) * 2);
  if (off <= 0.3) return;
  const sx = X.ox + off * 0.6, sy = X.oy + off * 0.9, R = sp.r * X.S + 3;
  const x0 = Math.max(0, (sx - R) | 0), x1 = Math.min(W - 1, (sx + R) | 0), y0 = Math.max(0, (sy - R) | 0), y1 = Math.min(H - 1, (sy + R) | 0);
  const k = 0.5 * F2D.SHADOW * vis;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const p = y * W + x; if (radTab[p] >= RIM_INNER) continue;
    const dx = x + 0.5 - sx, dy = y + 0.5 - sy;
    const u = (X.c * dx + X.sn * dy) / (X.S * X.qx) + sp.cu, v = (-X.sn * dx + X.c * dy) / (X.S * X.qy) + sp.cv;
    const a = samp(sp.a, u, v, N); if (a <= 0.02) continue;
    const m = 1 - k * a, px = buf[p];
    buf[p] = 0xFF000000 | ((((px >> 16) & 255) * m) << 16) | ((((px >> 8) & 255) * m) << 8) | ((px & 255) * m);
  }
}

// Tilting the bowl: letters at the surface lean with it and half-sink on the downhill side.
//  - lean: the letter is foreshortened along the downhill direction and its side wall shows on
//    the uphill side (the uphill edge rises toward the viewer)
//  - sink: the downhill part goes under the surface: it fades into the soup colour
// Both grow with the tilt (F2D.LEAN_TILT, F2D.SINK_TILT per g) and only at the surface; letters
// in a sentence take a third of it so the words stay readable. Same in firmware/soup_cereal.
function tiltLook(l) {
  const tm = Math.hypot(tiltX, tiltY);
  const surf = clamp(1 - Math.max(0, l.d) / 0.3, 0, 1) * (l.inWord ? 0.33 : 1);
  const tx = tm > 1e-4 ? tiltX / tm : 0, ty = tm > 1e-4 ? tiltY / tm : 0;
  return { tx, ty, lean: clamp(tm * F2D.LEAN_TILT, 0, 0.35) * surf, sink: clamp(tm * F2D.SINK_TILT, 0, 0.5) * surf };
}

function drawLetter2D(l) {
  if (!sprites) return;
  const X = letterXform(l), N = F2D.SPR, sp = X.sp, fog = X.fog, sh = inkShadow, vis = l.vis ?? 1;
  const T = tiltLook(l), kq = 1 / (1 - T.lean) - 1, tx = T.tx, ty = T.ty;
  // screen offset -> sprite offset: stretch along the tilt (undo the foreshortening), then rotate
  const iS = 1 / X.S;
  const m00 = (X.c * (1 + kq * tx * tx) + X.sn * kq * tx * ty) * iS, m01 = (X.c * kq * tx * ty + X.sn * (1 + kq * ty * ty)) * iS;
  const m10 = (-X.sn * (1 + kq * tx * tx) + X.c * kq * tx * ty) * iS, m11 = (-X.sn * kq * tx * ty + X.c * (1 + kq * ty * ty)) * iS;
  // oblique side wall: the letter's body seen slightly from the top-left, plus its uphill side when leaning
  const depth = F2D.SIDE * LETTER_PX / 10 * X.s, leanPx = T.lean * LETTER_PX * 0.25 * X.s;
  const wx = 0.55 * depth - tx * leanPx, wy = 0.85 * depth - ty * leanPx, wl = Math.hypot(wx, wy);
  const steps = Math.ceil(wl), ex = wx / Math.max(1, steps), ey = wy / Math.max(1, steps);
  const ringOn = F2D.RING !== "none", rw = ringOn ? F2D.RING_W * (0.6 + 0.4 * X.s) : 0;
  const R = sp.r * X.S * (1 + kq) + wl + 2 + rw;
  const ringCol = F2D.RING === "white" ? [1, 1, 0.98] : [sh[0] * 0.55, sh[1] * 0.55, sh[2] * 0.55];
  const ringR = ringCol[0] * fog + fogCol[0] * (1 - fog), ringG = ringCol[1] * fog + fogCol[1] * (1 - fog), ringB = ringCol[2] * fog + fogCol[2] * (1 - fog);
  const x0 = Math.max(0, (X.ox - R) | 0), x1 = Math.min(W - 1, (X.ox + R) | 0), y0 = Math.max(0, (X.oy - R) | 0), y1 = Math.min(H - 1, (X.oy + R) | 0);
  const base = inkBase, fc = fogCol, amb = AMBIENT;
  const su = m00 * ex + m01 * ey, sv = m10 * ex + m11 * ey;          // one wall step in sprite px
  const sinkOn = T.sink > 0.01, wline = 1 - 2 * T.sink, iAlong = 1 / (sp.r * X.S * 0.8);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const p = y * W + x; if (radTab[p] >= RIM_INNER) continue;
    const dx = x + 0.5 - X.ox, dy = y + 0.5 - X.oy;
    const u = m00 * dx + m01 * dy + sp.cu, v = m10 * dx + m11 * dy + sp.cv;
    const a = samp(sp.a, u, v, N);
    let r, g, b, cov = 0;
    if (a > 0.02) {
      const nx = samp(sp.nx, u, v, N), ny = samp(sp.ny, u, v, N), nz = samp(sp.nz, u, v, N);
      const il = 1 / (Math.hypot(nx, ny, nz) || 1);
      const ndl = (nx * X.Lx + ny * X.Ly + nz * X.Lz) * il;
      let lum = amb + (1 - amb) * clamp(ndl / LIGHT_Z, 0, 1);
      let spec = Math.pow(clamp((nx * X.hx + ny * X.hy + nz * X.hz) * il, 0, 1), F2D.SHINE) * F2D.SPEC;
      if (F2D.TOON) { lum = lum > 0.85 ? 1 : lum > 0.6 ? 0.78 : lum > 0.38 ? 0.55 : 0.35; spec = spec > 0.25 ? 0.5 : 0; }
      if (F2D.OUTLINE && a < 0.75) lum *= 0.25, spec = 0;
      // shade = blend from the chosen shadow colour to the letter colour (never plain black),
      // then fade toward the broth colour with depth
      r = (sh[0] + (base[0] - sh[0]) * lum + spec) * fog + fc[0] * (1 - fog);
      g = (sh[1] + (base[1] - sh[1]) * lum + spec) * fog + fc[1] * (1 - fog);
      b = (sh[2] + (base[2] - sh[2]) * lum + spec) * fog + fc[2] * (1 - fog);
      cov = a;
    }
    if (cov < 1 && steps > 0) {          // side wall behind the face
      let sa = 0, k = 1;
      for (; k <= steps; k++) { sa = samp(sp.a, u - su * k, v - sv * k, N); if (sa > 0.5) break; }
      if (sa > 0.02) {
        const sv_ = 0.42 - 0.18 * k / steps;               // side wall: mostly shadow colour
        const wr = (sh[0] + (base[0] - sh[0]) * sv_) * fog + fc[0] * (1 - fog);
        const wg = (sh[1] + (base[1] - sh[1]) * sv_) * fog + fc[1] * (1 - fog);
        const wb = (sh[2] + (base[2] - sh[2]) * sv_) * fog + fc[2] * (1 - fog);
        if (cov > 0) { r = r * cov + wr * (1 - cov); g = g * cov + wg * (1 - cov); b = b * cov + wb * (1 - cov); }
        else { r = wr; g = wg; b = wb; }
        cov = cov + (1 - cov) * Math.min(1, sa * 1.5);
      }
    }
    if (ringOn && cov < 0.98) {          // outer outline: any part of the letter (face or side) within rw px
      let oa = 0;
      const sdx = su * steps, sdy = sv * steps;
      for (const [cx, cy] of RING_DIRS) {
        const ou = (m00 * cx + m01 * cy) * rw, ov = (m10 * cx + m11 * cy) * rw;
        oa = Math.max(oa, samp(sp.a, u + ou, v + ov, N), steps > 0 ? samp(sp.a, u + ou - sdx, v + ov - sdy, N) : 0);
        if (oa > 0.95) break;
      }
      oa = Math.min(1, oa * 1.6);
      if (oa > 0.02) {
        if (cov > 0) { r = r * cov + ringR * (1 - cov); g = g * cov + ringG * (1 - cov); b = b * cov + ringB * (1 - cov); }
        else { r = ringR; g = ringG; b = ringB; }
        cov = cov + (1 - cov) * oa;
      }
    }
    if (sinkOn && cov > 0.02) {          // downhill part under the surface: seen through the soup,
      // the letter is laid on the soup in "overlay" mode (soup = base layer) instead of covering it
      const f = clamp(((dx * tx + dy * ty) * iAlong - wline) / 0.25 + 0.5, 0, 1);
      if (f > 0) {
        const q = buf[p], s0 = (q & 255) / 255, s1 = ((q >> 8) & 255) / 255, s2 = ((q >> 16) & 255) / 255;
        const ov = (bs, l) => bs < 0.5 ? 2 * bs * l : 1 - 2 * (1 - bs) * (1 - l);
        const o0 = ov(s0, clamp(r, 0, 1)), o1 = ov(s1, clamp(g, 0, 1)), o2 = ov(s2, clamp(b, 0, 1));
        r += (o0 - r) * f; g += (o1 - g) * f; b += (o2 - b) * f;
      }
    }
    cov *= vis;                          // fading out while sunk under a sentence
    if (cov <= 0.02) continue;
    const px = buf[p], br = px & 255, bg = (px >> 8) & 255, bb = (px >> 16) & 255;   // ImageData = ABGR
    const R8 = clamp(r * 255, 0, 255) * cov + br * (1 - cov), G8 = clamp(g * 255, 0, 255) * cov + bg * (1 - cov), B8 = clamp(b * 255, 0, 255) * cov + bb * (1 - cov);
    buf[p] = rgb(R8, G8, B8);
  }
  trisDrawn += 1;
}
