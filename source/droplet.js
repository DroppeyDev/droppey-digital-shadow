// Droppey Droplet (cargo class): model, animated face, status lights.
// Design (approved render + supplier video): low, long two-tier black deck; red stripe that runs low at the front
// and kinks up toward the rear; white LED bars wrapping the front corners; red "D." badge on the front face;
// slim pole mast on the FRONT edge with loop handles each side and a tilted face screen on top.
// 8" drive wheels mid-chassis, 5" double-row casters at the corners, 360° LiDAR windows in the lower band.
// Local axes: +x is the front, +y up, +z left.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const DROPLET = { L: 1.05, W: 0.64, deckY: 0.33, mastX: 0.44, height: 1.32, track: 0.5, wheelR: 0.1 };

const C = (h) => new THREE.Color(h);
let shared = null;
function sharedMats(normalMap) {
  if (shared) return shared;
  shared = {
    shell: new THREE.MeshPhysicalMaterial({ color: C(0x111214), roughness: 0.38, metalness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.18, ...(normalMap ? { normalMap, normalScale: new THREE.Vector2(0.04, 0.04) } : {}) }),
    deck: new THREE.MeshPhysicalMaterial({ color: C(0x1d1f22), roughness: 0.28, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.12 }),
    deckTop: new THREE.MeshPhysicalMaterial({ color: C(0x2a2c30), roughness: 0.22, metalness: 0.1, clearcoat: 1.0, clearcoatRoughness: 0.08 }),
    recess: new THREE.MeshStandardMaterial({ color: C(0x050506), roughness: 0.7 }),
    glass: new THREE.MeshPhysicalMaterial({ color: C(0x020203), roughness: 0.05, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.02 }),
    mast: new THREE.MeshPhysicalMaterial({ color: C(0x151618), roughness: 0.32, metalness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.2 }),
    handle: new THREE.MeshPhysicalMaterial({ color: C(0x1a1b1e), roughness: 0.42, metalness: 0.4, clearcoat: 0.4 }),
    red: new THREE.MeshStandardMaterial({ color: C(0xc8101a), emissive: C(0xd0101a), emissiveIntensity: 0.55, roughness: 0.3 }),
    tyre: new THREE.MeshStandardMaterial({ color: C(0x0c0c0c), roughness: 0.88 }),
    hub: new THREE.MeshStandardMaterial({ color: C(0x9aa0a6), roughness: 0.35, metalness: 0.9 }),
    yellow: new THREE.MeshStandardMaterial({ color: C(0xf2c21b), roughness: 0.45 }),
    estop: new THREE.MeshPhysicalMaterial({ color: C(0xd0141b), roughness: 0.3, clearcoat: 0.8 })
  };
  return shared;
}

function badgeTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#d4141c'; g.beginPath(); g.arc(128, 128, 124, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff';
  // rounded "D" glyph like the approved badge
  g.beginPath(); g.moveTo(78, 70); g.lineTo(140, 70); g.arc(140, 128, 58, -Math.PI / 2, Math.PI / 2); g.lineTo(78, 186); g.closePath(); g.fill();
  g.fillStyle = '#d4141c'; g.beginPath(); g.moveTo(104, 100); g.lineTo(138, 100); g.arc(138, 128, 28, -Math.PI / 2, Math.PI / 2); g.lineTo(104, 156); g.closePath(); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function wordTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96; const g = c.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,0)'; g.fillRect(0, 0, 512, 96);
  g.fillStyle = '#e8e9eb'; g.font = '800 64px Syne, "DM Sans", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('DROPPEY', 256, 52);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

// Animated face: two ring eyes with a catch-light, small smile. Expressions follow the robot's state.
class Face {
  constructor() {
    this.c = document.createElement('canvas'); this.c.width = 384; this.c.height = 240; this.g = this.c.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.c); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.blink = 0; this.nextBlink = 2 + Math.random() * 4; this.look = 0; this.mood = 'idle'; this.dirty = true; this.t = 0;
  }
  set(mood) { if (mood !== this.mood) { this.mood = mood; this.dirty = true; } }
  update(dt, lookX) {
    this.t += dt; this.nextBlink -= dt;
    if (this.nextBlink < 0) { this.blink = 0.16; this.nextBlink = 2.5 + Math.random() * 4; this.dirty = true; }
    if (this.blink > 0) { this.blink -= dt; this.dirty = true; }
    const lx = Math.max(-1, Math.min(1, lookX || 0));
    if (Math.abs(lx - this.look) > 0.04) { this.look += (lx - this.look) * Math.min(1, dt * 4); this.dirty = true; }
    if (this.dirty) this.draw();
  }
  draw() {
    const g = this.g, W = 384, H = 240; this.dirty = false;
    g.fillStyle = '#040405'; g.fillRect(0, 0, W, H);
    const grd = g.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, 260); grd.addColorStop(0, 'rgba(40,44,52,0.35)'); grd.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = grd; g.fillRect(0, 0, W, H);
    const m = this.mood, col = m === 'stop' ? '#ff4038' : m === 'unknown' ? '#7d828a' : '#ffffff';
    g.strokeStyle = col; g.fillStyle = col; g.lineCap = 'round';
    const open = this.blink > 0 ? Math.max(0.08, Math.abs(this.blink - 0.08) / 0.08) : 1;
    const ox = this.look * 14;
    for (const ex of [112, 272]) {
      const ey = 120, r = m === 'happy' ? 40 : 45;
      g.save(); g.translate(ex + ox, ey); g.scale(1, open * (m === 'yield' ? 0.75 : 1));
      g.lineWidth = 12; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke();
      if (m !== 'unknown') { g.beginPath(); g.arc(6, -r - 16, 8, 0, Math.PI * 2); g.fill(); }
      g.restore();
      if (m === 'stop') { g.lineWidth = 8; g.beginPath(); g.moveTo(ex - 52, 58); g.lineTo(ex + 20 * (ex < 192 ? 1 : -1), 74); g.stroke(); }
    }
    g.lineWidth = 7; g.beginPath();
    if (m === 'stop') g.arc(192 + ox, 196, 16, Math.PI + 0.3, -0.3);
    else if (m === 'unknown') { g.moveTo(176 + ox, 182); g.lineTo(208 + ox, 182); }
    else g.arc(192 + ox, 168, m === 'happy' ? 20 : 14, 0.35, Math.PI - 0.35);
    g.stroke();
    if (m === 'unknown') { g.font = '600 22px "DM Mono", monospace'; g.textAlign = 'center'; g.fillText('NO LINK', 192, 30); }
    this.tex.needsUpdate = true;
  }
}

export function makeDroplet(opts = {}) {
  const M = sharedMats(opts.normalMap);
  const { L, W } = DROPLET;
  const g = new THREE.Group(); g.name = 'Droplet';
  const body = new THREE.Group(); g.add(body); // body pitches/rolls on its suspension; wheels stay on the floor
  const add = (geo, mat, x, y, z, parent = body, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };

  // lower tier (carries stripe, LEDs, badge)
  add(new RoundedBoxGeometry(L, 0.205, W, 5, 0.06), M.shell, 0, 0.1305, 0);
  // recessed band with LiDAR windows between tiers
  add(new RoundedBoxGeometry(L - 0.05, 0.045, W - 0.05, 3, 0.02), M.recess, 0, 0.245, 0);
  for (const x of [L / 2 - 0.03, -L / 2 + 0.03]) add(new THREE.BoxGeometry(0.012, 0.03, W * 0.7), M.glass, x, 0.245, 0);
  // upper tier: slightly overhanging deck slab with a glossy top
  add(new RoundedBoxGeometry(L + 0.02, 0.06, W + 0.015, 4, 0.025), M.deck, -0.0, 0.295, 0);
  add(new RoundedBoxGeometry(L - 0.02, 0.012, W - 0.03, 2, 0.006), M.deckTop, -0.0, 0.327, 0);
  // underside skirt
  add(new THREE.BoxGeometry(L - 0.1, 0.03, W - 0.08), M.recess, 0, 0.03, 0);

  // red stripe on both sides: low run from the front corner, kink upward, high run to the rear
  const stripe = [];
  for (const s of [1, -1]) {
    const z = s * (W / 2 + 0.0015);
    const seg = (len, x, y, rz) => { const b = new THREE.BoxGeometry(len, 0.012, 0.004); b.rotateZ(rz); b.translate(x, y, z); stripe.push(b); };
    seg(0.5, 0.24, 0.095, 0);
    seg(0.13, -0.055, 0.12, -0.62);
    seg(0.42, -0.31, 0.146, 0);
    // wrap around the front corner, low
    const w = new THREE.BoxGeometry(0.004, 0.012, 0.12); w.translate(L / 2 + 0.0015, 0.095, s * (W / 2 - 0.08)); stripe.push(w);
  }
  const stripeMesh = new THREE.Mesh(mergeGeometries(stripe), M.red); body.add(stripeMesh);

  // white LED bars: side bar near the front, upper part of the lower tier, wrapping around the corner
  const ledMat = new THREE.MeshStandardMaterial({ color: C(0x111111), emissive: C(0xf5f7ff), emissiveIntensity: 6, roughness: 0.2 });
  const leds = [];
  for (const s of [1, -1]) {
    const a = new THREE.BoxGeometry(0.17, 0.018, 0.004); a.translate(L / 2 - 0.15, 0.185, s * (W / 2 + 0.002)); leds.push(a);
    const b = new THREE.BoxGeometry(0.004, 0.018, 0.09); b.translate(L / 2 + 0.002, 0.185, s * (W / 2 - 0.07)); leds.push(b);
  }
  const ledMesh = new THREE.Mesh(mergeGeometries(leds), ledMat); body.add(ledMesh);
  // rear lights are red
  const rearMat = new THREE.MeshStandardMaterial({ color: C(0x111111), emissive: C(0xff1a12), emissiveIntensity: 3 });
  add(new THREE.BoxGeometry(0.004, 0.016, 0.22), rearMat, -L / 2 - 0.003, 0.15, 0);

  // badge and wordmarks
  const badge = new THREE.Mesh(new THREE.CircleGeometry(0.042, 40), new THREE.MeshStandardMaterial({ map: badgeTexture(), roughness: 0.3, emissive: C(0x330000), emissiveIntensity: 0.6 }));
  badge.position.set(L / 2 + 0.003, 0.15, 0); badge.rotation.y = Math.PI / 2; body.add(badge);
  const wt = wordTexture();
  for (const s of [1, -1]) { const wm = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.0375), new THREE.MeshStandardMaterial({ map: wt, transparent: true, roughness: 0.35 })); wm.position.set(-0.3, 0.195, s * (W / 2 + 0.003)); wm.rotation.y = s > 0 ? 0 : Math.PI; body.add(wm); }

  // ---- mast on the front edge: slim pole, loop handles each side, tilted face screen
  const mx = DROPLET.mastX;
  const mast = add(new RoundedBoxGeometry(0.07, 0.9, 0.085, 3, 0.015), M.mast, mx, 0.335 + 0.45, 0);
  // depth camera on the mast front and a small status light
  add(new THREE.BoxGeometry(0.008, 0.026, 0.06), M.glass, mx + 0.036, 0.62, 0);
  // handles: rounded D-loops attached top and bottom, vertical grip outward
  const handleGeo = (() => {
    const pts = [new THREE.Vector3(0, 0.1, 0), new THREE.Vector3(0, 0.1, 0.07), new THREE.Vector3(0, 0.07, 0.1), new THREE.Vector3(0, -0.07, 0.1), new THREE.Vector3(0, -0.1, 0.07), new THREE.Vector3(0, -0.1, 0)];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.2);
    return new THREE.TubeGeometry(curve, 40, 0.014, 12, false);
  })();
  for (const s of [1, -1]) { const h = add(handleGeo, M.handle, mx, 1.0, s * 0.042); h.scale.z = s; }
  // emergency stops on top of the handle loops (within a picker's reach)
  for (const s of [1, -1]) { add(new THREE.CylinderGeometry(0.022, 0.024, 0.014, 20), M.yellow, mx, 1.11, s * 0.115); add(new THREE.CylinderGeometry(0.017, 0.014, 0.022, 20), M.estop, mx, 1.128, s * 0.115); }
  // screen head
  const head = new THREE.Group(); head.position.set(mx + 0.005, 1.28, 0); head.rotation.z = -0.2; body.add(head);
  const bezel = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.2, 0.31, 4, 0.012), M.mast); bezel.castShadow = true; head.add(bezel);
  const face = new Face(); face.draw();
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.175), new THREE.MeshStandardMaterial({ map: face.tex, emissive: C(0xffffff), emissiveMap: face.tex, emissiveIntensity: 1.6, roughness: 0.15, metalness: 0 }));
  screen.position.x = 0.0157; screen.rotation.y = Math.PI / 2; head.add(screen);
  const glassCover = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.19), new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.03, transparent: true, opacity: 0.12, clearcoat: 1, envMapIntensity: 2 }));
  glassCover.position.x = 0.0165; glassCover.rotation.y = Math.PI / 2; head.add(glassCover);
  const neck = add(new THREE.CylinderGeometry(0.02, 0.02, 0.06, 12), M.mast, mx, 1.2, 0);

  // ---- wheels: two 8" drive wheels mid-chassis, four 5" double-row casters
  const wheels = new THREE.Group(); g.add(wheels);
  const drive = [];
  for (const s of [1, -1]) {
    const w = new THREE.Group(); w.position.set(0, DROPLET.wheelR, s * DROPLET.track / 2);
    const t = new THREE.Mesh(new THREE.CylinderGeometry(DROPLET.wheelR, DROPLET.wheelR, 0.05, 28).rotateX(Math.PI / 2), M.tyre); t.castShadow = true; w.add(t);
    const hb = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.052, 6).rotateX(Math.PI / 2), M.hub); w.add(hb);
    wheels.add(w); drive.push(w);
  }
  const casters = [];
  for (const x of [0.38, -0.38]) for (const s of [1, -1]) {
    const cg = new THREE.Group(); cg.position.set(x, 0.0, s * 0.24);
    const fork = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.075), M.hub); fork.position.y = 0.1; cg.add(fork);
    for (const dz of [-0.018, 0.018]) { const cw = new THREE.Mesh(new THREE.CylinderGeometry(0.0635, 0.0635, 0.03, 20).rotateX(Math.PI / 2), M.tyre); cw.position.set(-0.03, 0.0635, dz); cg.add(cw); }
    wheels.add(cg); casters.push(cg);
  }

  // ---- status light ring on the floor (projected underglow) and a contact shadow
  const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); const gr = x.createRadialGradient(64, 64, 20, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,0.0)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
  const glowMat = new THREE.MeshBasicMaterial({ map: glowTex, color: C(0xffffff), transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(L * 1.6, W * 1.9), glowMat); glow.rotation.x = -Math.PI / 2; glow.position.y = 0.006; glow.renderOrder = 2; g.add(glow);
  const aoTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
  const ao = new THREE.Mesh(new THREE.PlaneGeometry(L * 1.25, W * 1.4), new THREE.MeshBasicMaterial({ map: aoTex, transparent: true, depthWrite: false, opacity: 0.9 })); ao.rotation.x = -Math.PI / 2; ao.position.y = 0.004; ao.renderOrder = 1; g.add(ao);

  // ---- safety fields drawn on the floor (shown for the selected Droplet)
  const fieldMat = (hex, o) => new THREE.MeshBasicMaterial({ color: C(hex), transparent: true, opacity: o, depthWrite: false, side: THREE.DoubleSide });
  const fields = new THREE.Group(); fields.visible = false; g.add(fields);
  const ring = (r, mat) => { const m = new THREE.Mesh(new THREE.RingGeometry(r - 0.025, r, 64, 1, -Math.PI / 2.2, Math.PI / 1.1), mat); m.rotation.x = -Math.PI / 2; m.rotation.z = 0; m.position.y = 0.01; fields.add(m); return m; };
  const fWarn = ring(2.6, fieldMat(0xf2b552, 0.55)), fInner = ring(1.3, fieldMat(0xff8a3c, 0.6)), fProt = ring(0.9, fieldMat(0xff3b30, 0.75));
  const fillProt = new THREE.Mesh(new THREE.CircleGeometry(0.9, 48, -Math.PI / 2.2, Math.PI / 1.1), fieldMat(0xff3b30, 0.08)); fillProt.rotation.x = -Math.PI / 2; fillProt.position.y = 0.009; fields.add(fillProt);

  g.traverse(m => { if (m.isMesh && m.material === M.shell) m.castShadow = true; });
  g.userData = { body, head, face, drive, casters, ledMat, glowMat, fields, fieldRings: { fWarn, fInner, fProt, fillProt }, screen, mast };
  return g;
}

// Set lights and face for a state: 'move' | 'wait' | 'stop' | 'charge' | 'unknown' | 'idle' | 'yield' | 'load'
export function setDropletLook(g, state, t) {
  const u = g.userData;
  const pal = { move: [0xf5f7ff, 0xbfd6ff, 0.35], idle: [0xf5f7ff, 0xbfd6ff, 0.15], wait: [0xffc04a, 0xffb02e, 0.4], yield: [0xffc04a, 0xffb02e, 0.45], stop: [0xff2a1f, 0xff2a1f, 0.6], charge: [0x2bd46b, 0x2bd46b, 0.35], unknown: [0x7d828a, 0x7d828a, 0.1], load: [0x5fb3ff, 0x5fb3ff, 0.5] };
  const p = pal[state] || pal.idle;
  u.ledMat.emissive.setHex(p[0]);
  const pulse = state === 'charge' ? 0.6 + 0.4 * Math.sin(t * 2.2) : state === 'stop' ? 0.6 + 0.4 * Math.sign(Math.sin(t * 6)) : state === 'wait' || state === 'yield' ? 0.75 + 0.25 * Math.sin(t * 4) : 1;
  u.ledMat.emissiveIntensity = (state === 'unknown' ? 0.6 : 6) * pulse;
  u.glowMat.color.setHex(p[1]); u.glowMat.opacity = p[2] * pulse;
  u.face.set(state === 'stop' ? 'stop' : state === 'unknown' ? 'unknown' : state === 'yield' ? 'yield' : state === 'load' ? 'happy' : 'idle');
}
