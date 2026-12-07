// The floor (simulated) and Droppey Mind.
// The floor: Droplets with differential-drive dynamics and their own safety system (LiDAR safety fields, E-stop),
// people and forklifts, Rapier rigid-body physics for every carton.
// Droppey Mind: assigns jobs, checks every move before it is sent (ALLOWED / DENIED / INDETERMINATE), reserves aisles,
// never overrides robot safety, and closes a job only on proof. A one-way telemetry link feeds the digital shadow.
import * as THREE from 'three';
import { makeDroplet, setDropletLook, DROPLET } from './droplet.js';
import { AV } from './people.js';
import { makeForklift } from './forklift.js';
import { Nav } from './nav.js';
import { RACK, PACK, CHARGE, HALL } from './world.js';

export const LIMITS = { open: 1.3, aisle: 1.0, people: 0.8, forklift: 0.5, dock: 0.3, accel: 0.5, accelLoaded: 0.3, decel: 0.8, protective: 1.5, turn: 1.2, battMin: 25, capacityKg: 300 };
const TAU = Math.PI * 2;
const wrap = a => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const approach = (v, t, up, down, dt) => v < t ? Math.min(t, v + up * dt) : Math.max(t, v - down * dt);
const yawTo = (dx, dz) => Math.atan2(-dz, dx); // yaw so local +x points along (dx,dz)
const rnd = (() => { let s = 99; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

export class Sim {
  constructor(E, W, RAPIER, physics, hooks) {
    Object.assign(this, { E, W, RAPIER, physics, hooks });
    this.t = 0; this.clock0 = 8 * 3600 + 2 * 60;
    this.nav = new Nav(W.nav);
    this.nav.inflate(0.42); this.nav.inflate(0.28);
    this.events = []; this.jobSeq = 3100; this.jobs = [];
    this.kpi = { picks: 0, closed: 0, proof: 0, held: 0, denied: 0, stops: 0, cycle: [], latency: [], waitP: 0, pickerTime: 0, busyT: 0, robotT: 0 };
    this.flags = { estop: false, stale: 0, blocked: {} };
    this.aisleOwner = {}; this.stationBusy = {};
    this.cartons = []; this.obstacles = [];
    this.robots = []; this.people = []; this.forks = [];
    this.group = new THREE.Group(); E.scene.add(this.group);
    this._ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    this.cartonGeo = new THREE.BoxGeometry(1, 1, 1);
    this.lidarViz = this.makeLidarViz();
    this.pathViz = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0xff3b30, dashSize: 0.25, gapSize: 0.15, transparent: true, opacity: 0.9, depthWrite: false }));
    this.pathViz.renderOrder = 3; this.pathViz.frustumCulled = false; this.group.add(this.pathViz);
    this.build();
  }

  // ------------------------------------------------------------------ setup
  build() {
    const { W } = this;
    const ids = ['D-01', 'D-02', 'D-03', 'D-04', 'D-05', 'D-06'];
    const batt = [86, 74, 27.4, 91, 63, 58];
    ids.forEach((id, i) => {
      const ch = W.chargers[i];
      const r = this.addRobot(id, ch.x, ch.z - 0.25, Math.PI / 2, batt[i]);
      r.charger = ch; ch.busy = r; r.state = 'charge'; r.docked = true;
    });
    // pickers in aisles A1, A3, A5 with scanners; packers at each station
    const aisles = [0, 2, 4];
    aisles.forEach((a, k) => {
      const z = RACK.aislesZ[a];
      const p = this.addPerson('P-' + (k + 1), 'picker', RACK.x1 - 2.2, z + 0.3, Math.PI, { vest: 'yellow', scanner: true });
      p.aisle = a; p.picks = 0; p.batch = []; p.batchSize = 6; p.state = 'start';
    });
    W.stations.forEach((s, k) => {
      const p = this.addPerson('K-' + (k + 1), 'packer', s.x - 0.95, s.z + 1.3, Math.PI / 2, { vest: 'yellow', tablet: k % 2 === 0 });
      s.packer = p; p.station = s; p.state = 'idle';
      s.dock = { x: s.x - 0.92, z: s.z + 2.32, yaw: 0 };
      s.bench = { x: s.x - 0.22, y: 0.93, z: s.z + 0.95 };
    });
    // forklift shuttling between an open dock and the staging lanes
    const drv = AV.ready ? AV.make({ vest: 'yellow', hair: 'cap' }) : null;
    const f = makeForklift(this.E.mats, W.palletG, drv);
    this.group.add(f);
    const fk = { id: 'F-1', kind: 'forklift', mesh: f, x: 30.5, z: W.docks[1].z, yaw: Math.PI, v: 0, t: 0, phase: 0, lift: 0 };
    fk.body = this.physics.createRigidBody(this.RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(fk.x, 1, fk.z));
    const c = this.physics.createCollider(this.RAPIER.ColliderDesc.cuboid(1.5, 1.0, 0.6).setTranslation(0.4, 0, 0), fk.body); c.userData = { kind: 'forklift', ref: fk }; fk.collider = c;
    this.forks.push(fk);
    this.log(`Shift started. ${ids.length} Droplets online, 3 pickers, ${W.stations.length} pack stations.`, 'info');
  }

  addRobot(id, x, z, yaw, batt) {
    const mesh = makeDroplet({});
    this.group.add(mesh);
    const r = { id, kind: 'droplet', mesh, x, z, yaw, v: 0, w: 0, a: 0, batt, tasks: [], state: 'idle', field: 'clear', job: null, link: { up: true, lastRx: 0, lat: 60, seq: 0, buffered: 0 }, load: [], loadKg: 0, mode: 'AUTO', blockedT: 0, distance: 0, lidar: new Float32Array(72), path: null, odo: 0 };
    r.body = this.physics.createRigidBody(this.RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0, z));
    const col = this.physics.createCollider(this.RAPIER.ColliderDesc.cuboid(DROPLET.L / 2, 0.165, DROPLET.W / 2).setTranslation(0, 0.165, 0).setFriction(1.0), r.body);
    col.userData = { kind: 'droplet', ref: r }; r.collider = col;
    const mc = this.physics.createCollider(this.RAPIER.ColliderDesc.cuboid(0.035, 0.5, 0.15).setTranslation(DROPLET.mastX, 0.83, 0), r.body); mc.userData = { kind: 'droplet', ref: r };
    // ghost shown when the link is down (last known position)
    const ghost = makeDroplet({}); ghost.traverse(m => { if (m.isMesh) { m.material = new THREE.MeshBasicMaterial({ color: 0x9aa3ad, transparent: true, opacity: 0.22, depthWrite: false, wireframe: false }); m.castShadow = false; } });
    ghost.visible = false; this.group.add(ghost); r.ghost = ghost;
    mesh.userData.ref = r;
    this.robots.push(r); return r;
  }

  addPerson(id, role, x, z, yaw, look) {
    const mesh = AV.ready ? AV.make(look) : new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 1.2, 6, 12), new THREE.MeshStandardMaterial({ color: 0xd8f01c }));
    if (!AV.ready) mesh.geometry.translate(0, 0.82, 0);
    this.group.add(mesh);
    const p = { id, role, kind: 'person', mesh, x, z, yaw, v: 0, tasks: [], anim: 'idle', k: 0, holding: null, walked: 0, waitT: 0 };
    p.body = this.physics.createRigidBody(this.RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0.9, z));
    const c = this.physics.createCollider(this.RAPIER.ColliderDesc.capsule(0.6, 0.24), p.body); c.userData = { kind: 'person', ref: p };
    mesh.userData.ref = p;
    this.people.push(p); return p;
  }

  // ------------------------------------------------------------------ Droppey Mind
  now() { const s = this.clock0 + this.t; const h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60, ss = Math.floor(s % 60); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`; }
  log(text, cls = 'info', ref = null) { const e = { t: this.now(), text, cls, ref }; this.events.unshift(e); if (this.events.length > 120) this.events.pop(); this.hooks.onEvent && this.hooks.onEvent(e); }
  newJob(kind, robot, extra = {}) {
    const j = Object.assign({ id: 'MA-' + (++this.jobSeq), kind, robot, steps: [], result: null, why: '', t0: this.t, proof: null }, extra);
    this.jobs.unshift(j); if (this.jobs.length > 60) this.jobs.pop();
    robot.job = j; this.step(j, 'Requested'); return j;
  }
  step(j, name) { j.steps.push([name, this.now()]); }
  // Every move is checked before it is sent. Unknown or stale facts never allow work.
  check(r, j) {
    if (this.flags.estop) return ['DENIED', 'Emergency stop active on the floor.'];
    if (!r.link.up) return ['INDETERMINATE', 'Carrier state is UNKNOWN (no link).'];
    if (this.flags.stale > 0 && j.kind !== 'CHARGE') return ['INDETERMINATE', 'WMS event is 45 s old; waiting for fresh state.'];
    if (j.kind !== 'CHARGE' && r.batt < LIMITS.battMin) return ['DENIED', `Battery ${r.batt.toFixed(0)}% is below the approved ${LIMITS.battMin}%.`];
    if (j.aisle != null && this.flags.blocked[j.aisle]) return ['DENIED', `Aisle A${j.aisle + 1} is blocked.`];
    if (j.kg && j.kg > LIMITS.capacityKg) return ['DENIED', `Load ${j.kg} kg is over the ${LIMITS.capacityKg} kg limit.`];
    return ['ALLOWED', `Within limits: battery ${r.batt.toFixed(0)}% (min ${LIMITS.battMin}%), ${LIMITS.people} m/s near people, ${LIMITS.open} m/s elsewhere.`];
  }
  authorize(r, j) {
    this.step(j, 'Permission');
    const [res, why] = this.check(r, j); j.result = res; j.why = why;
    if (res === 'ALLOWED') { this.step(j, 'Command sent'); this.step(j, 'Acknowledged'); }
    else if (res === 'DENIED') this.kpi.denied++;
    else this.kpi.held++;
    return res === 'ALLOWED';
  }
  available(r) {
    if (!r.link.up) return false;
    // a Droplet on its way to a charger with plenty of battery can be pooled straight back into work
    if (r.state === 'tocharge') return r.batt > LIMITS.battMin + 25 && (!r.job || r.job.kind === 'CHARGE');
    return !r.job && (r.state === 'charge' || r.state === 'idle') && r.tasks.length === 0;
  }

  assignCarrier(picker) {
    if (this.flags.estop) return;
    const mouth = { x: RACK.x1 + 1.3, z: RACK.aislesZ[picker.aisle] };
    const cands = this.robots.filter(r => this.available(r)).sort((a, b) => Math.hypot(a.x - mouth.x, a.z - mouth.z) - Math.hypot(b.x - mouth.x, b.z - mouth.z));
    for (const r of cands) {
      if (r.state === 'tocharge') { if (r.job) { this.step(r.job, 'Closed'); r.job.proof = 'superseded by a JOIN job'; r.job = null; } r.tasks.length = 0; r.path = null; }
      const j = this.newJob('JOIN', r, { picker, aisle: picker.aisle });
      if (this.authorize(r, j)) {
        this.log(`${j.id}: ALLOWED. ${r.id} to join ${picker.id} in aisle A${picker.aisle + 1}.`, 'ok', r);
        picker.carrier = r; r.picker = picker; this.releaseCharger(r);
        // stage beside the aisle mouth (never on its centre line, so a loaded Droplet can always leave), then enter
        r.tasks.push({ type: 'drive', to: [mouth.x + 2.2, mouth.z + 1.5], yaw: Math.PI, zone: 'open' },
          { type: 'waitAisle', aisle: picker.aisle },
          { type: 'drive', to: [mouth.x + 0.2, mouth.z], yaw: Math.PI, zone: 'open' },
          { type: 'follow', picker });
        r.state = 'tojoin'; this.step(j, 'Executing');
        return true;
      }
      if (!picker.heldLog || this.t - picker.heldLog > 12) { picker.heldLog = this.t; if (j.result === 'DENIED') this.log(`${j.id}: DENIED. ${j.why}`, 'bad', r); else this.log(`${j.id}: INDETERMINATE. ${j.why}`, 'warn', r); }
      r.job = null;
      if (j.why.startsWith('Battery') && !r.charger) this.sendCharge(r);
      if (j.result === 'INDETERMINATE' || (j.result === 'DENIED' && j.why.startsWith('Aisle'))) return false;
    }
    return false;
  }
  releaseCharger(r) { if (r.charger) { r.charger.busy = null; r.charger = null; } r.docked = false; }
  sendCharge(r) {
    const ch = this.W.chargers.filter(c => !c.busy).sort((a, b) => Math.hypot(a.x - r.x, a.z - r.z) - Math.hypot(b.x - r.x, b.z - r.z))[0];
    if (!ch) return;
    const j = this.newJob('CHARGE', r);
    if (!this.authorize(r, j)) { r.job = null; return; }
    ch.busy = r; r.charger = ch;
    this.log(`${j.id}: ALLOWED. ${r.id} to charger C-${this.W.chargers.indexOf(ch) + 1}${r.batt < LIMITS.battMin ? ` (battery ${r.batt.toFixed(0)}%)` : ''}.`, 'ok', r);
    r.tasks.push({ type: 'drive', to: [ch.x, ch.z + 1.4], yaw: Math.PI / 2, zone: 'open' }, { type: 'drive', to: [ch.x, ch.z - 0.25], yaw: Math.PI / 2, zone: 'dock', dock: true },
      { type: 'call', fn: () => { r.docked = true; r.state = 'charge'; this.step(j, 'Arrived'); this.step(j, 'Proof'); j.proof = `charger contacts closed at C-${this.W.chargers.indexOf(ch) + 1}`; this.step(j, 'Closed'); r.job = null; } });
    r.state = 'tocharge'; this.step(j, 'Executing');
  }
  handoff(r) {
    const picker = r.picker;
    const kg = r.load.reduce((s, c) => s + c.kg, 0);
    const j = this.newJob('HANDOFF', r, { kg, items: r.load.length });
    const tryGo = () => {
      if (!this.authorize(r, j)) { this.log(`${j.id}: ${j.result}. ${j.why}`, j.result === 'DENIED' ? 'bad' : 'warn', r); return false; }
      const st = this.pickStation(r);
      j.station = st;
      this.log(`${j.id}: ALLOWED. ${r.id} takes ${r.load.length} picks (${kg.toFixed(0)} kg) from ${picker.id} to PACK ${this.W.stations.indexOf(st) + 1}.`, 'ok', r);
      this.step(j, 'Executing');
      r.picker = null; picker.carrier = null;
      const z = RACK.aislesZ[picker.aisle];
      r.tasks.length = 0;
      r.tasks.push({ type: 'rotate', yaw: 0 },
        { type: 'drive', to: [RACK.x1 + 1.6, z], yaw: null, zone: 'aisle' },
        { type: 'call', fn: () => { if (this.aisleOwner[picker.aisle] === r) delete this.aisleOwner[picker.aisle]; } },
        { type: 'drive', to: [st.dock.x - 2.2, st.dock.z], yaw: 0, zone: 'open' },
        { type: 'drive', to: [st.dock.x, st.dock.z], yaw: 0, zone: 'dock', dock: true },
        { type: 'call', fn: () => { this.step(j, 'Arrived'); r.state = 'unload'; st.packer.queue = r; } },
        { type: 'waitUntil', until: () => r.load.length === 0 },
        { type: 'call', fn: () => {
          this.step(j, 'Proof'); j.proof = `tote ${1000 + (this.jobSeq * 7) % 9000} scanned at PACK ${this.W.stations.indexOf(st) + 1}, ${j.items} picks`;
          this.step(j, 'Closed'); this.kpi.closed++; this.kpi.proof++; this.kpi.cycle.push(this.t - j.t0);
          if (r.link.up) this.log(`${j.id}: closed with proof. ${j.proof}.`, 'proof', r);
          else { j.pendingProof = true; this.log(`${j.id}: proof scan received, ${r.id} link down. Held until reconciled.`, 'warn', r); }
          this.stationBusy[st.z] = null; r.job = null; r.state = 'idle';
          setTimeout(() => {}, 0);
          if (!this.flags.estop) this.sendCharge(r);
        } });
      r.state = 'handoff';
      // pooling: the next carrier is already on its way
      picker.state = 'needCarrier';
      return true;
    };
    if (!tryGo()) r.retry = tryGo;
  }
  pickStation(r) {
    const free = this.W.stations.filter(s => !this.stationBusy[s.z]);
    const pool = free.length ? free : this.W.stations;
    const st = pool.sort((a, b) => Math.hypot(a.dock.x - r.x, a.dock.z - r.z) - Math.hypot(b.dock.x - r.x, b.dock.z - r.z))[0];
    this.stationBusy[st.z] = r; return st;
  }

  // ------------------------------------------------------------------ cartons (rigid bodies)
  spawnCarton(x, y, z, size, yaw = 0, kg = 6 + rnd() * 9) {
    const mesh = new THREE.Mesh(this.cartonGeo, this.E.mats.carton);
    mesh.scale.set(...size); mesh.castShadow = true; mesh.receiveShadow = true; this.group.add(mesh);
    const bd = this.RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }).setLinearDamping(0.05).setAngularDamping(0.3).setCcdEnabled(true);
    const body = this.physics.createRigidBody(bd);
    const col = this.physics.createCollider(this.RAPIER.ColliderDesc.cuboid(size[0] / 2, size[1] / 2, size[2] / 2).setMass(kg).setFriction(0.85).setRestitution(0.05), body);
    col.userData = { kind: 'carton' };
    const c = { mesh, body, size, kg, col }; this.cartons.push(c); return c;
  }
  removeCarton(c) { if (c.body) { this.physics.removeRigidBody(c.body); c.body = null; } }
  disposeCarton(c) { this.removeCarton(c); this.group.remove(c.mesh); this.cartons = this.cartons.filter(x => x !== c); }
  hideRackCarton(id) { const m = new THREE.Matrix4(); this.W.cartons.getMatrixAt(id, m); const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); m.decompose(p, q, s); this.W.cartons.setMatrixAt(id, new THREE.Matrix4().compose(p, q, new THREE.Vector3(0, 0, 0))); this.W.cartons.instanceMatrix.needsUpdate = true; return { p, q, s, id }; }
  showRackCarton(h) { this.W.cartons.setMatrixAt(h.id, new THREE.Matrix4().compose(h.p, h.q, h.s)); this.W.cartons.instanceMatrix.needsUpdate = true; }
  deckSlot(r) {
    const n = r.load.length, layer = Math.floor(n / 4), k = n % 4;
    const lx = [-0.3, 0.12][k % 2], lz = [-0.15, 0.15][Math.floor(k / 2)];
    return { lx, lz, y: DROPLET.deckY + 0.002 + layer * 0.27 };
  }

  // ------------------------------------------------------------------ people behaviour
  pickerBrain(p) {
    const z = RACK.aislesZ[p.aisle];
    if (p.state === 'start') { p.state = 'needCarrier'; }
    if (p.state === 'needCarrier') {
      p.waiting = true;
      if (!p.carrier && (!p.retryT || this.t > p.retryT)) { p.retryT = this.t + 2.5; this.assignCarrier(p); }
      // if fewer than a batch of locations remain to the west, walk back to the aisle start
      const left = this.W.pickFaces.filter(f => Math.abs(f.z - z) < 1.5 && f.x < p.x - 0.5 && f.ids.length).length;
      if (left < p.batchSize && p.x < RACK.x1 - 4 && !p.tasks.length && !this.aisleOwner[p.aisle]) p.tasks.push({ type: 'walk', to: [RACK.x1 - 2.2, z + 0.3] }, { type: 'turn', yaw: Math.PI });
      if (p.carrier && p.carrier.state === 'follow' && !p.tasks.length) { p.state = 'picking'; p.waiting = false; this.planBatch(p); }
      return;
    }
  }
  planBatch(p) {
    const z = RACK.aislesZ[p.aisle];
    // replenishment: when the aisle runs low, the night shift's restock is shown back on the faces
    const inAisle = this.W.pickFaces.filter(f => Math.abs(f.z - z) < 1.5);
    if (inAisle.filter(f => f.ids.length && f.x < p.x + 0.3).length < p.batchSize * 2) {
      for (const f of inAisle) if (f.hidden && f.hidden.length) { for (const h of f.hidden) { this.showRackCarton(h); f.ids.push(h.id); } f.hidden = []; }
    }
    const faces = this.W.pickFaces.filter(f => Math.abs(f.z - z) < 1.5 && f.x < p.x + 0.3 && f.ids.length).sort((a, b) => b.x - a.x);
    const chosen = []; let lastX = p.x + 0.3;
    for (const f of faces) { if (chosen.length >= p.batchSize) break; if (lastX - f.x > 0.9 || !chosen.length) { chosen.push(f); lastX = f.x; } }
    p.batch = chosen; p.batchDone = 0;
    const r = p.carrier;
    for (const f of chosen) {
      const side = Math.sign(f.z - z) || 1;
      const standZ = z + side * 0.62;
      p.tasks.push({ type: 'walk', to: [f.x, standZ] }, { type: 'turn', yaw: side > 0 ? -Math.PI / 2 : Math.PI / 2 },
        { type: 'anim', mode: 'reach', dur: 1.5, at: 0.55, fn: () => this.takeFromFace(p, f) },
        { type: 'walkTo', target: () => { const rr = p.carrier || r; return [rr.x + 0.05, z - side * -0.78]; }, face: () => { const rr = p.carrier || r; return [rr.x, rr.z]; } },
        { type: 'anim', mode: 'place', dur: 1.25, at: 0.62, fn: () => this.placeOnDeck(p, p.carrier || r) },
        { type: 'call', fn: () => { p.batchDone++; if (p.batchDone >= chosen.length) this.handoff(p.carrier || r); } });
    }
  }
  takeFromFace(p, f) {
    const id = f.ids.pop(); if (id == null) return;
    const h = this.hideRackCarton(id);
    f.hidden = f.hidden || []; f.hidden.push(h);
    if (!f.ids.length) setTimeout(() => {}, 0);
    const size = [Math.min(0.42, f.cartonSize[0]), Math.min(0.26, f.cartonSize[1]), Math.min(0.32, f.cartonSize[2])];
    const m = new THREE.Mesh(this.cartonGeo, this.E.mats.carton); m.scale.set(...size); m.castShadow = true;
    p.mesh.userData.av ? p.mesh.userData.av.hand.add(m) : p.mesh.add(m);
    if (p.mesh.userData.av) { m.scale.multiplyScalar(1 / p.mesh.scale.x); m.position.set(0, 0.05, 0.08); }
    p.holding = { mesh: m, size };
    this.kpi.picks++; p.picks++;
    this.log(`${p.id}: pick ${p.batchDone + 1}/${p.batch.length} scanned at ${this.locName(f)}.`, 'muted', p);
  }
  locName(f) { const bay = Math.floor((f.x - RACK.x0) / RACK.bay) + 1; return `A${this.W.pickFaces.indexOf(f) % 2 ? '' : ''}${RACK.aislesZ.findIndex(z => Math.abs(z - f.z) < 1.5) + 1}-${String(bay).padStart(2, '0')}-${f.aisleSide > 0 ? 'L' : 'R'}`; }
  placeOnDeck(p, r) {
    if (!p.holding) return;
    const { mesh, size } = p.holding; mesh.parent.remove(mesh); p.holding = null;
    const s = this.deckSlot(r);
    const c = Math.cos(r.yaw), sn = Math.sin(r.yaw);
    const wx = r.x + s.lx * c + s.lz * sn, wz = r.z - s.lx * sn + s.lz * c;
    const carton = this.spawnCarton(wx, s.y + size[1] / 2 + 0.03, wz, size, r.yaw + (rnd() - 0.5) * 0.12);
    carton.col.userData.on = r; r.load.push(carton); r.loadKg = r.load.reduce((a, b) => a + b.kg, 0);
  }
  packerBrain(p) {
    const st = p.station, r = p.queue;
    if (!r || p.tasks.length) return;
    if (!r.load.length) { p.queue = null; return; }
    const c = r.load[r.load.length - 1];
    p.tasks.push({ type: 'turn', yaw: -Math.PI / 2 + 0.25 },
      { type: 'anim', mode: 'reachLow', dur: 1.3, at: 0.6, fn: () => {
        r.load.pop(); r.loadKg = r.load.reduce((a, b) => a + b.kg, 0);
        this.removeCarton(c); c.mesh.parent.remove(c.mesh);
        const hand = p.mesh.userData.av ? p.mesh.userData.av.hand : p.mesh; hand.add(c.mesh);
        if (p.mesh.userData.av) { c.mesh.scale.set(...c.size).multiplyScalar(1 / p.mesh.scale.x); c.mesh.position.set(0, 0.05, 0.08); c.mesh.quaternion.identity(); }
        p.holding = { mesh: c.mesh, carton: c };
      } },
      { type: 'turn', yaw: 0 },
      { type: 'anim', mode: 'place', dur: 1.1, at: 0.65, fn: () => {
        const h = p.holding; if (!h) return; h.mesh.parent.remove(h.mesh); p.holding = null;
        h.mesh.scale.set(...h.carton.size); h.mesh.position.set(st.bench.x + (rnd() - 0.5) * 0.2, st.bench.y + h.carton.size[1] / 2, st.bench.z - rnd() * 0.5); h.mesh.rotation.set(0, rnd() * 0.4, 0);
        this.group.add(h.mesh);
        setTimeout(() => { this.group.remove(h.mesh); this.cartons = this.cartons.filter(x => x !== h.carton); }, 9000);
      } },
      { type: 'anim', mode: 'work', dur: 1.4 });
  }
  restock() {
    for (const f of this.W.pickFaces) if (!f.ids.length && f.hidden && f.hidden.length && !f.restockAt) f.restockAt = this.t + 90;
    for (const f of this.W.pickFaces) if (f.restockAt && this.t > f.restockAt) { for (const h of f.hidden) { this.showRackCarton(h); f.ids.push(h.id); } f.hidden = []; f.restockAt = 0; }
  }

  // ------------------------------------------------------------------ motion: people
  updatePerson(p, dt) {
    const task = p.tasks[0];
    let mode = 'idle', speed = 0, k = 0;
    if (p.role === 'picker') this.pickerBrain(p); else if (p.role === 'packer') this.packerBrain(p);
    if (task) {
      if (task.type === 'walk' || task.type === 'walkTo') {
        const tgt = task.type === 'walkTo' ? task.target() : task.to;
        if (!task.path || task.type === 'walkTo') {
          const d0 = Math.hypot(tgt[0] - p.x, tgt[1] - p.z);
          if (!task.path || (task.type === 'walkTo' && (!task.replan || this.t > task.replan))) { task.path = d0 < 2.5 ? [[p.x, p.z], tgt] : (this.nav.plan(p.x, p.z, tgt[0], tgt[1], 0.28) || [[p.x, p.z], tgt]); task.i = 1; task.replan = this.t + 0.6; }
        }
        const pt = task.path[Math.min(task.i, task.path.length - 1)];
        const dx = pt[0] - p.x, dz = pt[1] - p.z, d = Math.hypot(dx, dz);
        const last = task.i >= task.path.length - 1;
        if (d < (last ? 0.05 : 0.35)) { if (last) { p.tasks.shift(); if (task.face) { const f = task.face(); p.tasks.unshift({ type: 'turn', yaw: yawTo(f[0] - p.x, f[1] - p.z) }); } } else task.i++; }
        else {
          const want = yawTo(dx, dz); const err = wrap(want - p.yaw);
          p.yaw += clamp(err, -4 * dt, 4 * dt);
          const vmax = (p.role === 'picker' ? 1.25 : 1.15) * (last ? clamp(d / 0.7, 0.25, 1) : 1) * (Math.abs(err) > 1.2 ? 0.25 : 1);
          p.v = approach(p.v, vmax, 1.6, 2.5, dt);
          const step = Math.min(p.v * dt, d);
          p.x += Math.cos(p.yaw) * step * (Math.abs(err) < 1.2 ? 1 : 0.3); p.z -= Math.sin(p.yaw) * step * (Math.abs(err) < 1.2 ? 1 : 0.3);
          p.walked += step; mode = 'walk'; speed = p.v;
        }
      } else if (task.type === 'turn') {
        const err = wrap(task.yaw - p.yaw); p.yaw += clamp(err, -3.2 * dt, 3.2 * dt); p.v = 0;
        if (Math.abs(err) < 0.04) p.tasks.shift();
        mode = 'walk'; speed = Math.abs(err) > 0.1 ? 0.18 : 0;
      } else if (task.type === 'anim') {
        task.t = (task.t || 0) + dt; p.v = 0; const u = task.t / task.dur;
        k = Math.sin(Math.min(1, u) * Math.PI); mode = task.mode;
        if (task.fn && !task.fired && u >= task.at) { task.fired = true; task.fn(); }
        if (u >= 1) p.tasks.shift();
      } else if (task.type === 'call') { p.tasks.shift(); task.fn(); }
    } else p.v = approach(p.v, 0, 2, 3, dt);
    if (p.holding && (mode === 'walk' || mode === 'idle')) mode = 'carry';
    if (p.role === 'picker' && p.waiting) { p.waitT += dt; }
    p.mesh.position.set(p.x, 0, p.z); p.mesh.rotation.y = p.yaw;
    if (p.mesh.userData.av) AV.animate(p.mesh, mode, dt, k, speed);
    p.body.setNextKinematicTranslation({ x: p.x, y: 0.9, z: p.z });
    p.animMode = mode;
  }

  // ------------------------------------------------------------------ motion: forklift (scripted shuttle, real kinematics)
  updateForklift(f, dt) {
    const lane = this.W.docks[1].z, legs = [[31.2, lane, Math.PI, 'reverse'], [24.4, lane, Math.PI, 'fwd'], [24.4, lane, Math.PI, 'lower'], [31.2, lane, Math.PI, 'reverseEmpty'], [31.2, lane, Math.PI, 'raise']];
    f.t += dt;
    const leg = legs[f.phase % legs.length];
    let tv = 0;
    if (leg[3] === 'lower' || leg[3] === 'raise') {
      f.lift = approach(f.lift, leg[3] === 'raise' ? 0.12 : 0, 0.15, 0.15, dt);
      f.mesh.userData.load.visible = leg[3] !== 'lower' || f.lift > 0.01;
      if (f.t > 3.5) { f.phase++; f.t = 0; if (leg[3] === 'lower') { f.mesh.userData.load.visible = false; this.kpi.moves = (this.kpi.moves || 0) + 1; } else f.mesh.userData.load.visible = true; }
    } else {
      const dx = leg[0] - f.x, d = Math.abs(dx);
      const dirSign = Math.sign(dx);
      // forklift drives forks-first toward staging (−x) and reverses back to the trailer
      tv = Math.min(2.0, Math.sqrt(2 * 0.6 * d)) * dirSign;
      if (d < 0.03 && Math.abs(f.v) < 0.05) { f.phase++; f.t = 0; tv = 0; }
      // yield to people and Droplets in its path
      for (const o of [...this.robots, ...this.people]) { const ox = o.x - f.x, oz = o.z - f.z; if (Math.abs(oz) < 1.3 && Math.sign(ox) === dirSign && Math.abs(ox) < 4.5) tv = 0; }
    }
    f.v = approach(f.v, tv, 0.8, 1.6, dt);
    f.x += -f.v * 0; f.x += f.v * dt;
    f.mesh.position.set(f.x, 0, f.z); f.mesh.rotation.y = f.yaw;
    f.mesh.userData.carriage.position.y = f.lift;
    for (const [w, r] of f.mesh.userData.wheels) w.rotation.y += 0, w.rotateY(-f.v * dt / r);
    f.mesh.userData.beacon.material.emissiveIntensity = 3 + 3 * Math.max(0, Math.sin(this.t * 9));
    f.mesh.userData.spot.visible = Math.abs(f.v) > 0.05;
    f.mesh.userData.spot.position.x = f.v < 0 ? 3.3 : -2.6;
    f.body.setNextKinematicTranslation({ x: f.x, y: 1, z: f.z });
    if (f.mesh.userData.driver && f.mesh.userData.driver.userData.av) AV.animate(f.mesh.userData.driver, 'drive', dt, 1, 0);
  }

  // ------------------------------------------------------------------ motion: Droplets (robot runtime + safety)
  scan(r, n = 72) {
    const R = this.RAPIER, ray = this._ray, out = r.lidar; const y = 0.245;
    ray.origin = { x: r.x, y, z: r.z };
    for (let i = 0; i < n; i++) {
      const a = r.yaw + (i / n) * TAU;
      ray.dir = { x: Math.cos(a), y: 0, z: -Math.sin(a) };
      const hit = this.physics.castRay(ray, 9, true, undefined, undefined, undefined, r.body, r._own || (r._own = c => !(c.userData && c.userData.on === r)));
      out[i] = hit ? hit.timeOfImpact : 99;
      if (hit && i % 1 === 0) { r._hitKind = r._hitKind || []; r._hitKind[i] = hit.collider.userData ? hit.collider.userData.kind : 'static'; } else if (r._hitKind) r._hitKind[i] = null;
    }
  }
  safety(r, dir) {
    // rectangular protective / warning fields ahead in the direction of travel, sized by speed (robot's own runtime)
    const n = r.lidar.length, half = DROPLET.W / 2 + 0.12, front = DROPLET.L / 2;
    const v = Math.abs(r.v), scale = r.docking ? 0.15 : 1;
    const prot = (0.4 + v * v / (2 * LIMITS.protective)) * scale, inner = (0.9 + 0.8 * v) * scale, warn = 2.6 * scale;
    let nearest = 99, kind = null;
    for (let i = 0; i < n; i++) {
      const d = r.lidar[i]; if (d > 8) continue;
      const a = (i / n) * TAU; const fx = Math.cos(a) * d * dir, lat = Math.sin(a) * d;
      if (fx <= 0 || Math.abs(lat) > half) continue;
      const gap = fx - front; if (gap < nearest) { nearest = gap; kind = r._hitKind ? r._hitKind[i] : null; }
    }
    let field = 'clear', cap = 99;
    if (nearest < prot) { field = 'stop'; cap = 0; }
    else if (nearest < inner) { field = 'slow'; cap = 0.3; }
    else if (nearest < warn) { field = 'warn'; cap = kind === 'person' ? LIMITS.people : kind === 'forklift' ? LIMITS.forklift : (kind === 'droplet' ? 0.6 : 99); }
    // approved limit near people (2 m circle) and forklifts
    for (const p of this.people) if (Math.hypot(p.x - r.x, p.z - r.z) < 2.0) cap = Math.min(cap, LIMITS.people);
    for (const f of this.forks) if (Math.hypot(f.x - r.x, f.z - r.z) < 4.0) cap = Math.min(cap, LIMITS.forklift);
    r.nearest = nearest; r.nearKind = kind;
    return { field, cap };
  }
  driveTask(r, task, dt) {
    // returns target linear and angular velocity
    if (!task.path) {
      const extra = task.extra || null;
      task.path = this.nav.plan(r.x, r.z, task.to[0], task.to[1], 0.42, extra) || [[r.x, r.z], task.to];
      task.i = 1; r.path = task.path; task.len = 0;
      for (let i = 1; i < task.path.length; i++) task.len += Math.hypot(task.path[i][0] - task.path[i - 1][0], task.path[i][1] - task.path[i - 1][1]);
    }
    const P = task.path;
    // advance along the path
    while (task.i < P.length - 1 && Math.hypot(P[task.i][0] - r.x, P[task.i][1] - r.z) < 0.6) task.i++;
    const goal = P[P.length - 1]; const dGoal = Math.hypot(goal[0] - r.x, goal[1] - r.z);
    let remain = dGoal; for (let i = task.i; i < P.length - 1; i++) remain += 0; // straight-line remain is conservative enough
    const look = clamp(0.45 + Math.abs(r.v) * 0.6, 0.45, 1.3);
    let tgt = P[P.length - 1];
    for (let i = task.i; i < P.length; i++) { if (Math.hypot(P[i][0] - r.x, P[i][1] - r.z) >= look) { tgt = P[i]; break; } }
    if (dGoal < 0.3 && r.field === 'stop' && (r.blockedT || 0) > 0.8) task.reached = true; // nose at the stop: finish by turning in place
    if (dGoal < 0.04 || (dGoal < 0.32 && task.reached)) {
      task.reached = true;
      if (task.yaw == null) return { done: true, v: 0, w: 0 };
      const e = wrap(task.yaw - r.yaw); if (Math.abs(e) < 0.02) return { done: true, v: 0, w: 0 };
      return { v: 0, w: clamp(e * 2.2, -0.9, 0.9), rotating: true };
    }
    const dx = tgt[0] - r.x, dz = tgt[1] - r.z;
    const alpha = wrap(yawTo(dx, dz) - r.yaw);
    if (Math.abs(alpha) > 0.85 && Math.abs(r.v) < 0.12) return { v: 0, w: clamp(alpha * 2, -LIMITS.turn, LIMITS.turn), rotating: true };
    const Ld = Math.max(0.3, Math.hypot(dx, dz));
    const kappa = 2 * Math.sin(alpha) / Ld;
    let vmax = task.zone === 'dock' ? LIMITS.dock : task.zone === 'aisle' ? LIMITS.aisle : LIMITS.open;
    if (r.x < RACK.x1 + 0.5 && r.x > RACK.x0) vmax = Math.min(vmax, LIMITS.aisle);
    if (r.loadKg > LIMITS.capacityKg / 2) vmax *= 0.8;
    let v = Math.min(vmax, Math.sqrt(0.55 / Math.max(Math.abs(kappa), 1e-3)), Math.sqrt(2 * LIMITS.decel * 0.85 * dGoal) + 0.03);
    if (Math.abs(alpha) > 0.5) v *= 0.4;
    return { v, w: clamp(v * kappa, -LIMITS.turn, LIMITS.turn) };
  }
  updateRobot(r, dt) {
    let tv = 0, tw = 0, rotating = false;
    const task = r.tasks[0];
    r.docking = false;
    if (task) {
      if (task.type === 'drive') {
        r.docking = !!task.dock && Math.hypot(task.to[0] - r.x, task.to[1] - r.z) < 1.6;
        const c = this.driveTask(r, task, dt);
        if (c.done) { r.tasks.shift(); r.path = null; } else { tv = c.v; tw = c.w; rotating = c.rotating; }
        // blocked for long: replan around the blocking object
        if (r.field === 'stop' && !rotating) { r.blockedT += dt; if (r.blockedT > 4.5) { r.blockedT = 0; const fx = r.x + Math.cos(r.yaw) * (DROPLET.L / 2 + r.nearest + 0.3), fz = r.z - Math.sin(r.yaw) * (DROPLET.L / 2 + r.nearest + 0.3); task.path = null; task.extra = [[fx, fz, 0.45]]; this.log(`${r.id}: path blocked by ${r.nearKind === 'droplet' ? 'another Droplet' : r.nearKind === 'person' ? 'a person' : 'an object'}. Replanned around it.`, 'warn', r); } } else r.blockedT = 0;
      } else if (task.type === 'rotate') {
        const e = wrap(task.yaw - r.yaw); tw = clamp(e * 2.2, -LIMITS.turn * 0.8, LIMITS.turn * 0.8); rotating = true;
        if (Math.abs(e) < 0.03) r.tasks.shift();
      } else if (task.type === 'waitAisle') {
        const owner = this.aisleOwner[task.aisle];
        if (this.flags.blocked[task.aisle]) { r.waitNote = `A${task.aisle + 1} blocked`; }
        else if (!owner || owner === r) {
          const picker = r.picker;
          const ready = picker && !picker.tasks.length;
          if (ready) { this.aisleOwner[task.aisle] = r; r.tasks.shift(); r.waitNote = null; if (owner !== r) this.log(`Aisle A${task.aisle + 1} reserved for ${r.id}.`, 'muted', r); }
          else r.waitNote = 'waiting for picker';
        } else r.waitNote = `A${task.aisle + 1} reserved for ${owner.id}`;
        if (r.waitNote && !task.logged && owner && owner !== r) { task.logged = true; this.log(`${r.id} waits at aisle mouth: A${task.aisle + 1} reserved for ${owner.id}.`, 'muted', r); }
        r.state = 'wait';
      } else if (task.type === 'follow') {
        const p = task.picker, z = RACK.aislesZ[p.aisle];
        if (r.state !== 'follow') { r.state = 'follow'; r.mode = 'FOLLOW'; if (r.job) { this.step(r.job, 'Arrived'); this.step(r.job, 'Proof'); r.job.proof = `${r.id} paired to ${p.id}'s scanner`; this.step(r.job, 'Closed'); this.log(`${r.job.id}: closed with proof. ${r.job.proof}.`, 'proof', r); this.kpi.closed++; this.kpi.proof++; r.job = null; } r.followX = Math.min(r.x, RACK.x1 - 0.6); }
        // stay 1.7 m behind (east of) the picker on the aisle centre line, never back away from them
        r.followX = Math.min(r.followX, Math.max(RACK.x0 + 1.2, p.x + 1.75));
        const fake = { type: 'drive', to: [r.followX, z], yaw: Math.PI, zone: 'aisle' };
        const dx = r.followX - r.x;
        if (Math.abs(dx) > 0.08) {
          const want = Math.PI; const e = wrap(want - r.yaw);
          if (Math.abs(e) > 0.3) { tw = clamp(e * 2, -1, 1); rotating = true; }
          else { tv = clamp(-dx * 0.9, 0, LIMITS.people); tw = clamp(e * 1.5 + (z - r.z) * -0.8 * Math.sign(Math.cos(r.yaw)), -0.6, 0.6); }
        } else { const e = wrap(Math.PI - r.yaw); tw = clamp(e * 2, -0.6, 0.6); }
        if (r.retry && this.t > (r.retryAt || 0)) { r.retryAt = this.t + 2.5; if (r.retry()) r.retry = null; }
      } else if (task.type === 'waitUntil') { if (task.until()) r.tasks.shift(); }
      else if (task.type === 'call') { r.tasks.shift(); task.fn(); }
    } else if (r.retry && this.t > (r.retryAt || 0)) { r.retryAt = this.t + 2; if (r.retry()) r.retry = null; }
    // ---- robot's own safety system (Droppey never overrides it)
    const dir = tv >= 0 ? 1 : -1;
    let decel = LIMITS.decel;
    if (!rotating && (Math.abs(tv) > 0.01 || Math.abs(r.v) > 0.01)) {
      const s = this.safety(r, dir);
      if (s.field === 'stop' && r.field !== 'stop' && Math.abs(r.v) > 0.05) this.kpi.stops++;
      r.field = s.field; tv = Math.min(tv, s.cap); if (s.field === 'stop') decel = LIMITS.protective;
    } else if (!rotating) r.field = 'clear';
    if (this.flags.estop) { tv = 0; tw = 0; decel = LIMITS.protective; r.field = 'estop'; }
    const acc = r.loadKg > 1 ? LIMITS.accelLoaded : LIMITS.accel;
    const v0 = r.v;
    r.v = approach(r.v, tv, acc, decel, dt);
    r.w = approach(r.w, tw, 1.8, 2.6, dt);
    r.a = (r.v - v0) / Math.max(dt, 1e-4);
    r.yaw = wrap(r.yaw + r.w * dt);
    r.x += Math.cos(r.yaw) * r.v * dt; r.z -= Math.sin(r.yaw) * r.v * dt;
    r.odo += Math.abs(r.v) * dt;
    // battery: 48 V 20 Ah pack, ~16 h of mixed work; charging ~2.5 h to full
    if (r.state === 'charge' && r.docked) r.batt = Math.min(100, r.batt + dt * 100 / (2.5 * 3600));
    else r.batt = Math.max(0, r.batt - dt * (100 / (16 * 3600)) * (0.6 + 0.8 * Math.abs(r.v) / 1.3 + r.loadKg / 600));
    // physics body follows the robot (cartons ride on the deck through friction)
    r.body.setNextKinematicTranslation({ x: r.x, y: 0, z: r.z });
    r.body.setNextKinematicRotation({ x: 0, y: Math.sin(r.yaw / 2), z: 0, w: Math.cos(r.yaw / 2) });
    // visual state
    const look = this.flags.estop || r.field === 'stop' ? 'stop' : r.state === 'charge' ? 'charge' : r.state === 'unload' ? 'load' : r.field === 'warn' || r.field === 'slow' ? 'yield' : r.state === 'wait' ? 'wait' : Math.abs(r.v) > 0.02 || rotating ? 'move' : 'idle';
    r.look = look;
  }

  // ------------------------------------------------------------------ telemetry link: the digital shadow is fed one way
  telemetry(r, dt) {
    const L = r.link;
    if (!L.up) { L.buffered += dt * 10; return; }
    L.acc = (L.acc || 0) + dt;
    while (L.acc > 0.1) {
      L.acc -= 0.1; L.seq++;
      const lat = 38 + rnd() * 70 + (rnd() < 0.04 ? 120 : 0);
      L.lat = L.lat * 0.9 + lat * 0.1; L.lastRx = this.t; this.kpi.latency.push(lat); if (this.kpi.latency.length > 400) this.kpi.latency.shift();
    }
  }
  dropLink(r) {
    if (!r.link.up) return;
    r.link.up = false; r.link.downAt = this.t; r.link.buffered = 0;
    r.ghostPose = { x: r.x, z: r.z, yaw: r.yaw };
    this.log(`${r.id}: link lost. State is UNKNOWN; no new work, nothing counted until it reconnects.`, 'bad', r);
  }
  restoreLink(r) {
    if (r.link.up) return;
    r.link.up = true; const n = Math.round(r.link.buffered);
    const jump = Math.hypot(r.x - r.ghostPose.x, r.z - r.ghostPose.z);
    this.log(`${r.id}: link restored. ${n} late events replayed and reconciled (moved ${jump.toFixed(1)} m while unseen).`, 'ok', r);
    const pend = this.jobs.find(j => j.robot === r && j.pendingProof);
    if (pend) { pend.pendingProof = false; this.log(`${pend.id}: closed with proof after reconcile. ${pend.proof}.`, 'proof', r); }
    r.ghostPose = null;
  }

  // ------------------------------------------------------------------ failures and tests
  estop(on) {
    this.flags.estop = on;
    if (on) this.log('Emergency stop pressed. Every Droplet stopped by its own safety system. Droppey Mind pauses dispatch and never overrides it.', 'bad');
    else this.log('Emergency stop released and reset by the floor lead. Dispatch resumes.', 'ok');
  }
  setStale(sec) { this.flags.stale = sec; this.log('WMS events now arrive 45 s late. New work is held as INDETERMINATE until fresh state arrives.', 'warn'); }
  blockAisle(a) {
    this.flags.blocked[a] = true;
    const z = RACK.aislesZ[a];
    const c = this.spawnCarton(RACK.x1 + 0.6, 1.4, z, [1.2, 1.0, 1.0], 0.2, 250);
    c.mesh.material = this.E.mats.carton; this.obstacles.push({ c, until: this.t + 40, aisle: a });
    this.log(`A pallet blocks the mouth of aisle A${a + 1}. Moves into A${a + 1} are DENIED until it is cleared.`, 'bad');
  }
  dropBox(r) {
    const d = 1.5 + Math.max(0, r.v) * 1.2;
    const x = r.x + Math.cos(r.yaw) * (DROPLET.L / 2 + d), z = r.z - Math.sin(r.yaw) * (DROPLET.L / 2 + d);
    const c = this.spawnCarton(x, 1.8, z, [0.5, 0.36, 0.42], rnd() * 3, 9);
    c.body.setAngvel({ x: rnd() * 4 - 2, y: rnd() * 3, z: rnd() * 4 - 2 }, true);
    this.obstacles.push({ c, until: this.t + 30 });
    this.log(`A carton fell into ${r.id}'s path. Its safety field sees it; Droppey Mind replans if it stays.`, 'warn', r);
  }

  // ------------------------------------------------------------------ main step
  step_(dt) {
    this.t += dt;
    if (this.flags.stale > 0) { this.flags.stale -= dt; if (this.flags.stale <= 0) this.log('WMS events fresh again. Held work is re-checked.', 'ok'); }
    for (const o of this.obstacles) if (this.t > o.until && !o.gone) { o.gone = true; this.disposeCarton(o.c); if (o.aisle != null) { delete this.flags.blocked[o.aisle]; this.log(`Aisle A${o.aisle + 1} cleared by staff.`, 'ok'); } }
    this.obstacles = this.obstacles.filter(o => !o.gone);
    let scanCount = 0;
    for (const r of this.robots) {
      if (Math.abs(r.v) > 0.01 || (r.tasks[0] && r.tasks[0].type === 'drive') || r.state === 'follow') { this.scan(r, 72); scanCount++; }
      this.updateRobot(r, dt);
      this.telemetry(r, dt);
      if (r.state === 'idle' && !r.tasks.length && !r.job && r.link.up && !this.flags.estop && !r.charger) this.sendCharge(r);
      // a Droplet below the approved battery after its job is sent to charge
      if (r.state === 'charge' && r.batt >= 99.9) r.batt = 100;
      this.kpi.robotT += dt; if (r.state !== 'charge' && r.state !== 'idle') this.kpi.busyT += dt;
    }
    for (const p of this.people) { this.updatePerson(p, dt); if (p.role === 'picker') { this.kpi.pickerTime += dt; if (p.waiting) this.kpi.waitP += dt; } }
    for (const f of this.forks) this.updateForklift(f, dt);
    this.physics.timestep = dt;
    this.physics.step();
    this.restock();
  }

  // ------------------------------------------------------------------ render sync
  sync(dt, selected, sensor) {
    for (const c of this.cartons) if (c.body) { const p = c.body.translation(), q = c.body.rotation(); c.mesh.position.set(p.x, p.y, p.z); c.mesh.quaternion.set(q.x, q.y, q.z, q.w); }
    for (const r of this.robots) {
      const m = r.mesh, u = m.userData;
      m.position.set(r.x, 0, r.z); m.rotation.y = r.yaw;
      // suspension: pitch with acceleration, roll with cornering
      u.body.rotation.z = THREE.MathUtils.lerp(u.body.rotation.z, clamp(r.a * 0.012, -0.012, 0.012), Math.min(1, dt * 8));
      u.body.rotation.x = THREE.MathUtils.lerp(u.body.rotation.x, clamp(-r.v * r.w * 0.01, -0.01, 0.01), Math.min(1, dt * 8));
      const vl = r.v - r.w * DROPLET.track / 2, vr = r.v + r.w * DROPLET.track / 2;
      u.drive[0].rotation.z -= vr * dt / DROPLET.wheelR; u.drive[1].rotation.z -= vl * dt / DROPLET.wheelR;
      for (const c of u.casters) { const want = Math.abs(r.v) > 0.03 ? (r.v > 0 ? 0 : Math.PI) + clamp(-r.w * 0.8, -1.2, 1.2) : c.rotation.y; c.rotation.y += wrap(want - c.rotation.y) * Math.min(1, dt * 5); }
      const up = r.link.up;
      setDropletLook(m, up ? r.look : 'unknown', this.t);
      let lookX = 0; if (r.picker) { const p = r.picker; const a = wrap(yawTo(p.x - r.x, p.z - r.z) - r.yaw); lookX = clamp(-a, -1, 1); } else lookX = clamp(-r.w, -1, 1);
      u.face.update(dt, lookX);
      // link down: the shadow shows a ghost at the last known pose; the real body is not visible to the shadow
      m.visible = up; r.ghost.visible = !up;
      for (const c of r.load) c.mesh.visible = up;
      if (!up && r.ghostPose) { r.ghost.position.set(r.ghostPose.x, 0, r.ghostPose.z); r.ghost.rotation.y = r.ghostPose.yaw; }
      const sel = selected === r;
      u.fields.visible = (sel || sensor) && up;
      if (u.fields.visible) { const s = Math.abs(r.v); const pr = 0.4 + s * s / (2 * LIMITS.protective), inner = 0.9 + 0.8 * s; const F = u.fieldRings; const sc = r.docking ? 0.25 : 1; F.fProt.scale.setScalar((pr + DROPLET.L / 2) / 0.9 * sc); F.fillProt.scale.setScalar((pr + DROPLET.L / 2) / 0.9 * sc); F.fInner.scale.setScalar((inner + DROPLET.L / 2) / 1.3 * sc); F.fWarn.scale.setScalar((2.6 + DROPLET.L / 2) / 2.6 * sc); F.fProt.material.opacity = r.field === 'stop' ? 0.95 : 0.5; F.fillProt.material.opacity = r.field === 'stop' ? 0.25 : 0.06; }
    }
    // LiDAR returns for the selected Droplet (or all in sensor view)
    const viz = this.lidarViz; let n = 0; const pos = viz.geometry.attributes.position.array, col = viz.geometry.attributes.color.array;
    const list = sensor ? this.robots : (selected && selected.kind === 'droplet' ? [selected] : []);
    for (const r of list) {
      if (!r.link.up) continue;
      const L = r.lidar, N = L.length;
      for (let i = 0; i < N && n < viz.max; i++) { const d = L[i]; if (d > 8.5) continue; const a = r.yaw + (i / N) * TAU; pos[n * 3] = r.x + Math.cos(a) * d; pos[n * 3 + 1] = 0.245; pos[n * 3 + 2] = r.z - Math.sin(a) * d; const k = clamp(1 - d / 6, 0, 1); col[n * 3] = 1; col[n * 3 + 1] = 0.25 + 0.6 * (1 - k); col[n * 3 + 2] = 0.2 + 0.7 * (1 - k); n++; }
    }
    viz.geometry.setDrawRange(0, n); viz.geometry.attributes.position.needsUpdate = true; viz.geometry.attributes.color.needsUpdate = true;
    // planned path of the selected Droplet
    const r = selected && selected.kind === 'droplet' ? selected : null;
    if (r && r.path && r.link.up) { const pts = r.path.map(p => new THREE.Vector3(p[0], 0.03, p[1])); this.pathViz.geometry.setFromPoints(pts); this.pathViz.computeLineDistances(); this.pathViz.visible = true; } else this.pathViz.visible = false;
  }
  makeLidarViz() {
    const max = 6 * 72; const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    const m = new THREE.PointsMaterial({ size: 0.07, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending });
    const p = new THREE.Points(g, m); p.frustumCulled = false; p.max = max; p.renderOrder = 4; this.group.add(p); return p;
  }
}
