// The warehouse: hall, racking with stock, docks with daylight, pack stations, chargers, conveyor.
// Also builds the static physics colliders and the navigation grid.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addReflection, LAYER_NO_REFLECT, LAYER_ROOF } from './engine.js';

export const HALL = { x0: -34, x1: 34, z0: -22, z1: 22, h: 10.5 };
export const RACK = { x0: -32, x1: -8.6, depth: 2.3, rowsZ: [-14.6, -9.4, -4.2, 1.0, 6.2, 11.4], aislesZ: [-12, -6.8, -1.6, 3.6, 8.8], bay: 2.6, levels: [0, 1.65, 3.3, 4.95], top: 6.4 };
export const PACK = { x: 8.5, z: [-11, -5, 1, 7] };
export const DOCK = { x: 34, z: [-15, -8, -1, 6, 13], open: [true, true, false, true, false] };
export const CHARGE = { z: -19.8, x: [-4, -1.6, 0.8, 3.2, 5.6, 8.0, 10.4, 12.8] };
export const CROSS = { x: -5.2 };

const tl = new THREE.TextureLoader();
function T(url, srgb, rep = 1, aniso = 8) {
  const t = tl.load(url); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
}
export const S = (hex) => new THREE.Color(hex);

function boxGeo(list) { // [w,h,d,x,y,z,(rx,ry,rz)]
  return mergeGeometries(list.map(([w, h, d, x, y, z, rx = 0, ry = 0, rz = 0]) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    g.translate(x, y, z); return g;
  }));
}
export { boxGeo };

export function buildWorld(E, RAPIER, physics, aniso) {
  const { scene, refl, tier } = E;
  const root = new THREE.Group(); scene.add(root);
  const shadows = (o, c = true, r = true) => { o.traverse(m => { if (m.isMesh) { m.castShadow = c; m.receiveShadow = r; } }); return o; };
  const add = (o, c, r) => { root.add(shadows(o, c, r)); return o; };

  // ---------------------------------------------------------------- materials
  const tx = 'tex/';
  const mats = {};
  const floorA = T(tx + 'concrete_a.jpg', true, 1, aniso), floorR = T(tx + 'concrete_r.jpg', false, 1, aniso), floorN = T(tx + 'concrete_n.jpg', false, 1, aniso);
  mats.floor = addReflection(new THREE.MeshStandardMaterial({ map: floorA, roughnessMap: floorR, normalMap: floorN, normalScale: new THREE.Vector2(0.35, 0.35), roughness: 1.0, metalness: 0, envMapIntensity: 0.55 }), refl, 0.9);
  const cartonA = T(tx + 'carton_a.jpg', true, 1, aniso), cartonN = T(tx + 'carton_n.jpg', false, 1, aniso);
  mats.carton = new THREE.MeshStandardMaterial({ map: cartonA, normalMap: cartonN, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.86, envMapIntensity: 0.7 });
  mats.wood = new THREE.MeshStandardMaterial({ map: T(tx + 'wood_a.jpg', true, 1, aniso), normalMap: T(tx + 'wood_n.jpg', false, 1, aniso), roughness: 0.9, envMapIntensity: 0.6 });
  const powderN = T(tx + 'powder_n.jpg', false, 4, aniso), scuffR = T(tx + 'scuff_r.jpg', false, 2, aniso);
  mats.beam = new THREE.MeshStandardMaterial({ color: S(0xe35d12), roughness: 0.42, metalness: 0.15, normalMap: powderN, normalScale: new THREE.Vector2(0.15, 0.15), envMapIntensity: 1 });
  const upA = T(tx + 'upright_a.png', true, 1, aniso); upA.repeat.set(1, 14);
  mats.upright = new THREE.MeshStandardMaterial({ map: upA, roughness: 0.4, metalness: 0.2, envMapIntensity: 1 });
  mats.steel = new THREE.MeshStandardMaterial({ color: S(0x9aa1a8), roughness: 0.35, metalness: 0.9, normalMap: powderN, normalScale: new THREE.Vector2(0.08, 0.08) });
  mats.galv = new THREE.MeshStandardMaterial({ color: S(0xb9bfc5), roughness: 0.45, metalness: 0.85, roughnessMap: scuffR });
  mats.darkSteel = new THREE.MeshStandardMaterial({ color: S(0x2b2e33), roughness: 0.5, metalness: 0.6 });
  mats.wall = new THREE.MeshStandardMaterial({ map: T(tx + 'clad_a.jpg', true, 1, aniso), normalMap: T(tx + 'clad_n.jpg', false, 1, aniso), roughness: 0.55, metalness: 0.35, envMapIntensity: 0.8 });
  mats.plinth = new THREE.MeshStandardMaterial({ color: S(0x8e9196), roughness: 0.92, normalMap: floorN, normalScale: new THREE.Vector2(0.6, 0.6) });
  mats.roof = new THREE.MeshStandardMaterial({ color: S(0xc9cdd2), roughness: 0.7, metalness: 0.3, normalMap: T(tx + 'clad_n.jpg', false, 1, aniso), side: THREE.DoubleSide });
  mats.truss = new THREE.MeshStandardMaterial({ color: S(0xdfe2e6), roughness: 0.5, metalness: 0.5 });
  const filmN = T(tx + 'film_n.jpg', false, 1, aniso);
  mats.film = new THREE.MeshPhysicalMaterial({ color: S(0xe9eef3), roughness: 0.18, metalness: 0, transparent: true, opacity: 0.38, normalMap: filmN, normalScale: new THREE.Vector2(0.9, 0.9), envMapIntensity: 1.6, depthWrite: false, clearcoat: 0.4 });
  const paint = (hex, o = 0.95) => new THREE.MeshStandardMaterial({ color: S(hex), roughness: 0.5, transparent: true, opacity: o, roughnessMap: scuffR, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false });
  mats.lineY = paint(0xf0b414, 0.9); mats.lineW = paint(0xf2f2ee, 0.88); mats.lineG = paint(0x2e8b57, 0.55); mats.lineR = paint(0xd61f26, 0.85);
  mats.hazard = new THREE.MeshStandardMaterial({ map: (() => { const c = document.createElement('canvas'); c.width = 128; c.height = 32; const g = c.getContext('2d'); g.fillStyle = '#f1c21b'; g.fillRect(0, 0, 128, 32); g.fillStyle = '#151515'; for (let x = -32; x < 128; x += 32) { g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 16, 32); g.lineTo(x + 32, 0); g.lineTo(x + 16, 0); g.fill(); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; })(), roughness: 0.6 });
  mats.lamp = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: S(0xfff4e2), emissiveIntensity: 9 });
  mats.rubber = new THREE.MeshStandardMaterial({ color: S(0x141414), roughness: 0.9 });
  mats.toteBlue = new THREE.MeshStandardMaterial({ color: S(0x2459a8), roughness: 0.55, normalMap: powderN, normalScale: new THREE.Vector2(0.05, 0.05) });
  mats.toteGrey = new THREE.MeshStandardMaterial({ color: S(0x50565e), roughness: 0.55 });
  mats.bench = new THREE.MeshStandardMaterial({ color: S(0xd8d2c4), roughness: 0.75 });
  mats.glass = new THREE.MeshPhysicalMaterial({ color: S(0xcfe3f0), roughness: 0.05, metalness: 0, transmission: 0, transparent: true, opacity: 0.22, envMapIntensity: 2 });
  E.mats = mats;

  // ---------------------------------------------------------------- outside: sky, yard, daylight
  const skyGeo = new THREE.SphereGeometry(300, 32, 16);
  const sky = new THREE.Mesh(skyGeo, new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: {},
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'varying vec3 vP; void main(){ float y = max(vP.y, 0.0); vec3 hor = vec3(2.6,2.75,2.9); vec3 zen = vec3(0.55,0.85,1.6); vec3 c = mix(hor, zen, pow(y, 0.55)); c = mix(vec3(0.9,0.9,0.88), c, smoothstep(-0.05,0.02,vP.y)); gl_FragColor = vec4(c, 1.0); }'
  }));
  sky.layers.set(0); root.add(sky);
  const yard = new THREE.Mesh(new THREE.PlaneGeometry(220, 220), new THREE.MeshStandardMaterial({ color: S(0x6a6c6f), roughness: 0.95, map: floorA, normalMap: floorN }));
  yard.material.map = floorA.clone(); yard.material.map.repeat.set(30, 30); yard.material.map.needsUpdate = true;
  yard.rotation.x = -Math.PI / 2; yard.position.y = -0.02; yard.receiveShadow = true; root.add(yard);

  // ---------------------------------------------------------------- floor and markings
  const FW = HALL.x1 - HALL.x0, FD = HALL.z1 - HALL.z0;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(FW, FD), mats.floor);
  [floorA, floorR, floorN].forEach(t => t.repeat.set(FW / 6, FD / 6));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.layers.set(0); root.add(floor);
  E.floor = floor;
  const marks = [];
  const flat = (w, d, mat, x, z, rot = 0) => { const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2); if (rot) g.rotateY(rot); g.translate(x, 0.004, z); marks.push([g, mat]); };
  // aisle edges along every rack row front
  for (const z of RACK.rowsZ) for (const s of [-1, 1]) flat(RACK.x1 - RACK.x0 + 0.3, 0.08, mats.lineY, (RACK.x0 + RACK.x1) / 2, z + s * (RACK.depth / 2 + 0.12));
  // cross aisle lanes and pedestrian walkway
  flat(0.1, FD - 6, mats.lineY, CROSS.x - 2.6, 0); flat(0.1, FD - 6, mats.lineY, CROSS.x + 2.6, 0);
  flat(1.3, FD - 8, mats.lineG, 1.2, 0);
  for (let z = HALL.z0 + 4; z < HALL.z1 - 3; z += 1.6) flat(1.0, 0.22, mats.lineW, 1.2, z);
  // pack station boxes and dock staging lanes
  for (const z of PACK.z) { const cx = PACK.x - 0.92, cz = z + 2.32; flat(1.5, 0.06, mats.lineY, cx, cz - 0.5); flat(1.5, 0.06, mats.lineY, cx, cz + 0.5); flat(0.06, 1.06, mats.lineY, cx - 0.75, cz); flat(0.06, 1.06, mats.lineY, cx + 0.75, cz); }
  for (const z of DOCK.z) { for (const s of [-1, 1]) flat(9, 0.08, mats.lineY, 28.5, z + s * 1.35); flat(0.08, 2.8, mats.lineW, 24, z); }
  // charging bays
  for (const x of CHARGE.x) { flat(0.06, 1.6, mats.lineW, x - 0.9, CHARGE.z + 0.4); flat(0.06, 1.6, mats.lineW, x + 0.9, CHARGE.z + 0.4); }
  // "STOP" bars at aisle mouths
  for (const z of RACK.aislesZ) flat(0.25, 2.4, mats.lineR, RACK.x1 + 0.6, z);
  const byMat = new Map(); marks.forEach(([g, m]) => { if (!byMat.has(m)) byMat.set(m, []); byMat.get(m).push(g); });
  byMat.forEach((gs, m) => { const mm = new THREE.Mesh(mergeGeometries(gs), m); mm.receiveShadow = true; mm.renderOrder = 1; root.add(mm); });
  // painted floor text near aisles
  const floorText = (txt, x, z, rot, size = 1.4, col = '#f2f2ee') => {
    const c = document.createElement('canvas'); c.width = 512; c.height = 160; const g = c.getContext('2d');
    g.fillStyle = col; g.font = '800 120px "DM Sans", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 256, 86);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size * 3.2, size), new THREE.MeshStandardMaterial({ map: t, transparent: true, opacity: 0.85, roughness: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
    m.rotation.set(-Math.PI / 2, 0, rot); m.position.set(x, 0.006, z); m.receiveShadow = true; root.add(m);
  };
  RACK.aislesZ.forEach((z, i) => floorText('A' + (i + 1), RACK.x1 + 2.2, z, Math.PI / 2, 0.9));
  floorText('PACK', PACK.x - 4.2, PACK.z[0] - 3.4, 0, 0.9);
  floorText('DOCK', 22, 17.5, 0, 1.1);
  floorText('CHARGE', 4.4, CHARGE.z + 2.4, 0, 0.8);

  // ---------------------------------------------------------------- building shell
  const wallH = HALL.h;
  const wall = (len, h, x, z, ry, holes = []) => {
    // wall made of panels with door openings: holes [[center, width, height]] along local x
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry;
    let cur = -len / 2; const segs = [];
    holes.sort((a, b) => a[0] - b[0]).forEach(([c, w, hh]) => { segs.push([cur, c - w / 2, 0, h]); segs.push([c - w / 2, c + w / 2, hh, h]); cur = c + w / 2; });
    segs.push([cur, len / 2, 0, h]);
    for (const [a, b, y0, y1] of segs) {
      if (b - a < 0.01) continue;
      const w = b - a, hh = y1 - y0;
      const geo = new THREE.BoxGeometry(w, hh, 0.22);
      const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 1.0, uv.getY(i) * hh / 3);
      const p = new THREE.Mesh(geo, mats.wall); p.position.set((a + b) / 2, y0 + hh / 2, 0); g.add(p);
      if (y0 === 0) { const pl = new THREE.Mesh(new THREE.BoxGeometry(w, 1.1, 0.3), mats.plinth); pl.position.set((a + b) / 2, 0.55, 0.04); g.add(pl); }
    }
    return add(g);
  };
  wall(FD + 0.4, wallH, HALL.x0, 0, Math.PI / 2);
  wall(FW + 0.4, wallH, 0, HALL.z0, 0);
  wall(FW + 0.4, wallH, 0, HALL.z1, 0, [[-24, 1.2, 2.2]]);
  wall(FD + 0.4, wallH, HALL.x1, 0, -Math.PI / 2, DOCK.z.map(z => [z, 3.0, 3.3]));
  E.walls = root.children.slice(-4);
  // columns with hazard guards
  const colG = boxGeo([[0.36, wallH, 0.04, 0, wallH / 2, -0.17], [0.36, wallH, 0.04, 0, wallH / 2, 0.17], [0.04, wallH, 0.3, 0, wallH / 2, 0]]);
  const cols = [];
  for (let x = -24; x <= 24; x += 12) for (let z = -16.5; z <= 16.5; z += 11) { if (x < -6 && x > -33) continue; cols.push([x, z]); }
  for (let x = -30; x <= 30; x += 12) { cols.push([x, HALL.z0 + 0.35]); cols.push([x, HALL.z1 - 0.35]); }
  const colMesh = new THREE.InstancedMesh(colG, mats.beam, cols.length), guardMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.6, 1.0, 0.6), mats.hazard, cols.length);
  const o = new THREE.Object3D();
  cols.forEach(([x, z], i) => { o.position.set(x, 0, z); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1); o.updateMatrix(); colMesh.setMatrixAt(i, o.matrix); o.position.y = 0.5; o.updateMatrix(); guardMesh.setMatrixAt(i, o.matrix); });
  colMesh.material = new THREE.MeshStandardMaterial({ color: S(0x3b5f8c), roughness: 0.45, metalness: 0.3 });
  add(colMesh); add(guardMesh);
  // roof with skylight strips (gaps let the sun through as real shafts)
  const roofY = wallH + 0.3, skyZ = [-15, -5, 5, 15], skyW = 2.4;
  const roofParts = []; let zc = HALL.z0 - 0.3;
  for (const z of skyZ) { roofParts.push([zc, z - skyW / 2]); zc = z + skyW / 2; }
  roofParts.push([zc, HALL.z1 + 0.3]);
  for (const [a, b] of roofParts) {
    const geo = new THREE.BoxGeometry(FW + 0.6, 0.18, b - a); const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * FW / 1.0, uv.getY(i));
    const r = new THREE.Mesh(geo, mats.roof); r.position.set(0, roofY, (a + b) / 2); r.castShadow = true; r.receiveShadow = true; r.userData.roof = true; r.layers.set(LAYER_ROOF); root.add(r);
  }
  // skylight glazing (diffuse panels, no shadow casting)
  for (const z of skyZ) { const g = new THREE.Mesh(new THREE.PlaneGeometry(FW, skyW), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: S(0xe8f0fa), emissiveIntensity: 2.2, side: THREE.DoubleSide, transparent: true, opacity: 0.35 })); g.rotation.x = Math.PI / 2; g.position.set(0, roofY + 0.05, z); g.layers.set(LAYER_ROOF); root.add(g); }
  // trusses and services
  const trussList = [];
  for (let x = HALL.x0 + 2; x <= HALL.x1 - 2; x += 6) { trussList.push([0.14, 0.2, FD, x, wallH - 0.1, 0], [0.12, 0.14, FD, x, wallH - 1.0, 0]); for (let z = HALL.z0 + 1; z < HALL.z1; z += 2) trussList.push([0.05, 1.1, 0.05, x, wallH - 0.55, z, 0.6 * (z % 4 < 2 ? 1 : -1)]); }
  for (let z = HALL.z0 + 3; z < HALL.z1; z += 6) trussList.push([FW, 0.12, 0.1, 0, wallH - 0.05, z]);
  const truss = new THREE.Mesh(boxGeo(trussList), mats.truss); truss.castShadow = true; truss.layers.set(LAYER_ROOF); root.add(truss);
  const pipes = []; for (const z of [-20.6, 20.6]) pipes.push(new THREE.CylinderGeometry(0.09, 0.09, FW, 10).rotateZ(Math.PI / 2).translate(0, wallH - 1.6, z));
  for (let x = -30; x <= 30; x += 6) pipes.push(new THREE.CylinderGeometry(0.035, 0.035, FD, 8).rotateX(Math.PI / 2).translate(x + 0.3, wallH - 0.6, 0));
  { const pm = new THREE.Mesh(mergeGeometries(pipes), new THREE.MeshStandardMaterial({ color: S(0xc0262b), roughness: 0.35, metalness: 0.4 })); pm.layers.set(LAYER_ROOF); root.add(pm); }
  // high-bay LED lamps (emissive rings; light itself comes from the lighting rig and environment)
  const lampPos = []; for (let x = HALL.x0 + 5; x < HALL.x1 - 3; x += 6) for (let z = HALL.z0 + 4; z < HALL.z1 - 2; z += 6) lampPos.push([x, z]);
  const hood = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.26, 0.38, 0.12, 28, 1, true), new THREE.MeshStandardMaterial({ color: S(0x2a2d31), roughness: 0.4, metalness: 0.8, side: THREE.DoubleSide }), lampPos.length);
  const disc = new THREE.InstancedMesh(new THREE.CircleGeometry(0.34, 28).rotateX(Math.PI / 2), mats.lamp, lampPos.length);
  const rod = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.012, 0.012, 1.3, 6), mats.darkSteel, lampPos.length);
  lampPos.forEach(([x, z], i) => { o.position.set(x, wallH - 1.6, z); o.updateMatrix(); hood.setMatrixAt(i, o.matrix); o.position.y = wallH - 1.66; o.updateMatrix(); disc.setMatrixAt(i, o.matrix); o.position.y = wallH - 0.95; o.updateMatrix(); rod.setMatrixAt(i, o.matrix); });
  [hood, disc, rod].forEach(m => m.layers.set(LAYER_ROOF)); root.add(hood, disc, rod);
  E.lampPos = lampPos;

  // ---------------------------------------------------------------- racking with stock
  const rnd = (() => { let s = 12345; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const nb = Math.floor((RACK.x1 - RACK.x0) / RACK.bay);
  const rows = RACK.rowsZ.length;
  const upG = new THREE.BoxGeometry(0.1, RACK.top, 0.08);
  const ups = new THREE.InstancedMesh(upG, mats.upright, rows * (nb + 1) * 4);
  const braceG = boxGeo([[0.03, 0.03, RACK.depth / 2 - 0.1, 0, 0, 0]]);
  const braces = new THREE.InstancedMesh(new THREE.BoxGeometry(0.03, 0.03, 1.0), mats.upright, rows * (nb + 1) * 2 * 8);
  const beamG = boxGeo([[RACK.bay - 0.1, 0.12, 0.05, 0, 0, 0], [RACK.bay - 0.1, 0.02, 0.05, 0, 0.05, 0.03]]);
  const beams = new THREE.InstancedMesh(beamG, mats.beam, rows * nb * 3 * 4);
  const decks = new THREE.InstancedMesh(new THREE.BoxGeometry(RACK.bay - 0.12, 0.02, RACK.depth / 2 - 0.08), mats.galv, rows * nb * 3 * 2);
  const palletG = boxGeo((() => { const L = []; for (let i = 0; i < 7; i++) L.push([1.2, 0.022, 0.11, 0, 0.133, -0.45 + i * 0.15]); for (const z of [-0.42, 0, 0.42]) { L.push([1.2, 0.022, 0.12, 0, 0.111, z]); for (const x of [-0.54, 0, 0.54]) L.push([0.12, 0.078, 0.12, x, 0.061, z]); L.push([1.2, 0.022, 0.11, 0, 0.011, z]); } return L; })());
  const maxPal = rows * nb * 4 * 2 * 2;
  const pallets = new THREE.InstancedMesh(palletG, mats.wood, maxPal);
  const cartonG = new THREE.BoxGeometry(1, 1, 1);
  const cartons = new THREE.InstancedMesh(cartonG, mats.carton, maxPal * 12);
  const films = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mats.film, maxPal);
  const col = new THREE.Color();
  let iu = 0, ib = 0, ibm = 0, idk = 0, ip = 0, ic = 0, ifl = 0;
  const M = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => { o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(sx, sy, sz); o.updateMatrix(); return o.matrix; };
  const pickFaces = []; // floor-level carton stacks the pickers take from: {x, z, side, idx:[instance ids]}
  for (const zc of RACK.rowsZ) {
    for (let i = 0; i <= nb; i++) {
      const x = RACK.x0 + i * RACK.bay;
      for (const dz of [-RACK.depth / 2 + 0.05, -0.12, 0.12, RACK.depth / 2 - 0.05]) ups.setMatrixAt(iu++, M(x, RACK.top / 2, zc + dz));
      for (const half of [-1, 1]) for (let k = 0; k < 8; k++) {
        const y = 0.4 + k * 0.75, zz = zc + half * RACK.depth / 4;
        braces.setMatrixAt(ib++, M(x, y + 0.37, zz, (k % 2 ? 1 : -1) * 0.95, 0, 0, 1, 1, 1.05));
      }
    }
    for (let b = 0; b < nb; b++) {
      const xc = RACK.x0 + (b + 0.5) * RACK.bay;
      for (const ly of RACK.levels.slice(1)) {
        for (const dz of [-RACK.depth / 2 + 0.05, -0.12, 0.12, RACK.depth / 2 - 0.05]) beams.setMatrixAt(ibm++, M(xc, ly - 0.06, zc + dz, 0, dz < 0 ? Math.PI : 0, 0));
        for (const half of [-1, 1]) decks.setMatrixAt(idk++, M(xc, ly + 0.01, zc + half * RACK.depth / 4));
      }
      for (const half of [-1, 1]) for (const ly of RACK.levels) for (const px of [-0.62, 0.62]) {
        if (ly > 0 && rnd() < 0.1) continue;
        const X = xc + px, Z = zc + half * (RACK.depth / 4 + 0.02), Y = ly + (ly > 0 ? 0.02 : 0);
        pallets.setMatrixAt(ip++, M(X, Y, Z, 0, Math.PI / 2 + (rnd() - 0.5) * 0.03));
        const layers = ly === 0 ? 2 + Math.floor(rnd() * 2) : 2 + Math.floor(rnd() * 3);
        const cw = 0.36 + rnd() * 0.12, ch = 0.26 + rnd() * 0.12, cd = 0.36 + rnd() * 0.12;
        const ids = [];
        const nx = Math.max(2, Math.floor(1.0 / cw)), nz = Math.max(2, Math.floor(1.15 / cd));
        for (let l = 0; l < layers; l++) for (let a = 0; a < nx; a++) for (let c = 0; c < nz; c++) {
          if (ic >= cartons.count) continue;
          if (l === layers - 1 && rnd() < 0.25) continue;
          const jx = (rnd() - 0.5) * 0.015, jz = (rnd() - 0.5) * 0.015, rot = (rnd() - 0.5) * 0.05 + (rnd() < 0.5 ? 0 : Math.PI);
          cartons.setMatrixAt(ic, M(X + (a - (nx - 1) / 2) * (cw + 0.004) + jx, Y + 0.145 + ch / 2 + l * (ch + 0.002), Z + (c - (nz - 1) / 2) * (cd + 0.004) + jz, 0, rot + (half > 0 ? 0 : Math.PI), 0, cw, ch, cd));
          const v = 0.9 + rnd() * 0.18; cartons.setColorAt(ic, col.setRGB(v, v * (0.97 + rnd() * 0.05), v * (0.93 + rnd() * 0.08)));
          ids.push(ic++);
        }
        if (ly > 0 && rnd() < 0.55) films.setMatrixAt(ifl++, M(X, Y + 0.145 + layers * ch / 2, Z, 0, 0, 0, nx * (cw + 0.004) + 0.03, layers * (ch + 0.002) + 0.02, nz * (cd + 0.004) + 0.03));
        if (ly === 0) pickFaces.push({ x: X, z: zc + half * (RACK.depth / 2 + 0.2), rackZ: Z, aisleSide: half, ids, cartonSize: [cw, ch, cd] });
      }
    }
  }
  ups.count = iu; braces.count = ib; beams.count = ibm; decks.count = idk; pallets.count = ip; cartons.count = ic; films.count = ifl;
  [ups, beams, decks, pallets, cartons].forEach(m => add(m, true, true));
  root.add(braces); root.add(films); films.layers.set(LAYER_NO_REFLECT);
  // end-of-aisle guards and location signs
  const guardList = []; for (const zc of RACK.rowsZ) for (const x of [RACK.x1 + 0.1]) guardList.push([0.15, 0.4, RACK.depth, x + 0.08, 0.2, zc]);
  add(new THREE.Mesh(boxGeo(guardList), mats.hazard));
  const signTex = (t) => { const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#123a7a'; g.fillRect(0, 0, 256, 128); g.fillStyle = '#fff'; g.font = '800 82px "DM Sans", Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 128, 70); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; return tx; };
  RACK.aislesZ.forEach((z, i) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.6, 1.2), [mats.darkSteel, new THREE.MeshStandardMaterial({ map: signTex('A' + (i + 1)), roughness: 0.5 }), mats.darkSteel, mats.darkSteel, mats.darkSteel, mats.darkSteel]); m.position.set(RACK.x1 + 0.3, 7.2, z); m.rotation.y = 0; root.add(m); const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 2.8), mats.darkSteel); ch.position.set(RACK.x1 + 0.3, 8.9, z); root.add(ch); });

  // ---------------------------------------------------------------- pack stations
  const stations = [];
  const monitorTex = (() => { const c = document.createElement('canvas'); c.width = 256; c.height = 160; const g = c.getContext('2d'); g.fillStyle = '#0b0d10'; g.fillRect(0, 0, 256, 160); g.fillStyle = '#e31b12'; g.fillRect(0, 0, 256, 18); g.fillStyle = '#fff'; g.font = '600 12px Arial'; g.fillText('PACK · ORDER 40117', 8, 13); g.fillStyle = '#9aa3ad'; for (let i = 0; i < 6; i++) { g.fillRect(10, 30 + i * 20, 150 + (i * 37) % 80, 8); } g.fillStyle = '#46c28a'; g.fillRect(180, 120, 66, 28); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  for (const z of PACK.z) {
    const g = new THREE.Group(); g.position.set(PACK.x, 0, z);
    const legs = []; for (const dx of [-0.35, 0.35]) for (const dz of [-1.3, 1.3]) legs.push([0.05, 0.86, 0.05, dx, 0.43, dz]);
    legs.push([0.7, 0.04, 2.6, 0, 0.3, 0]);
    g.add(new THREE.Mesh(boxGeo(legs), mats.galv));
    const top = new THREE.Mesh(new RoundedBoxGeometry(0.85, 0.05, 2.8, 2, 0.01), mats.bench); top.position.y = 0.9; g.add(top);
    const shelf = new THREE.Mesh(boxGeo([[0.04, 0.9, 0.04, 0.38, 1.35, -1.3], [0.04, 0.9, 0.04, 0.38, 1.35, 1.3], [0.3, 0.03, 2.7, 0.3, 1.55, 0], [0.3, 0.03, 2.7, 0.3, 1.8, 0]]), mats.galv); g.add(shelf);
    const mon = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.48), [mats.darkSteel, new THREE.MeshStandardMaterial({ map: monitorTex, emissive: S(0xffffff), emissiveMap: monitorTex, emissiveIntensity: 0.9, roughness: 0.2 }), mats.darkSteel, mats.darkSteel, mats.darkSteel, mats.darkSteel]);
    mon.position.set(0.25, 1.22, 0.7); mon.rotation.y = Math.PI; g.add(mon);
    const armM = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3), mats.darkSteel); armM.position.set(0.3, 1.03, 0.7); g.add(armM);
    // tape dispenser, flat cartons, void fill
    const flatC = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.7), mats.carton); flatC.position.set(0.3, 1.6, -0.6); g.add(flatC);
    const fill = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.45, 0.5, 3, 0.1), new THREE.MeshStandardMaterial({ color: S(0xeaeaea), roughness: 0.5, transparent: true, opacity: 0.9 })); fill.position.set(0.35, 0.25, 1.65); g.add(fill);
    const scanner = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.16), mats.darkSteel); scanner.position.set(-0.15, 0.95, 0.9); g.add(scanner);
    for (let i = 0; i < 3; i++) { const t = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.22, 0.4), mats.carton); t.position.set(0.32, 1.69 + 0.0, -0.1 + i * 0.45); t.scale.setScalar(0.8); g.add(t); }
    add(g);
    stations.push({ x: PACK.x, z, dropX: PACK.x - 1.35, dropZ: z, packerX: PACK.x + 0.75, packerZ: z, group: g, monitor: mon });
  }
  // roller conveyor behind the benches carrying packed parcels to the docks
  const convX = PACK.x + 2.2;
  const conv = new THREE.Group();
  const frame = boxGeo([[0.06, 0.12, 30, -0.36, 0.72, 0], [0.06, 0.12, 30, 0.36, 0.72, 0], ...Array.from({ length: 11 }, (_, i) => [0.05, 0.7, 0.05, 0.36 * (i % 2 ? 1 : -1), 0.35, -14 + i * 2.8])]);
  conv.add(new THREE.Mesh(frame, mats.galv));
  const rollers = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.03, 0.66, 12).rotateZ(Math.PI / 2), mats.steel, 200);
  for (let i = 0; i < 200; i++) { o.position.set(0, 0.76, -14.9 + i * 0.15); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1); o.updateMatrix(); rollers.setMatrixAt(i, o.matrix); }
  conv.add(rollers);
  const parcels = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mats.carton, 26);
  conv.add(parcels); conv.position.set(convX, 0, 2); add(conv);
  const parcelState = Array.from({ length: 26 }, (_, i) => ({ z: -15 + i * 1.16 + Math.random() * 0.3, s: [0.3 + Math.random() * 0.2, 0.18 + Math.random() * 0.14, 0.3 + Math.random() * 0.2], r: (Math.random() - 0.5) * 0.3 }));
  E.updateConveyor = (dt) => {
    for (let i = 0; i < parcelState.length; i++) {
      const p = parcelState[i]; p.z += dt * 0.45; if (p.z > 15) p.z -= 30;
      o.position.set(0, 0.79 + p.s[1] / 2, p.z); o.rotation.set(0, p.r, 0); o.scale.set(p.s[0], p.s[1], p.s[2]); o.updateMatrix(); parcels.setMatrixAt(i, o.matrix);
    }
    parcels.instanceMatrix.needsUpdate = true;
  };

  // ---------------------------------------------------------------- docks: levelers, doors, trailers, staging pallets
  const docks = [];
  const doorPanel = new THREE.MeshStandardMaterial({ color: S(0xd9dde1), roughness: 0.4, metalness: 0.4, normalMap: T(tx + 'clad_n.jpg', false, 1, aniso) });
  DOCK.z.forEach((z, i) => {
    const open = DOCK.open[i];
    const g = new THREE.Group(); g.position.set(HALL.x1, 0, z);
    const lev = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 2.4), mats.galv); lev.position.set(-1.3, 0.02, 0); g.add(lev);
    const bump = new THREE.Mesh(boxGeo([[0.2, 0.35, 0.3, 0.1, 0.6, -1.0], [0.2, 0.35, 0.3, 0.1, 0.6, 1.0]]), mats.rubber); g.add(bump);
    const frameM = new THREE.Mesh(boxGeo([[0.12, 3.4, 0.14, -0.05, 1.7, -1.55], [0.12, 3.4, 0.14, -0.05, 1.7, 1.55], [0.12, 0.14, 3.2, -0.05, 3.35, 0]]), mats.hazard); g.add(frameM);
    // sectional door: closed or rolled up
    const slats = []; for (let k = 0; k < 6; k++) slats.push([0.06, 0.53, 3.0, 0, 0.27 + k * 0.54, 0]);
    const door = new THREE.Mesh(boxGeo(slats), doorPanel); door.position.set(-0.1, open ? 2.95 : 0, 0); if (open) { door.scale.y = 0.12; } g.add(door);
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.2), new THREE.MeshStandardMaterial({ color: 0, emissive: S(open ? 0x22ff66 : 0xff2a1a), emissiveIntensity: 6 })); light.position.set(-0.12, 3.7, 1.35); g.add(light);
    if (open) {
      // trailer docked outside, lit by daylight
      const tr = new THREE.Group(); tr.position.set(7.2, 0, 0);
      const box = new THREE.Mesh(new THREE.BoxGeometry(13.6, 2.9, 2.55), new THREE.MeshStandardMaterial({ color: S(i % 2 ? 0xf1f2f3 : 0xe0e3e7), roughness: 0.45, metalness: 0.2, normalMap: T(tx + 'clad_n.jpg', false, 1, aniso) }));
      box.position.set(0, 2.65, 0); tr.add(box);
      const inside = new THREE.Mesh(new THREE.BoxGeometry(13.4, 2.7, 2.35), new THREE.MeshStandardMaterial({ color: S(0x8b8f94), roughness: 0.8, side: THREE.BackSide })); inside.position.set(0.05, 2.65, 0); tr.add(inside);
      const chassis = new THREE.Mesh(boxGeo([[13, 0.25, 0.25, 0, 1.05, -0.8], [13, 0.25, 0.25, 0, 1.05, 0.8]]), mats.darkSteel); tr.add(chassis);
      for (const x of [3.8, 5.1, 6.4]) for (const s of [-1, 1]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.4, 24).rotateX(Math.PI / 2), mats.rubber); w.position.set(x, 0.5, s * 1.0); tr.add(w); }
      // pallets inside the trailer
      for (let k = 0; k < 5; k++) { const p = new THREE.Mesh(palletG, mats.wood); p.position.set(-5.6 + k * 1.3, 1.22, 0.55); tr.add(p); const c = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, 1.0), mats.carton); c.position.set(-5.6 + k * 1.3, 1.85, 0.55); tr.add(c); }
      tr.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      g.add(tr);
      // seal around the opening
      g.add(new THREE.Mesh(boxGeo([[0.4, 3.4, 0.25, 0.3, 1.7, -1.6], [0.4, 3.4, 0.25, 0.3, 1.7, 1.6], [0.4, 0.4, 3.4, 0.3, 3.5, 0]]), mats.rubber));
    }
    add(g);
    docks.push({ z, open, x: HALL.x1 - 1.4 });
  });
  // staging pallets in lanes (inbound)
  const staging = [];
  DOCK.z.forEach((z, i) => {
    for (let k = 0; k < 4; k++) {
      if ((i + k) % 3 === 2 || i === 1) continue; // lane 2 kept clear for the forklift
      const x = 26 + k * 1.6;
      const p = new THREE.Mesh(palletG, mats.wood); p.position.set(x, 0, z); p.rotation.y = Math.PI / 2; add(p);
      const hgt = 0.8 + ((i * 7 + k * 3) % 5) * 0.15;
      const c = new THREE.Mesh(new THREE.BoxGeometry(1.0, hgt, 1.15), mats.carton); c.position.set(x, 0.15 + hgt / 2, z); add(c);
      if ((i + k) % 2 === 0) { const f = new THREE.Mesh(new THREE.BoxGeometry(1.04, hgt + 0.02, 1.19), mats.film); f.position.copy(c.position); f.layers.set(LAYER_NO_REFLECT); root.add(f); }
      staging.push({ x, z, h: hgt });
    }
  });

  // ---------------------------------------------------------------- charging dock
  const chargers = [];
  for (const x of CHARGE.x) {
    const g = new THREE.Group(); g.position.set(x, 0, CHARGE.z - 0.55);
    const body = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.55, 0.22, 3, 0.04), new THREE.MeshStandardMaterial({ color: S(0x17181b), roughness: 0.35, metalness: 0.2 })); body.position.y = 0.3; g.add(body);
    const contacts = new THREE.Mesh(boxGeo([[0.08, 0.04, 0.06, -0.12, 0.16, 0.13], [0.08, 0.04, 0.06, 0.12, 0.16, 0.13]]), new THREE.MeshStandardMaterial({ color: S(0xd9b25a), metalness: 1, roughness: 0.25 })); g.add(contacts);
    const ledM = new THREE.MeshStandardMaterial({ color: 0, emissive: S(0x2bd46b), emissiveIntensity: 4 });
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.02, 0.01), ledM); led.position.set(0, 0.48, 0.115); g.add(led);
    const badge = new THREE.Mesh(new THREE.CircleGeometry(0.05, 24), new THREE.MeshStandardMaterial({ color: S(0xd3202b), roughness: 0.4 })); badge.position.set(0, 0.36, 0.112); g.add(badge);
    add(g); chargers.push({ x, z: CHARGE.z + 0.4, led: ledM, busy: null });
  }

  // ---------------------------------------------------------------- office corner (glazed) and safety furniture
  const off = new THREE.Group(); off.position.set(-29, 0, 18);
  off.add(new THREE.Mesh(boxGeo([[8, 0.1, 6, 0, 3.1, 0], [0.1, 3.1, 6, 4, 1.55, 0], [8, 3.1, 0.1, 0, 1.55, -3]]), mats.glass));
  off.add(new THREE.Mesh(boxGeo([[0.08, 3.1, 0.08, 4, 1.55, -3], [0.08, 3.1, 0.08, 4, 1.55, 3], [0.08, 3.1, 0.08, -4, 1.55, -3], [8, 0.1, 0.08, 0, 3.1, -3], [0.08, 0.1, 6, 4, 3.1, 0]]), mats.darkSteel));
  for (const [x, z] of [[-1.5, -1], [1.5, -1]]) { const d = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.75, 0.8), mats.bench); d.position.set(x, 0.375, z); off.add(d); const s = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.32, 0.55), new THREE.MeshStandardMaterial({ color: 0x111111, emissive: S(0x9ab8ff), emissiveIntensity: 0.6 })); s.position.set(x, 0.95, z - 0.2); s.rotation.y = Math.PI / 2; off.add(s); }
  add(off);
  // fire extinguishers, yellow bollards along walkway
  const boll = []; for (let z = -16; z <= 16; z += 4) boll.push([0.14, 1.0, 0.14, 2.1, 0.5, z]);
  add(new THREE.Mesh(boxGeo(boll), new THREE.MeshStandardMaterial({ color: S(0xf1c21b), roughness: 0.45 })));
  for (const [x, z] of [[-33.7, -10], [-33.7, 10], [20, -21.7]]) { const fx = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.55, 16), new THREE.MeshStandardMaterial({ color: S(0xc81d1d), roughness: 0.3, metalness: 0.2 })); fx.position.set(x, 1.0, z); add(fx); }

  // ---------------------------------------------------------------- lighting
  const sun = new THREE.DirectionalLight(S(0xfff1dc), 5.2);
  sun.position.set(26, 44, 18); sun.target.position.set(0, 0, 0);
  sun.castShadow = true; sun.shadow.mapSize.set(tier.shadow, tier.shadow);
  Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 36, bottom: -36, near: 10, far: 120 });
  sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.025; sun.shadow.radius = 2.5;
  sun.shadow.camera.layers.enable(LAYER_ROOF);
  scene.add(sun, sun.target);
  const top = new THREE.DirectionalLight(S(0xfff6ea), 1.25);
  top.position.set(-3, 30, 4); top.target.position.set(0, 0, 0);
  top.castShadow = tier.shadow >= 2048; top.shadow.mapSize.set(Math.min(tier.shadow, 2048) * (tier.shadow >= 4096 ? 2 : 1), Math.min(tier.shadow, 2048) * (tier.shadow >= 4096 ? 2 : 1));
  Object.assign(top.shadow.camera, { left: -36, right: 36, top: 24, bottom: -24, near: 15, far: 40 });
  top.shadow.bias = -0.0003; top.shadow.normalBias = 0.03; top.shadow.radius = 6; top.shadow.blurSamples = 16;
  scene.add(top, top.target);
  const hemi = new THREE.HemisphereLight(S(0xe9eef5), S(0x5d5a55), 0.35); scene.add(hemi);
  E.lights = { sun, top, hemi };

  // ---------------------------------------------------------------- light shafts through skylights and dust
  if (tier.shafts) {
    const shaftMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uInt: { value: 0.075 } },
      vertexShader: 'varying vec3 vW; varying vec2 vUv; void main(){ vUv=uv; vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
      fragmentShader: `varying vec3 vW; varying vec2 vUv; uniform float uTime,uInt;
        float n(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5); }
        float sn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(n(i),n(i+vec2(1,0)),f.x),mix(n(i+vec2(0,1)),n(i+vec2(1,1)),f.x),f.y); }
        void main(){ float fall = smoothstep(0.0,0.35,vUv.y)*smoothstep(1.0,0.6,vUv.y);
          float edge = smoothstep(0.0,0.18,vUv.x)*smoothstep(1.0,0.82,vUv.x);
          float d = 0.6+0.4*sn(vec2(vW.x*0.5+uTime*0.05, vW.y*0.8));
          gl_FragColor = vec4(vec3(1.0,0.95,0.86)*uInt*fall*edge*d, 1.0); }`
    });
    const dir = sun.position.clone().normalize();
    const shafts = new THREE.Group();
    const len = (wallH + 0.2) / dir.y;
    for (const z of skyZ) {
      for (let x = HALL.x0 + 3; x < HALL.x1 - 3; x += 7.5) {
        const pl = new THREE.Mesh(new THREE.PlaneGeometry(skyW * 1.15, len), shaftMat);
        const top = new THREE.Vector3(x, roofY, z), mid = top.clone().addScaledVector(dir, -len / 2);
        pl.position.copy(mid);
        pl.lookAt(mid.clone().add(new THREE.Vector3(0, 0, 1)));
        pl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        const q2 = new THREE.Quaternion().setFromAxisAngle(dir, Math.atan2(dir.x, dir.z));
        pl.quaternion.premultiply(q2);
        pl.layers.set(LAYER_NO_REFLECT); pl.renderOrder = 5; shafts.add(pl);
        const pl2 = pl.clone(); pl2.rotateOnWorldAxis(dir, Math.PI / 2); shafts.add(pl2);
      }
    }
    root.add(shafts); E.shaftMat = shaftMat;
    // dust motes
    const N = 2200, pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) { pos[i * 3] = HALL.x0 + Math.random() * FW; pos[i * 3 + 1] = Math.random() * 8; pos[i * 3 + 2] = HALL.z0 + Math.random() * FD; seed[i] = Math.random(); }
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); dg.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    const dm = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: { value: 0 }, uPx: { value: E.renderer.getPixelRatio() } },
      vertexShader: 'attribute float seed; uniform float uTime,uPx; varying float vA; void main(){ vec3 p=position; p.x+=sin(uTime*0.1+seed*40.0)*0.6; p.y+=mod(uTime*0.03*(0.3+seed),8.0); p.y=mod(p.y,8.0); p.z+=cos(uTime*0.13+seed*30.0)*0.6; vec4 mv=modelViewMatrix*vec4(p,1.0); gl_PointSize=uPx*(1.0+seed*1.6)*(14.0/ -mv.z); vA=0.25+0.5*seed; gl_Position=projectionMatrix*mv; }',
      fragmentShader: 'varying float vA; void main(){ vec2 d=gl_PointCoord-0.5; float a=smoothstep(0.5,0.0,length(d)); gl_FragColor=vec4(vec3(1.0,0.96,0.9)*a*vA*0.35,1.0); }' });
    const dust = new THREE.Points(dg, dm); dust.layers.set(LAYER_NO_REFLECT); dust.frustumCulled = false; root.add(dust); E.dustMat = dm;
  }

  // ---------------------------------------------------------------- physics: static colliders
  const fixed = (hx, hy, hz, x, y, z, ry = 0) => {
    const bd = RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z);
    if (ry) bd.setRotation({ x: 0, y: Math.sin(ry / 2), z: 0, w: Math.cos(ry / 2) });
    const b = physics.createRigidBody(bd); physics.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.8), b); return b;
  };
  physics.createCollider(RAPIER.ColliderDesc.cuboid(80, 0.1, 80).setTranslation(0, -0.1, 0).setFriction(0.9));
  for (const zc of RACK.rowsZ) fixed((RACK.x1 - RACK.x0) / 2 + 0.1, 1.0, RACK.depth / 2, (RACK.x0 + RACK.x1) / 2, 1.0, zc);
  fixed(0.2, 4, FD / 2, HALL.x0, 4, 0); fixed(FW / 2, 4, 0.2, 0, 4, HALL.z0); fixed(FW / 2, 4, 0.2, 0, 4, HALL.z1);
  DOCK.z.forEach((z, i) => { if (!DOCK.open[i]) fixed(0.15, 1.6, 1.5, HALL.x1 - 0.1, 1.6, z); });
  for (let k = 0; k <= DOCK.z.length; k++) { const a = k === 0 ? HALL.z0 : DOCK.z[k - 1] + 1.5, b = k === DOCK.z.length ? HALL.z1 : DOCK.z[k] - 1.5; fixed(0.2, 4, (b - a) / 2, HALL.x1, 4, (a + b) / 2); }
  for (const s of stations) fixed(0.43, 0.46, 1.4, s.x, 0.46, s.z);
  fixed(0.4, 0.45, 15, convX, 0.45, 2);
  for (const s of staging) fixed(0.55, (0.15 + s.h) / 2, 0.6, s.x, (0.15 + s.h) / 2, s.z);
  for (const c of chargers) fixed(0.25, 0.3, 0.11, c.x, 0.3, CHARGE.z - 0.55);
  cols.forEach(([x, z]) => fixed(0.3, 1, 0.3, x, 1, z));
  fixed(4, 1.6, 0.05, -29, 1.6, 15); fixed(0.05, 1.6, 3, -25, 1.6, 18);
  for (let z = -16; z <= 16; z += 4) fixed(0.07, 0.5, 0.07, 2.1, 0.5, z);

  // ---------------------------------------------------------------- navigation grid (0.2 m) for path planning
  const RES = 0.2, GX = Math.ceil(FW / RES), GZ = Math.ceil(FD / RES);
  const grid = new Uint8Array(GX * GZ); // 0 free, 1 blocked
  const block = (x0, z0, x1, z1) => { const a = Math.max(0, Math.floor((x0 - HALL.x0) / RES)), b = Math.min(GX - 1, Math.ceil((x1 - HALL.x0) / RES)), c = Math.max(0, Math.floor((z0 - HALL.z0) / RES)), d = Math.min(GZ - 1, Math.ceil((z1 - HALL.z0) / RES)); for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) grid[j * GX + i] = 1; };
  block(HALL.x0, HALL.z0, HALL.x1, HALL.z0 + 0.3); block(HALL.x0, HALL.z1 - 0.3, HALL.x1, HALL.z1); block(HALL.x0, HALL.z0, HALL.x0 + 0.3, HALL.z1); block(HALL.x1 - 0.3, HALL.z0, HALL.x1, HALL.z1);
  for (const zc of RACK.rowsZ) block(RACK.x0 - 0.1, zc - RACK.depth / 2 - 0.05, RACK.x1 + 0.25, zc + RACK.depth / 2 + 0.05);
  for (const s of stations) block(s.x - 0.45, s.z - 1.45, s.x + 0.5, s.z + 1.45);
  block(convX - 0.45, -13.2, convX + 0.45, 17.2);
  for (const s of staging) block(s.x - 0.6, s.z - 0.65, s.x + 0.6, s.z + 0.65);
  for (const c of chargers) block(c.x - 0.28, CHARGE.z - 0.7, c.x + 0.28, CHARGE.z - 0.4);
  cols.forEach(([x, z]) => block(x - 0.32, z - 0.32, x + 0.32, z + 0.32));
  for (let z = -16; z <= 16; z += 4) block(2.0, z - 0.1, 2.2, z + 0.1);
  block(-33.5, 14.8, -24.8, 21.5);
  const nav = { RES, GX, GZ, grid, x0: HALL.x0, z0: HALL.z0 };

  return { root, mats, stations, docks, chargers, staging, pickFaces, cartons, nav, convX, skyZ, sun, palletG };
}
