// Electric three-wheel counterbalance forklift (as in the reference: orange counterweight, dark grey body,
// rounded overhead guard, twin steer wheels at the rear centre). No manufacturer branding. Front (forks) is +x.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { boxGeo } from './world.js';

export function makeForklift(mats, palletG, driver) {
  const g = new THREE.Group();
  const orange = new THREE.MeshPhysicalMaterial({ color: 0xf2561a, roughness: 0.32, metalness: 0.05, clearcoat: 0.7, clearcoatRoughness: 0.2 });
  const body = new THREE.MeshPhysicalMaterial({ color: 0x2e3135, roughness: 0.45, metalness: 0.2, clearcoat: 0.3 });
  const guardM = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.45, metalness: 0.5 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.4, metalness: 0.75 });
  const forkM = new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.4, metalness: 0.8 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  const rim = new THREE.MeshStandardMaterial({ color: 0x8d9298, roughness: 0.4, metalness: 0.8 });
  const seatM = new THREE.MeshStandardMaterial({ color: 0x161718, roughness: 0.75 });
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, p = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; m.receiveShadow = true; p.add(m); return m; };

  // orange counterweight wrapping the rear, with a step and a grille slot
  add(new RoundedBoxGeometry(0.85, 0.72, 1.06, 5, 0.22), orange, -0.82, 0.5, 0);
  add(new THREE.BoxGeometry(0.02, 0.06, 0.34), steel, -1.245, 0.62, 0);
  // orange chassis skirt and dark battery compartment / body
  add(new RoundedBoxGeometry(1.25, 0.34, 1.04, 4, 0.08), orange, 0.05, 0.3, 0);
  add(new RoundedBoxGeometry(1.15, 0.38, 0.98, 4, 0.1), body, -0.05, 0.62, 0);
  // dashboard / front cowl
  add(new RoundedBoxGeometry(0.28, 0.5, 0.86, 4, 0.08), body, 0.42, 0.95, 0, 0, 0, -0.12);
  add(new THREE.BoxGeometry(0.12, 0.08, 0.2), new THREE.MeshStandardMaterial({ color: 0x0a0a0a, emissive: 0x3a7bd5, emissiveIntensity: 0.5 }), 0.5, 1.21, 0.18, 0, 0, -0.5);
  // seat with backrest and armrest
  add(new RoundedBoxGeometry(0.42, 0.12, 0.46, 3, 0.05), seatM, -0.35, 0.88, 0);
  add(new RoundedBoxGeometry(0.12, 0.55, 0.48, 3, 0.06), seatM, -0.6, 1.15, 0, 0, 0, 0.14);
  add(new RoundedBoxGeometry(0.3, 0.06, 0.08, 2, 0.02), seatM, -0.35, 1.05, 0.3);
  // steering column and wheel
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.4), steel, 0.22, 1.15, 0, 0, 0, -0.5);
  add(new THREE.TorusGeometry(0.15, 0.018, 8, 28), seatM, 0.12, 1.33, 0, 0, Math.PI / 2, 0.9);
  // rounded overhead guard: four tubular posts curving into a roof frame with slats
  const tube = (pts, r = 0.032) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), 32, r, 10, false), guardM, 0, 0, 0);
  for (const s of [-1, 1]) {
    tube([[-0.88, 0.85, s * 0.46], [-0.86, 1.6, s * 0.46], [-0.74, 2.12, s * 0.45], [-0.45, 2.22, s * 0.45], [0.1, 2.22, s * 0.45], [0.38, 2.1, s * 0.45], [0.48, 1.6, s * 0.43], [0.5, 1.05, s * 0.43]]);
  }
  add(boxGeo([[0.05, 0.04, 0.92, -0.62, 2.18, 0], [0.05, 0.04, 0.92, 0.28, 2.16, 0], ...Array.from({ length: 6 }, (_, i) => [0.035, 0.025, 0.9, -0.48 + i * 0.13, 2.22, 0])]), guardM, 0, 0, 0);
  // amber beacon and rear work light on the guard
  const beacon = add(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 16), new THREE.MeshStandardMaterial({ color: 0, emissive: 0xff8a14, emissiveIntensity: 5 }), -0.82, 2.3, 0.3);
  add(new THREE.SphereGeometry(0.06, 16, 10), new THREE.MeshStandardMaterial({ color: 0xeeeeee, emissive: 0xfff6e0, emissiveIntensity: 1.2 }), -0.86, 2.05, -0.3);
  // mast: two outer channels, inner channels, cross ties, lift chains
  add(boxGeo([[0.08, 2.2, 0.1, 0.78, 1.18, -0.36], [0.08, 2.2, 0.1, 0.78, 1.18, 0.36], [0.07, 2.1, 0.08, 0.84, 1.2, -0.28], [0.07, 2.1, 0.08, 0.84, 1.2, 0.28], [0.08, 0.08, 0.8, 0.78, 2.26, 0], [0.08, 0.1, 0.8, 0.78, 0.18, 0], [0.06, 0.06, 0.62, 0.84, 1.4, 0]]), steel, 0, 0, 0);
  add(boxGeo([[0.02, 2.0, 0.025, 0.86, 1.2, -0.12], [0.02, 2.0, 0.025, 0.86, 1.2, 0.12]]), new THREE.MeshStandardMaterial({ color: 0x1b1b1b, metalness: 0.9, roughness: 0.5 }), 0, 0, 0);
  // carriage with load backrest and forks (moves up and down)
  const carriage = new THREE.Group(); g.add(carriage);
  add(boxGeo([[0.05, 0.42, 0.98, 0.9, 0.36, 0], [0.025, 0.55, 0.025, 0.92, 0.84, -0.42], [0.025, 0.55, 0.025, 0.92, 0.84, -0.14], [0.025, 0.55, 0.025, 0.92, 0.84, 0.14], [0.025, 0.55, 0.025, 0.92, 0.84, 0.42], [0.025, 0.03, 0.98, 0.92, 1.11, 0]]), steel, 0, 0, 0, 0, 0, 0, carriage);
  add(boxGeo([[1.1, 0.045, 0.11, 1.48, 0.075, -0.3], [1.1, 0.045, 0.11, 1.48, 0.075, 0.3], [0.045, 0.5, 0.11, 0.93, 0.3, -0.3], [0.045, 0.5, 0.11, 0.93, 0.3, 0.3]]), forkM, 0, 0, 0, 0, 0, 0, carriage);
  // front drive wheels (large) and twin rear steer wheels at the centre
  const wheels = [];
  for (const z of [-0.42, 0.42]) { const t = add(new THREE.CylinderGeometry(0.27, 0.27, 0.2, 30), tyre, 0.5, 0.27, z, Math.PI / 2); add(new THREE.CylinderGeometry(0.15, 0.15, 0.21, 18), rim, 0, 0, 0, 0, 0, 0, t); wheels.push([t, 0.27]); }
  for (const z of [-0.09, 0.09]) { const t = add(new THREE.CylinderGeometry(0.17, 0.17, 0.13, 26), tyre, -0.88, 0.17, z, Math.PI / 2); add(new THREE.CylinderGeometry(0.09, 0.09, 0.14, 16), rim, 0, 0, 0, 0, 0, 0, t); wheels.push([t, 0.17]); }
  // load: pallet with cartons
  const load = new THREE.Group(); carriage.add(load);
  add(palletG, mats.wood, 1.5, 0.1, 0, 0, Math.PI / 2, 0, load);
  add(boxGeo([[0.48, 0.36, 0.5, -0.25, 0.18, -0.27], [0.48, 0.36, 0.5, 0.25, 0.18, -0.27], [0.48, 0.36, 0.5, -0.25, 0.18, 0.27], [0.48, 0.36, 0.5, 0.25, 0.18, 0.27], [0.48, 0.36, 0.5, -0.25, 0.55, -0.27], [0.48, 0.36, 0.5, 0.25, 0.55, 0.27], [0.48, 0.36, 0.5, 0.25, 0.55, -0.27]]), mats.carton, 1.5, 0.245, 0, 0, 0, 0, load);
  // blue pedestrian warning spot projected ahead of travel
  const spot = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), new THREE.MeshBasicMaterial({ color: 0x3e8bff, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false }));
  spot.rotation.x = -Math.PI / 2; spot.position.set(3.3, 0.012, 0); g.add(spot);
  // soft contact shadow
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,0.6)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  const ao = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 1.6), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })); ao.rotation.x = -Math.PI / 2; ao.position.set(-0.1, 0.004, 0); ao.renderOrder = 1; g.add(ao);
  if (driver) { driver.position.set(-0.38, 0.25, 0); g.add(driver); }
  g.userData = { carriage, load, wheels, beacon, spot, driver };
  return g;
}
