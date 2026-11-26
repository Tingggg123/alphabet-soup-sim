// 3D ladle + soup screen + input. Model axes follow tools/blender_build_ladle.py:
// mm, origin = screen centre, +Z up, -X = handle, +Y = USB-C. The soup screen's pixel x is +X,
// pixel y (down) is -Y.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { Soup, ImuReader, STIR_GAIN, VIB_SCOOP_MS, VIB_SCATTER_MS } from './soup.js';
import { CerealScreen, IMU_TILT_GAIN } from './cereal.js';

const ASSETS = '../../assets/cad/ladle/';
const LCD_TOP = 9.1;          // BAT_TOP + FOAM + PANEL_T in the housing script
const SCREEN_R = 16.2;        // active area Φ32.4 = 240 px
const SOUP_Z = 11.2;          // lid surface, where the mouse "stirs"
const VIB_QUIET_MS = 150;

const $ = (id) => document.getElementById(id);
const clampf = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ---------------------------------------------------------------------------
// Soup
// ---------------------------------------------------------------------------
const soupCanvas = $('soup');
const soup = new Soup(soupCanvas);
const soupCtx = soupCanvas.getContext('2d');

// Which screen: 'cereal' = the new look from firmware/preview (branch art/cereal-letter-preview),
// 'firmware' = what soup_imu draws today (soup.js)
const cereal = new CerealScreen($('cereal-frame'));
const STYLE_KEY = 'soupSim.screenStyle';
let screenStyle = 'cereal';
try { if (localStorage.getItem(STYLE_KEY) === 'firmware') screenStyle = 'firmware'; } catch (e) {}
function setScreenStyle(s) {
  screenStyle = s;
  try { localStorage.setItem(STYLE_KEY, s); } catch (e) {}
  document.querySelectorAll('#style-switch button').forEach((b) => b.classList.toggle('on', b.dataset.style === s));
  $('panel-cereal').hidden = s !== 'cereal';
  $('panel-firmware').hidden = s !== 'firmware';
  $('intro-sub').textContent = s === 'cereal'
    ? '湯勺版外殼＋新畫面預覽（脆片字母）'
    : '湯勺版外殼＋韌體 soup_imu 的物理與畫面';
  if (s === 'cereal') cereal.start(); else cereal.stop();
}

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------
const view = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
view.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 1, 2000);
camera.up.set(0, 0, 1);
camera.position.set(120, -250, 175);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(-12, 0, 36);
controls.enableDamping = true;
controls.minDistance = 60;
controls.maxDistance = 500;

scene.add(new THREE.HemisphereLight(0xfff6ea, 0x8a7f74, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(-60, -40, 120);
scene.add(key);
const rim = new THREE.DirectionalLight(0xffe2c4, 0.9);
rim.position.set(80, 90, 40);
scene.add(rim);

// soft contact shadow under the bowl
{
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(60,40,20,0.35)');
  grd.addColorStop(1, 'rgba(60,40,20,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(90, 90),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.position.z = -10.7;
  scene.add(m);
}

// The ladle: a pivot at the bowl's centre that tilts and moves with the hand.
const ladle = new THREE.Group();
scene.add(ladle);

const shell = new THREE.MeshStandardMaterial({ color: 0xf1e6d2, roughness: 0.55, metalness: 0 });
const lidMat = new THREE.MeshStandardMaterial({ color: 0xe9dcc4, roughness: 0.5, metalness: 0 });
const acrylicMat = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.12,
  clearcoat: 1, depthWrite: false,
});

const screenTex = new THREE.CanvasTexture(soupCanvas);
screenTex.colorSpace = THREE.SRGBColorSpace;
const screen = new THREE.Mesh(new THREE.CircleGeometry(SCREEN_R, 96),
  new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }));
screen.position.z = LCD_TOP + 0.02;
ladle.add(screen);

const parts = {};
let partsReady = false;   // all four STLs loaded (they arrive in any order)
const loader = new STLLoader();
function loadPart(name, mat) {
  return new Promise((resolve, reject) => {
    loader.load(ASSETS + name + '.stl', (geo) => {
      geo.deleteAttribute('normal');
      geo = mergeVertices(geo, 1e-3);
      geo = toCreasedNormals(geo, Math.PI / 6);
      const mesh = new THREE.Mesh(geo, mat);
      const holder = new THREE.Group();   // animated for the exploded view
      holder.add(mesh);
      ladle.add(holder);
      parts[name] = holder;
      resolve();
    }, undefined, reject);
  });
}
Promise.all([
  loadPart('Ladle_body', shell),
  loadPart('Ladle_handle', shell),
  loadPart('Ladle_lid', lidMat),
  loadPart('Ladle_acrylic_window', acrylicMat),
]).then(() => {
  parts.Ladle_acrylic_window.children[0].renderOrder = 2;
  partsReady = true;
  $('loading').hidden = true;
}).catch((e) => {
  $('loading').textContent = '外殼模型載入失敗：' + e.message + '（要從 repo 根目錄開伺服器）';
});

function resize() {
  const w = view.clientWidth, h = view.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // portrait (phones): widen the vertical view so the ladle still fits across
  camera.fov = camera.aspect < 0.9 ? THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(16)) * 0.85 / camera.aspect)) : 32;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------------------
// Input: pointer stirring
// ---------------------------------------------------------------------------
const ray = new THREE.Raycaster();
const soupPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -SOUP_Z);
const ndc = new THREE.Vector2();
const hand = { active: false, id: -1, x: 0, y: 0, lastAng: null, lastX: 0, lastY: 0, w: 0, drive: 0 };

function hitSoup(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const p = new THREE.Vector3();
  return ray.ray.intersectPlane(soupPlane, p) ? p : null;
}

// capture on the parent so this runs before OrbitControls sees the event
view.addEventListener('pointerdown', (ev) => {
  const p = hitSoup(ev);
  if (p && Math.hypot(p.x, p.y) < 30 && !explodeTarget) {
    hand.active = true; hand.id = ev.pointerId;
    hand.x = hand.lastX = p.x; hand.y = hand.lastY = p.y; hand.lastAng = null;
    controls.enabled = false;
    view.classList.add('stirring');
  }
}, true);
addEventListener('pointermove', (ev) => {
  if (!hand.active || ev.pointerId !== hand.id) return;
  const p = hitSoup(ev);
  if (p) { hand.x = p.x; hand.y = p.y; }
});
function endStir(ev) {
  if (!hand.active || ev.pointerId !== hand.id) return;
  hand.active = false;
  controls.enabled = true;
  view.classList.remove('stirring');
}
addEventListener('pointerup', endStir);
addEventListener('pointercancel', endStir);
view.addEventListener('dblclick', (ev) => {
  const p = hitSoup(ev);
  if (p && Math.hypot(p.x, p.y) < 30) doScoop();
});

// Hand circling speed from the pointer, like updateImu does from the accelerometer.
function updateHand(dt) {
  if (hand.active) {
    const r = Math.hypot(hand.x, hand.y);
    const speed = Math.hypot(hand.x - hand.lastX, hand.y - hand.lastY) / dt;   // mm/s
    hand.lastX = hand.x; hand.lastY = hand.y;
    hand.drive += (clampf((speed - 15) / 90, 0, 1) - hand.drive) * clampf(dt / 0.15, 0, 1);
    if (r > 2.5) {
      const ang = Math.atan2(hand.y, hand.x);
      if (hand.lastAng !== null) {
        let d = ang - hand.lastAng;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        const ccw = clampf(d / dt, -25, 25);               // counter-clockwise seen from above
        hand.w += (-ccw - hand.w) * clampf(dt / 0.25, 0, 1);
      }
      hand.lastAng = ang;
    }
  } else {
    hand.w *= Math.exp(-dt / 0.3);
    hand.drive *= Math.exp(-dt / 0.3);
  }
  return hand.w * STIR_GAIN * hand.drive;
}

// ---------------------------------------------------------------------------
// Input: keyboard tilt, scoop, toggles
// ---------------------------------------------------------------------------
const keys = new Set();
addEventListener('keydown', (ev) => {
  if (ev.target.tagName === 'INPUT') return;
  const k = ev.key.toLowerCase();
  if (k === ' ') { ev.preventDefault(); if (!ev.repeat) doScoop(); return; }
  if (k === 'e' && !ev.repeat) { toggleExplode(); return; }
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'a', 'd', 'w', 's'].includes(k)) {
    ev.preventDefault();
    keys.add(k);
  }
});
addEventListener('keyup', (ev) => keys.delete(ev.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
const keyTilt = { x: 0, y: 0 };
function updateKeyTilt(dt) {
  const tx = ((keys.has('arrowright') || keys.has('d')) ? 1 : 0) - ((keys.has('arrowleft') || keys.has('a')) ? 1 : 0);
  const ty = ((keys.has('arrowdown') || keys.has('s')) ? 1 : 0) - ((keys.has('arrowup') || keys.has('w')) ? 1 : 0);
  const k = clampf(dt / 0.2, 0, 1);
  keyTilt.x += (tx * 0.45 - keyTilt.x) * k;   // ~27° at full
  keyTilt.y += (ty * 0.45 - keyTilt.y) * k;
}

// ---------------------------------------------------------------------------
// Input: phone motion sensors (DeviceMotion = the phone is the ladle)
// ---------------------------------------------------------------------------
const imu = new ImuReader();
const motion = { on: false, calib: [], flip: 1, bias: [0, 0, 0], lastT: 0, scoop: false, quietUntil: 0 };

function onMotion(e) {
  const ag = e.accelerationIncludingGravity, rr = e.rotationRate;
  if (!ag || ag.x === null) return;
  const now = performance.now();
  const a = [ag.x / 9.81, ag.y / 9.81, ag.z / 9.81];
  const w = rr ? [(rr.beta || 0) * Math.PI / 180, (rr.gamma || 0) * Math.PI / 180, (rr.alpha || 0) * Math.PI / 180] : [0, 0, 0];
  if (motion.calib) {
    // hold still ~0.5 s: gyro bias and which way the browser reports gravity
    motion.calib.push([a, w]);
    if (now - motion.calibStart > 500 && motion.calib.length > 10) {
      const n = motion.calib.length, sa = [0, 0, 0], sw = [0, 0, 0];
      for (const [ca, cw] of motion.calib) for (let k = 0; k < 3; k++) { sa[k] += ca[k] / n; sw[k] += cw[k] / n; }
      motion.flip = sa[2] < 0 ? -1 : 1;        // some browsers report -g when lying face up
      motion.bias = sw;
      imu.reset(sa.map((v) => v * motion.flip));
      motion.calib = null;
      motion.lastT = now;
      setStatus('手機感測已開啟：螢幕朝上平拿，畫小圈攪動，用力抖一下＝舀');
    }
    return;
  }
  const dt = clampf((now - motion.lastT) / 1000, 0.002, 0.05);
  motion.lastT = now;
  for (let k = 0; k < 3; k++) { a[k] *= motion.flip; w[k] -= motion.bias[k]; }
  if (imu.update(a, w, dt, now, now < motion.quietUntil)) motion.scoop = true;
}

async function startMotion() {
  if (motion.on) { stopMotion(); return; }
  if (!('DeviceMotionEvent' in window)) { setStatus('這個瀏覽器沒有動作感測'); return; }
  if (!window.isSecureContext) { setStatus('手機感測需要 HTTPS 網址（本機 http 不行）'); return; }
  try {
    if (typeof DeviceMotionEvent.requestPermission === 'function') {
      const r = await DeviceMotionEvent.requestPermission();
      if (r !== 'granted') { setStatus('沒有取得動作感測權限'); return; }
    }
  } catch (e) { setStatus('無法要求動作感測權限：' + e.message); return; }
  motion.on = true;
  motion.calib = [];
  motion.calibStart = performance.now();
  addEventListener('devicemotion', onMotion);
  $('btn-motion').classList.add('on');
  setStatus('hold still… 校正中，先別動');
  setTimeout(() => { if (motion.on && motion.calib && motion.calib.length === 0) setStatus('沒有收到感測資料（電腦通常沒有六軸）'); }, 1500);
}
function stopMotion() {
  motion.on = false;
  removeEventListener('devicemotion', onMotion);
  $('btn-motion').classList.remove('on');
  setStatus('');
}

// ---------------------------------------------------------------------------
// Scoop, vibration, exploded view
// ---------------------------------------------------------------------------
let vibUntil = 0, scoopAnimT = -1;
function vibPulse(ms) {
  const now = performance.now();
  vibUntil = now + ms;
  motion.quietUntil = now + ms + VIB_QUIET_MS;
  if (navigator.vibrate) navigator.vibrate(ms);
}
function doScoop() {
  if (screenStyle === 'cereal') cereal.scoop();   // vibration comes from cereal.step()
  else {
    const r = soup.scoop(performance.now());
    vibPulse(r === 'scoop' ? VIB_SCOOP_MS : VIB_SCATTER_MS);
  }
  scoopAnimT = 0;
}

let explodeTarget = 0, explode = 0;
function toggleExplode() {
  explodeTarget = explodeTarget ? 0 : 1;
  $('btn-explode').classList.toggle('on', !!explodeTarget);
  $('btn-explode').textContent = explodeTarget ? '組合' : '拆開';
}

$('btn-scoop').addEventListener('click', doScoop);
$('btn-explode').addEventListener('click', toggleExplode);
$('btn-motion').addEventListener('click', startMotion);
$('btn-screen').addEventListener('click', () => {
  const on = $('screen-wrap').classList.toggle('hidden');
  $('btn-screen').classList.toggle('on', !on);
});
$('opt-hide-sunk').addEventListener('change', (ev) => {
  soup.hideSunk = ev.target.checked;
  ev.target.blur();   // so Space scoops instead of toggling the box again
});
$('btn-style').addEventListener('click', () => {
  const open = $('style-panel').hidden;
  $('style-panel').hidden = !open;
  document.body.classList.toggle('panel-open', open);
  $('btn-style').classList.toggle('on', open);
});
$('style-close').addEventListener('click', () => $('btn-style').click());
document.querySelectorAll('#style-switch button').forEach((b) => b.addEventListener('click', () => setScreenStyle(b.dataset.style)));
setScreenStyle(screenStyle);
$('btn-reset').addEventListener('click', () => {
  camera.position.set(120, -250, 175);
  controls.target.set(-12, 0, 36);
});

let statusTimer = 0;
function setStatus(s) {
  $('status').textContent = s;
  $('status').hidden = !s;
  clearTimeout(statusTimer);
  if (s) statusTimer = setTimeout(() => { $('status').hidden = true; }, 6000);
}

// ---------------------------------------------------------------------------
// Frame loop
// ---------------------------------------------------------------------------
const up = new THREE.Vector3(0, 0, 1);
const Z = new THREE.Vector3(0, 0, 1);
const q = new THREE.Quaternion();
const hudEl = $('hud');
let last = performance.now(), fps = 0, fpsN = 0, fpsT = last;

function frame(now) {
  const dt = clampf((now - last) / 1000, 0.001, 0.05);
  last = now;
  const t = now / 1000;

  updateKeyTilt(dt);
  const mouseStir = updateHand(dt);
  let stir = mouseStir, tiltX = keyTilt.x, tiltY = keyTilt.y;
  if (motion.on && !motion.calib) {
    stir = Math.abs(imu.stir) > Math.abs(mouseStir) ? imu.stir : mouseStir;
    tiltX = imu.tiltX; tiltY = imu.tiltY;
    if (motion.scoop) { motion.scoop = false; doScoop(); }
  }

  let fluid = 0, intensity = 0, sentence = '';
  if (screenStyle === 'cereal') {
    const tg = motion.on && !motion.calib ? IMU_TILT_GAIN : 1;   // sensor tilt only, not the arrow keys
    const ev = cereal.step(stir, tiltX * tg, tiltY * tg);
    if (ev) vibPulse(ev === 'scoop' ? VIB_SCOOP_MS : VIB_SCATTER_MS);
    cereal.drawTo(soupCtx);
    const st = cereal.state;
    if (st) { fluid = st.fluidOmega; intensity = clampf(Math.abs(fluid) / st.omegaMax, 0, 1); sentence = st.sentence; }
  } else {
    if (soup.step(dt, t, now, stir, tiltX, tiltY) === 'scatter') vibPulse(VIB_SCATTER_MS);
    soup.render();
    fluid = soup.fluidOmega; intensity = soup.intensity; sentence = soup.sentence;
  }
  screenTex.needsUpdate = true;

  // ladle pose: tilt so "downhill" on the screen points down, wobble with the hand
  if (motion.on && !motion.calib) up.set(imu.gEst[0], imu.gEst[1], imu.gEst[2]).normalize();
  else up.set(-tiltX, tiltY, Math.sqrt(Math.max(0.05, 1 - tiltX * tiltX - tiltY * tiltY))).normalize();
  q.setFromUnitVectors(up, Z);
  ladle.quaternion.slerp(q, clampf(dt / 0.08, 0, 1));
  let ox = 0, oy = 0, oz = 0;
  if (hand.active && hand.drive > 0.05) {
    const a = Math.atan2(hand.y, hand.x);
    ox = Math.cos(a) * 2.5 * hand.drive; oy = Math.sin(a) * 2.5 * hand.drive;
  }
  if (scoopAnimT >= 0) {
    scoopAnimT += dt;
    oz = 9 * Math.sin(Math.PI * Math.min(scoopAnimT / 0.35, 1));
    if (scoopAnimT > 0.35) scoopAnimT = -1;
  }
  if (now < vibUntil) { ox += (Math.random() - 0.5) * 0.5; oy += (Math.random() - 0.5) * 0.5; }
  ladle.position.lerp(new THREE.Vector3(ox, oy, oz), clampf(dt / 0.06, 0, 1));

  // exploded view: lid unlocks (22° back) and lifts, handle slides up off its rail
  explode += (explodeTarget - explode) * clampf(dt / 0.25, 0, 1);
  const e = explode * explode * (3 - 2 * explode);
  if (partsReady) {
    parts.Ladle_lid.position.z = 26 * e;
    parts.Ladle_lid.rotation.z = THREE.MathUtils.degToRad(22) * e;
    parts.Ladle_acrylic_window.position.z = 34 * e;
    parts.Ladle_handle.position.set(-12 * e, 0, 24 * e);
    screen.position.z = LCD_TOP + 0.02 + 12 * e;
  }

  controls.update();
  renderer.render(scene, camera);

  fpsN++;
  if (now - fpsT > 500) { fps = fpsN * 1000 / (now - fpsT); fpsN = 0; fpsT = now; }
  hudEl.textContent =
    `${fps.toFixed(0)} fps\n` +
    `攪動 ${stir >= 0 ? '+' : ''}${stir.toFixed(1)} rad/s\n` +
    `湯速 ${fluid >= 0 ? '+' : ''}${fluid.toFixed(1)}（${Math.round(intensity * 100)}%）\n` +
    `傾斜 ${tiltX.toFixed(2)} / ${tiltY.toFixed(2)} g` +
    (motion.on && !motion.calib ? `\n抖動峰值 ${imu.shakePeak.toFixed(2)} g（門檻 1.3）` : '') +
    (sentence ? `\n句子：${sentence}` : '');

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
