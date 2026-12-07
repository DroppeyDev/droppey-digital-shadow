// Film director: a fixed shot list driven frame by frame (used for the LinkedIn video and the in-site "Watch" mode).
import * as THREE from 'three';
import { RACK } from './world.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const sm = t => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const fwd = r => V(Math.cos(r.yaw), 0, -Math.sin(r.yaw));
const rightOf = r => V(Math.sin(r.yaw), 0, Math.cos(r.yaw));

export const CAPS = {
  simLabel: 'Simulation · not a physical result'
};

export function makeDirector(sim, W) {
  const R = id => sim.robots.find(r => r.id === id);
  const P = id => sim.people.find(p => p.id === id);
  // smoothed tracking state per shot
  const S = { pos: V(0, 0, 0), look: V(0, 0, 0), init: false };
  const track = (pos, look, k) => {
    if (!S.init) { S.pos.copy(pos); S.look.copy(look); S.init = true; }
    S.pos.lerp(pos, k); S.look.lerp(look, k);
    return { pos: S.pos.clone(), look: S.look.clone() };
  };
  const lastEvent = (re, robot) => { const e = sim.events.find(e => re.test(e.text) && (!robot || e.text.includes(robot))); return e; };

  const shots = [
    { // 1 aerial establishing
      dur: 4.0, fov: 42,
      cap: { big: 'This warehouse doesn’t exist.', small: 'It’s a digital shadow, built by Droppey.' },
      cam: (u) => { const t = ease(u); return { pos: V(lerp(-26, -10, t), lerp(17, 10.5, t), lerp(24, 9, t)), look: V(lerp(-10, -2, t), 0, lerp(-6, -14, t)), focus: 18 }; }
    },
    { // 2 Droplet rolls out of the charging row
      dur: 5.0, fov: 36, subject: 'D-01',
      cap: { big: 'Meet the Droplet.', small: 'Our cargo robot, simulated down to the wheel.' },
      cam: (u) => { const r = R('D-01'); const f = fwd(r), rt = rightOf(r); const c = V(r.x, 0, r.z);
        const pos = c.clone().addScaledVector(f, lerp(2.2, 0.6, sm(u))).addScaledVector(rt, -3.0); pos.y = lerp(1.35, 1.1, u);
        const look = c.clone().addScaledVector(f, 0.2); look.y = 0.45; const o = track(pos, look, 0.1); o.focus = o.pos.distanceTo(o.look); return o; }
    },
    { // 3 follow in aisle A1, behind the Droplet looking at the picker
      jump: 15.5, dur: 6.5, fov: 36, subject: 'D-01',
      cap: { big: 'It follows the picker.', small: 'No cart to push. Hands stay free for picking.' },
      cam: (u) => { const r = R('D-01'), p = P('P-1'), z = RACK.aislesZ[0];
        const pos = V(r.x + lerp(2.6, 2.1, u), lerp(1.5, 1.25, u), z + 0.42); const look = V(lerp(r.x, p.x, 0.55), 0.95, z);
        const o = track(pos, look, 0.08); o.focus = o.pos.distanceTo(V(r.x, 0.6, z)) + 0.4; return o; }
    },
    { // 4 deck close-up as a carton lands
      jump: 27.6, dur: 5.5, fov: 30, subject: 'D-01',
      cap: { big: 'Every pick lands on the deck.', small: 'Real physics: weight, friction, stacking.' },
      cam: (u) => { const r = R('D-01'), z = RACK.aislesZ[0];
        const pos = V(r.x + lerp(1.75, 1.35, u), lerp(1.55, 1.35, u), z + lerp(0.95, 0.65, u)); const look = V(r.x - 0.15, 0.42, z);
        const o = track(pos, look, 0.1); o.focus = o.pos.distanceTo(o.look); return o; }
    },
    { // 5 sensor view
      dur: 5.5, fov: 40, sensor: true, subject: 'D-02',
      cap: { big: 'LiDAR safety fields, live.', small: 'It slows near people and stops for anything in its path.' },
      cam: (u) => { const r = R('D-02'), z = RACK.aislesZ[2]; const a = lerp(0.55, 0.95, sm(u));
        const pos = V(r.x + Math.cos(a) * 5.2, lerp(4.2, 3.4, u), z + Math.sin(a) * 5.2); const look = V(r.x - 0.6, 0.3, z);
        const o = track(pos, look, 0.1); o.focus = o.pos.distanceTo(o.look); return o; }
    },
    { // 6 loaded Droplet leaves for packing, Droppey Mind card
      jumpUntil: () => { const r = R('D-01'); return r.state === 'handoff' && r.x > RACK.x1 + 2.5; }, dur: 5.6, fov: 34, subject: 'D-01',
      cap: { big: 'Droppey Mind checks every job before it runs.', small: 'Battery, load, speed near people, aisle access.' },
      card: () => lastEvent(/ALLOWED\. D-01 takes/),
      cam: (u) => { const r = R('D-01'); const f = fwd(r), rt = rightOf(r); const c = V(r.x, 0, r.z);
        const pos = c.clone().addScaledVector(f, lerp(4.2, 3.2, u)).addScaledVector(rt, lerp(2.6, 3.2, u)); pos.y = 2.3;
        const look = c.clone(); look.y = 0.5; const o = track(pos, look, 0.07); o.focus = o.pos.distanceTo(o.look); return o; }
    },
    { // 7 pack station, unload and proof
      jumpUntil: () => { const r = R('D-01'); return r.state === 'unload' && r.load.length <= 4; }, dur: 5.6, fov: 34, subject: 'D-01',
      cap: { big: 'And closes it only with proof.', small: 'Scanned at the pack station. Logged. Auditable.' },
      card: () => lastEvent(/closed with proof/),
      cam: (u) => { const r = R('D-01'); const pos = V(r.x - lerp(3.2, 2.6, u), lerp(1.75, 1.55, u), r.z + lerp(3.0, 2.4, u)); const look = V(r.x + 0.4, 0.75, r.z - 0.5);
        const o = track(pos, look, 0.12); o.focus = o.pos.distanceTo(o.look); return o; }
    },
    { // 8 results over a slow aerial
      dur: 6.6, fov: 40, results: true,
      cam: (u) => { const a = lerp(-0.6, -0.25, u); return { pos: V(-6 + Math.cos(a) * 30, 15, -2 + Math.sin(a) * -30), look: V(-6, 0, -2), focus: 30 }; }
    },
    { // 9 end card
      dur: 4.0, fov: 40, end: true,
      cam: (u) => { const a = -0.25 + u * 0.05; return { pos: V(-6 + Math.cos(a) * 30, 15, -2 + Math.sin(a) * -30), look: V(-6, 0, -2), focus: 30 }; }
    }
  ];
  const total = shots.reduce((s, x) => s + x.dur, 0);
  let idx = -1, tIn = 0;
  return {
    shots, total,
    // advance film time by dt; returns { shot, u, cam, newShot }
    advance(dt, stepSim) {
      let newShot = false;
      if (idx < 0 || tIn >= shots[idx].dur) {
        idx++; tIn = 0; newShot = true; S.init = false;
        if (idx >= shots.length) return null;
        const sh = shots[idx];
        if (sh.jump != null) while (sim.t < sh.jump) stepSim();
        if (sh.jumpUntil) { let n = 0; while (!sh.jumpUntil() && n < 60 * 240) { stepSim(); n++; } }
      } else tIn += dt;
      const sh = shots[idx]; const u = Math.min(1, tIn / sh.dur);
      return { sh, u, idx, cam: sh.cam(u), newShot, tIn };
    }
  };
}
