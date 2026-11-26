// The "new look" screen: firmware/preview/index.html (branch art/cereal-letter-preview, the
// 2D fake-3D cereal letters, palettes, fonts, ripples) running inside an iframe.
//
// The preview page is used as-is, so every later change to it shows up here too. We only:
//  - hide its own round screen (the simulator shows it on the ladle) and keep its settings panel
//  - feed it the simulator's stir / tilt / scoop instead of its own mouse and arrow keys
//  - copy its 240x240 canvas onto the ladle's screen every frame
//
// Feeding it input reaches into the preview's global variables (handW, dragging, lastT, tiltX,
// tiltY, forming, fluidOmega, stepPhysics, scoop ...). If the preview renames those, update BRIDGE.

import { SENTENCES as SIM_SENTENCES } from './soup.js';

export const PREVIEW_SRC = '../../firmware/preview/index.html';

// A real hand tips the spoon much less than the preview's arrow keys (0.42 g): 20 degrees is only
// 0.34 g and letters crawled. Sensor tilt (phone here, the IMU on the device) is multiplied by this
// before it reaches the preview's physics. Same value as IMU_TILT_GAIN in firmware/soup_cereal.
export const IMU_TILT_GAIN = 2.0;

// The simulator's default look (picked 2026-11-17). The preview keeps its settings in
// localStorage under this key; when there are none (first visit, or its "恢復預設參數" button),
// these are written there and the preview reloads with them. Keys are the preview's control ids.
const STORE = 'soupPreview.v1';
export const SCREEN_DEFAULTS = {
  mode: '2d', palette: 'milk', font: 'arial_rounded', ring: 'dark', ringW: '0.75',
  colorOn: true, col0: '#ff9fb8', col1: '#ffd56b', col2: '#b88ef5', colShadow: '#395879',
  grow: '2.5', puff: '7', side: '0.9', spec: '0.55', shadow: '1', toon: true, outline: false, hideSunk: true,
  size: '26', count: '30', floatFrac: '0.4', jiggle: '1', swirlMax: '3', spin: '0.35',
  rippleLife: '3.2', ripple: '1', amb: '0.22', soupColOn: true, soupCol: '#e5dbbd',
  glossMove: '0.4', glossLag: '0.6', rimShadow: '0.24', rimLight: '0.07', sideShade: '0.07',
  rimShadowU: '0.65', rimShadowW: '0.18', rimLightW: '0.11', minDist: '28', leanTilt: '0.8', sinkTilt: '1.2', hlStretch: '3', hlWave: '1', shadeCol: '#f4a862', lightCol: '#ffffff', bowlRim: false,
};

const PANEL_CSS = `
  html, body { background: #26262c !important; }
  main { display: block !important; padding: 0 !important; }
  .screen, .slot, #pip, aside > h1, aside > p.hint:first-of-type { display: none !important; }
  aside { width: auto !important; border-radius: 0 !important; padding: 2px 16px 16px !important; }
  aside > h2:first-of-type { margin-top: 10px !important; }
`;

// runs inside the preview's global scope (so it can see its top-level let/const)
const BRIDGE = `(() => {
  // use the simulator's (= firmware's) sentences instead of the preview's own list
  SENTENCES.splice(0, SENTENCES.length, ...${JSON.stringify(SIM_SENTENCES)});
  lastSentence = -1;
  const ext = { on: false, tx: 0, ty: 0 };
  const physics = stepPhysics;
  stepPhysics = function (dt, t) {
    if (ext.on) { tiltX = ext.tx; tiltY = ext.ty; }
    return physics(dt, t);
  };
  window.__soupSim = {
    drive(s, tx, ty) {
      ext.on = true; ext.tx = tx; ext.ty = ty;
      // its frame loop turns handW into stir (stir = handW * STIR_GAIN) while "dragging"
      handW = s / STIR_GAIN; dragging = true; lastT = performance.now();
    },
    release() { ext.on = false; dragging = false; },
    scoop() { scoop(); },
    state() {
      return {
        forming, fluidOmega, omegaMax: OMEGA_MAX,
        sentence: forming && lastSentence >= 0 ? SENTENCES[lastSentence] : '',
      };
    },
  };
})();`;

export class CerealScreen {
  constructor(iframe) {
    this.iframe = iframe;
    this.api = null;
    this.canvas = null;
    this.wasForming = false;
    iframe.addEventListener('load', () => this.attach());
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.iframe.src = PREVIEW_SRC;
  }

  // unload it while the firmware look is shown, so two soups don't both run (its settings are
  // kept in localStorage and come back next time)
  stop() {
    if (!this.running) return;
    this.running = false;
    this.api = null; this.canvas = null; this.wasForming = false; this.state = null;
    this.iframe.src = 'about:blank';
  }

  // also runs again when the preview reloads itself (it does when its files change on disk)
  attach() {
    this.api = null; this.canvas = null;
    let w, d;
    try { w = this.iframe.contentWindow; d = this.iframe.contentDocument; } catch (e) { return; }
    const c = d && d.getElementById('c');
    if (!c) return;
    try {
      if (w.localStorage.getItem(STORE) === null) {
        w.localStorage.setItem(STORE, JSON.stringify(SCREEN_DEFAULTS));
        w.location.reload();   // attach() runs again once it has loaded them
        return;
      }
    } catch (e) { /* storage blocked: the preview's own defaults are used */ }
    const st = d.createElement('style');
    st.textContent = PANEL_CSS;
    d.head.appendChild(st);
    try {
      w.eval(BRIDGE);
      this.api = w.__soupSim;
      this.canvas = c;
    } catch (e) {
      console.error('Could not connect to the screen preview', e);
      this.onerror?.(e);
    }
  }

  get ready() { return !!this.api; }

  // returns 'scoop' / 'scatter' when a sentence came up or broke up since last frame
  step(stir, tiltX, tiltY) {
    if (!this.api) return null;
    this.api.drive(stir, tiltX, tiltY);
    const s = this.api.state();
    let ev = null;
    if (s.forming !== this.wasForming) ev = s.forming ? 'scoop' : 'scatter';
    this.wasForming = s.forming;
    this.state = s;
    return ev;
  }

  scoop() { this.api?.scoop(); }

  drawTo(ctx) {
    if (this.canvas) ctx.drawImage(this.canvas, 0, 0);
  }
}
