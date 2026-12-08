import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createEngine, pickQuality, LAYER_NO_REFLECT, LAYER_ROOF } from './engine.js';
import { buildWorld, RACK, PACK, HALL } from './world.js';
import { AV } from './people.js';
import { Sim, LIMITS } from './sim.js';
import { makeDirector, CAPS } from './film.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);
const setLoad = (t, p) => { $('ldText').textContent = t; if (p != null) $('ldBar').style.width = Math.round(p * 100) + '%'; };

async function start() {
  const tierName = pickQuality();
  setLoad('Starting the physics engine…', 0.05);
  await RAPIER.init();
  const physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  physics.integrationParameters.numSolverIterations = 6;

  setLoad('Building the warehouse…', 0.15);
  const E = createEngine($('stage'), tierName);
  const manager = THREE.DefaultLoadingManager;
  let texDone = false; manager.onLoad = () => { texDone = true; };
  manager.onProgress = (u, a, b) => setLoad('Loading materials…', 0.15 + 0.45 * a / b);
  const W = buildWorld(E, RAPIER, physics, E.renderer.capabilities.getMaxAnisotropy());

  setLoad('Dressing the team…', 0.65);
  try { await AV.load('assets/worker.gltf', 'assets/motion.json'); } catch (e) { console.warn('avatars unavailable', e); }

  const ui = makeUI();
  const sim = new Sim(E, W, RAPIER, physics, { onEvent: e => ui.event(e) });
  window.__sim = sim; window.__E = E;

  // labels over Droplets and people
  const labels = new Map();
  const labelFor = (o) => { let el = labels.get(o); if (!el) { el = document.createElement('div'); el.className = 'tag ' + o.kind; el.onclick = () => select(o); $('tags').appendChild(el); labels.set(o, el); } return el; };

  // wait for textures, then capture the hall itself as image-based lighting (real bounce light and reflections)
  setLoad('Lighting the hall…', 0.8);
  await new Promise(res => { const t0 = performance.now(); const chk = () => (texDone || performance.now() - t0 > 12000) ? res() : setTimeout(chk, 100); chk(); });
  const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
  const cubeCam = new THREE.CubeCamera(0.3, 300, cubeRT); cubeCam.layers.enableAll(); cubeCam.layers.disable(LAYER_NO_REFLECT);
  const pmrem = new THREE.PMREMGenerator(E.renderer);
  const capture = () => {
    const hide = [...sim.group.children]; hide.forEach(o => o.visible = false);
    cubeCam.position.set(-2, 3.2, 0); E.scene.add(cubeCam);
    cubeCam.update(E.renderer, E.scene);
    E.scene.remove(cubeCam); hide.forEach(o => o.visible = true);
    const env = pmrem.fromCubemap(cubeRT.texture).texture;
    E.scene.environment = env; E.scene.environmentIntensity = 1.0;
  };
  E.renderer.shadowMap.needsUpdate = true;
  capture();

  // ------------------------------------------------------------------ selection and camera modes
  let selected = null, mode = 'overview', sensor = false, speed = 1, paused = false;
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let down = null;
  E.renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY, performance.now()]; });
  E.renderer.domElement.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6 || performance.now() - down[2] > 500) return;
    const r = E.renderer.domElement.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(ndc, E.camera);
    const objs = [...sim.robots.map(x => x.mesh), ...sim.robots.map(x => x.ghost), ...sim.people.map(x => x.mesh)];
    const hit = ray.intersectObjects(objs, true)[0];
    if (hit) { let o = hit.object; while (o && !o.userData.ref) o = o.parent; if (o) select(o.userData.ref); else if (hit.object) { const rb = sim.robots.find(r => r.ghost === hit.object || hit.object.parent === r.ghost); if (rb) select(rb); } }
    else select(null);
  });
  function select(o) {
    selected = o; ui.inspector(o); for (const [k, el] of labels) el.classList.toggle('sel', k === o);
    if (o && mode === 'overview') { E.controls.target.set(o.x, 0.5, o.z); }
  }
  const camState = { from: new THREE.Vector3(), to: new THREE.Vector3(), t: 0, dur: 0 };
  function setMode(m) {
    mode = m; ui.mode(m); E.controls.enabled = m !== 'cinematic';
    if (E.bokeh) E.bokeh.enabled = m === 'cinematic';
    if (m === 'follow' && !selected) select(sim.robots.find(r => r.state === 'follow') || sim.robots[0]);
    if (m === 'overview') { E.camera.position.set(-4, 26, 40); E.controls.target.set(-2, 0, -1); }
    if (m === 'eye') { const z = RACK.aislesZ[2]; E.camera.position.set(RACK.x1 + 3.6, 1.65, z + 1.4); E.controls.target.set(RACK.x1 - 6, 1.2, z); }
    if (m === 'cinematic') { shot = -1; nextShot(); }
  }
  // cinematic shots: [name, fn(t) -> {pos, look, focus}]
  let shot = -1, shotT = 0;
  const shots = [
    () => { const r = sim.robots.find(x => x.state === 'follow') || sim.robots[0]; return t => ({ pos: new THREE.Vector3(r.x - 1.2 + t * 0.6, 0.55, r.z + 1.9), look: new THREE.Vector3(r.x, 0.6, r.z), f: 2.2 }); },
    () => { const r = sim.robots.find(x => x.state === 'follow') || sim.robots[1]; return t => ({ pos: new THREE.Vector3(r.x + 2.6, 1.15 + t * 0.2, r.z - 0.6 + t * 0.3), look: new THREE.Vector3(r.x, 1.0, r.z), f: 2.6 }); },
    () => { const s = W.stations[1]; return t => ({ pos: new THREE.Vector3(s.x - 4.2 + t * 1.2, 1.7, s.z + 4.6 - t * 0.6), look: new THREE.Vector3(s.x - 0.9, 0.8, s.z + 1.8), f: 4.5 }); },
    () => t => ({ pos: new THREE.Vector3(-30 + t * 14, 13 - t * 2, 20 - t * 4), look: new THREE.Vector3(-8 + t * 6, 0, -2), f: 25 }),
    () => { const z = RACK.aislesZ[2]; return t => ({ pos: new THREE.Vector3(RACK.x1 + 1.5 - t * 3, 0.45 + t * 0.4, z - 0.9), look: new THREE.Vector3(RACK.x0 + 6, 1.0, z), f: 6 }); },
    () => t => ({ pos: new THREE.Vector3(20 + t * 3, 2.2, -2 - t * 2), look: new THREE.Vector3(32, 1.6, -8), f: 10 }),
    () => { const r = sim.robots.find(x => Math.abs(x.v) > 0.3) || sim.robots[2]; return t => ({ pos: new THREE.Vector3(r.x + Math.cos(r.yaw) * 2.4 - Math.sin(r.yaw) * 0.8, 0.9, r.z - Math.sin(r.yaw) * 2.4 - Math.cos(r.yaw) * 0.8), look: new THREE.Vector3(r.x, 0.75, r.z), f: 2.5 }); }
  ];
  let shotFn = null;
  function nextShot() { shot = (shot + 1) % shots.length; shotT = 0; shotFn = shots[shot](); }

  // ------------------------------------------------------------------ UI wiring
  ui.bind({
    mode: setMode,
    sensor: () => { sensor = !sensor; return sensor; },
    pause: () => (paused = !paused),
    speed: s => { speed = s; },
    estop: () => { sim.estop(!sim.flags.estop); return sim.flags.estop; },
    link: () => { const r = sim.robots[1]; if (r.link.up) sim.dropLink(r); else sim.restoreLink(r); return !r.link.up; },
    block: () => sim.blockAisle(2),
    box: () => { const r = (selected && selected.kind === 'droplet' && selected.link.up) ? selected : sim.robots.filter(x => x.link.up).sort((a, b) => Math.abs(b.v) - Math.abs(a.v))[0]; select(r); sim.dropBox(r); if (mode !== 'cinematic') { E.controls.target.set(r.x, 0.5, r.z); } },
    stale: () => sim.setStale(18),
    close: () => select(null)
  });
  setMode(params.get('mode') || 'overview');
  if (params.get('sel')) select(sim.robots[+params.get('sel')]);
  if (params.get('sensor')) sensor = true;

  // ------------------------------------------------------------------ loop
  const clock = new THREE.Clock(); let acc = 0, uiT = 0, frames = 0, fpsT = 0, fps = 60;
  const warm = +(params.get('warm') || 0);
  for (let i = 0; i < warm * 60; i++) sim.step_(1 / 60);
  sim.sync(0.016, selected, sensor);
  $('loading').classList.add('done'); setTimeout(() => $('loading').remove(), 700);
  const v3 = new THREE.Vector3();
  function frame() {
    if (director) return;
    update(Math.min(clock.getDelta(), 0.1));
    requestAnimationFrame(frame);
  }
  let filmCam = null;
  function update(dt) {
    if (!paused) { acc += dt * speed; let n = 0; while (acc >= 1 / 60 && n < 10) { sim.step_(1 / 60); acc -= 1 / 60; n++; } if (n >= 10) acc = 0; }
    sim.sync(dt, selected, sensor);
    E.updateConveyor && E.updateConveyor(paused ? 0 : dt * speed);
    if (E.shaftMat) E.shaftMat.uniforms.uTime.value += dt;
    if (E.dustMat) E.dustMat.uniforms.uTime.value += dt;
    E.grade.uniforms.uTime.value += dt;
    // camera
    if (mode === 'follow' && selected) {
      const tx = selected.x, tz = selected.z, prev = E.controls.target.clone();
      E.controls.target.lerp(v3.set(tx, 0.6, tz), Math.min(1, dt * 4));
      E.camera.position.add(E.controls.target.clone().sub(prev));
    }
    if (filmCam) {
      E.camera.position.copy(filmCam.pos); E.controls.target.copy(filmCam.look); E.camera.lookAt(filmCam.look);
      if (E.camera.fov !== filmCam.fov) { E.camera.fov = filmCam.fov; E.camera.updateProjectionMatrix(); }
      if (E.bokeh) { E.bokeh.enabled = filmCam.focus < 12; E.bokeh.uniforms.focus.value = filmCam.focus; E.bokeh.uniforms.aperture.value = 0.0016; }
    } else if (mode === 'cinematic' && shotFn) {
      shotT += dt / 9; if (shotT >= 1) nextShot();
      const s = shotFn(Math.min(1, shotT)); const ease = 1 - Math.pow(1 - Math.min(1, dt * 2.5), 1);
      E.camera.position.lerp(s.pos, shotT < 0.02 ? 1 : ease); E.controls.target.lerp(s.look, shotT < 0.02 ? 1 : ease); E.camera.lookAt(E.controls.target);
      if (E.bokeh) E.bokeh.uniforms.focus.value = E.camera.position.distanceTo(E.controls.target);
    } else E.controls.update();
    // hide the wall the camera is behind, and the roof from above
    const cp = E.camera.position;
    if (cp.y > HALL.h - 1.2) E.camera.layers.disable(LAYER_ROOF); else E.camera.layers.enable(LAYER_ROOF);
    E.walls[0].visible = cp.x > HALL.x0; E.walls[1].visible = cp.z > HALL.z0; E.walls[2].visible = cp.z < HALL.z1; E.walls[3].visible = cp.x < HALL.x1;
    // render: planar reflection first, then the post-processed frame
    if (E.refl.uniforms.uReflOn.value) E.refl.render(E.scene, E.camera, [E.floor]);
    if (!window.__noRender) E.composer.render(dt);
    // labels and UI at 10 Hz
    uiT += dt; frames++; fpsT += dt; if (fpsT > 1) { fps = frames / fpsT; frames = 0; fpsT = 0; }
    positionTags();
    if (uiT > 0.1) { uiT = 0; ui.tick(sim, selected, fps, E.tierName); }
  }
  // ------------------------------------------------------------------ film mode (the video, and the in-site "Watch" button)
  const filmOn = !!params.get('film');
  let director = null, filmT = 0;
  const filmEl = $('film');
  function filmStart() {
    director = makeDirector(sim, W); filmT = 0; document.body.classList.add('filming'); select(null);
  }
  function filmFrame(dt) {
    const stepSim = () => { sim.step_(1 / 60); };
    const f = director && director.advance(dt, stepSim);
    if (!f) { filmCam = null; document.body.classList.remove('filming'); director = null; setMode('overview'); return false; }
    filmT += dt;
    const { sh, u, cam } = f;
    filmCam = { pos: cam.pos, look: cam.look, fov: sh.fov || 38, focus: cam.focus || 20 };
    sensor = !!sh.sensor;
    const subj = sh.subject ? sim.robots.find(r => r.id === sh.subject) : null;
    selected = sh.sensor ? subj : null;
    // overlay
    const fadeIn = Math.min(1, f.tIn / 0.45), fadeOut = Math.min(1, (sh.dur - f.tIn) / 0.35);
    const a = Math.max(0, Math.min(fadeIn, fadeOut));
    if (f.newShot) {
      let html = '';
      if (sh.cap) html += `<div class="fcap"><b>${esc(sh.cap.big)}</b><span>${esc(sh.cap.small)}</span></div>`;
      if (sh.results) html += `<div class="fres"><h2>Same floor. Same pick list.</h2>
        <div class="row"><div><small>Manual carts</small><b>145</b><span>picks / hour</span></div><i>→</i><div class="hi"><small>With Droplets</small><b>247</b><span>picks / hour</span></div></div>
        <p><em>+70%</em> picks per hour · <em>26%</em> less walking</p><small class="note">Measured in Droppey’s digital shadow. ${CAPS.simLabel}.</small></div>`;
      if (sh.end) html += `<div class="fend"><div class="logo">D.</div><b>Droppey</b><p>Secure, safety-first orchestration<br>for robots and people.</p><span>droppey.com</span></div>`;
      html += `<div class="fcard"></div>`;
      filmEl.innerHTML = html;
    }
    filmEl.style.setProperty('--a', a);
    filmEl.classList.toggle('dim', !!(sh.results || sh.end)); $('filmFrame').classList.toggle('hideb', !!sh.end);
    const card = filmEl.querySelector('.fcard');
    if (sh.card) { const e = sh.card(); if (e && card._t !== e.text) { card._t = e.text; card.innerHTML = `<small>DROPPEY MIND · ${esc(e.t)}</small><span>${esc(e.text)}</span>`; } card.classList.toggle('on', !!e && f.tIn > 0.8); }
    update(dt);
    return true;
  }
  window.__film = { start: filmStart, frame: dt => filmFrame(dt), get total() { return director ? director.total : 0; } };
  ui.onWatch(() => {
    filmStart(); let last = performance.now();
    const loop = () => { const now = performance.now(); const dt = Math.min(0.1, (now - last) / 1000); last = now; if (filmFrame(dt)) requestAnimationFrame(loop); else requestAnimationFrame(frame); };
    requestAnimationFrame(loop);
  });
  const proj = new THREE.Vector3();
  function positionTags() {
    const w = innerWidth, h = innerHeight;
    for (const o of [...sim.robots, ...sim.people.filter(p => p.role === 'picker')]) {
      const el = labelFor(o);
      const ghost = o.kind === 'droplet' && !o.link.up && o.ghostPose;
      proj.set(ghost ? o.ghostPose.x : o.x, o.kind === 'droplet' ? 1.62 : 2.05, ghost ? o.ghostPose.z : o.z).project(E.camera);
      const dist = E.camera.position.distanceTo(new THREE.Vector3(o.x, 1, o.z));
      const vis = proj.z < 1 && Math.abs(proj.x) < 1.05 && Math.abs(proj.y) < 1.05 && dist < 60 && mode !== 'cinematic';
      el.style.display = vis ? '' : 'none'; if (!vis) continue;
      el.style.transform = `translate(${(proj.x * 0.5 + 0.5) * w}px, ${(-proj.y * 0.5 + 0.5) * h}px) translate(-50%, -100%)`;
      el.style.opacity = dist > 40 ? 0.55 : 1;
      const txt = o.kind === 'droplet' ? `${o.id} · ${!o.link.up ? 'UNKNOWN' : o.mode === 'FOLLOW' && o.state === 'follow' ? 'FOLLOW' : stateShort(o)}` : `${o.id} · ${o.picks} picks`;
      if (el._t !== txt) { el._t = txt; el.textContent = txt; el.dataset.st = o.kind === 'droplet' ? (!o.link.up ? 'unknown' : o.look) : 'p'; }
    }
  }
  if (filmOn) { filmStart(); update(0.016); } else requestAnimationFrame(frame);
  window.DONE = true;
}

const ST = { idle: 'Idle', charge: 'Charging', tocharge: 'To charger', tojoin: 'To picker', wait: 'Waiting', follow: 'Following', handoff: 'To packing', unload: 'Unloading' };
function stateShort(r) { return ST[r.state] || r.state; }

// ------------------------------------------------------------------ UI
function makeUI() {
  const feed = $('feed'), insp = $('insp');
  let handlers = {};
  const fmtT = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  const api = {
    bind(h) {
      handlers = h;
      document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => h.mode(b.dataset.mode));
      $('bSensor').onclick = () => $('bSensor').classList.toggle('on', h.sensor());
      $('bPause').onclick = () => { const p = h.pause(); $('bPause').textContent = p ? 'Play' : 'Pause'; };
      document.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => { h.speed(+b.dataset.speed); document.querySelectorAll('[data-speed]').forEach(x => x.classList.toggle('on', x === b)); });
      $('bTests').onclick = () => $('tests').classList.toggle('hide');
      $('tEstop').onclick = () => { const on = h.estop(); $('tEstop').classList.toggle('on', on); $('tEstop').querySelector('b').textContent = on ? 'Release emergency stop' : 'Press emergency stop'; };
      $('tLink').onclick = () => { const on = h.link(); $('tLink').classList.toggle('on', on); $('tLink').querySelector('b').textContent = on ? 'Restore D-02 link' : 'Cut D-02 link'; };
      $('tBlock').onclick = () => { h.block(); $('tests').classList.add('hide'); };
      $('tBox').onclick = () => { h.box(); $('tests').classList.add('hide'); };
      $('tStale').onclick = () => { h.stale(); $('tests').classList.add('hide'); };
      $('bLog').onclick = () => document.body.classList.toggle('showlog');
      $('inspClose').onclick = () => h.close();
    },
    onWatch(fn) { const b = $('bWatch'); if (b) b.onclick = fn; },
    mode(m) { document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); document.body.dataset.mode = m; },
    event(e) {
      const d = document.createElement('div'); d.className = 'ev ' + e.cls;
      d.innerHTML = `<time>${e.t}</time><span>${esc(e.text)}</span>`;
      feed.prepend(d); while (feed.children.length > 60) feed.lastChild.remove();
    },
    inspector(o) { api.sel = o; insp.parentElement.classList.toggle('hide', !o); api.renderInsp(o); },
    renderInsp(o) {
      if (!o) return;
      if (o.kind === 'droplet') {
        const j = o.job, up = o.link.up;
        const fieldTxt = { clear: 'clear', warn: 'warning: slowing', slow: 'inner warning: crawl 0.3 m/s', stop: 'protective: stopped', estop: 'E-stop: stopped' }[o.field] || o.field;
        const steps = ['Requested', 'Permission', 'Command sent', 'Acknowledged', 'Executing', 'Arrived', 'Proof', 'Closed'];
        insp.innerHTML = `
          <div class="ih"><span class="dot2" data-st="${up ? o.look : 'unknown'}"></span><b>${o.id}</b><span class="mono mute">Droplet · Pro</span></div>
          <div class="kv">
            <span>State</span><span>${up ? esc(stateShort(o)) + (o.waitNote ? ' · ' + esc(o.waitNote) : '') : '<em class="warn">UNKNOWN (no link)</em>'}</span>
            <span>Mode</span><span>${o.state === 'follow' ? 'FOLLOW' : 'AUTO'}</span>
            <span>Speed</span><span class="mono">${up ? Math.abs(o.v).toFixed(2) + ' m/s' : '—'}</span>
            <span>Safety field</span><span class="f-${o.field}">${up ? fieldTxt : '—'}</span>
            <span>Battery</span><span class="mono ${o.batt < LIMITS.battMin ? 'bad' : ''}">${o.batt.toFixed(1)}%</span>
            <span>Load</span><span class="mono">${o.load.length ? o.load.length + ' cartons · ' + o.loadKg.toFixed(0) + ' kg' : 'empty'}</span>
            <span>Link</span><span class="mono">${up ? Math.round(o.link.lat) + ' ms · 10 Hz' : 'down ' + fmtT(window.__sim.t - o.link.downAt)}</span>
            <span>Odometer</span><span class="mono">${o.odo.toFixed(0)} m</span>
          </div>
          ${j ? `<div class="job"><div class="jh"><b class="mono">${j.id}</b> <span class="mute">${j.kind}</span> <span class="res ${j.result || ''}">${j.result || 'pending'}</span></div>
            <p class="why">${esc(j.why || '')}</p>
            <ol class="steps">${steps.map(s => { const d = j.steps.find(x => x[0] === s); return `<li class="${d ? 'done' : ''}"><i></i><span>${s}</span><time>${d ? d[1] : ''}</time></li>`; }).join('')}</ol>
            ${j.proof ? `<p class="proof">Proof: ${esc(j.proof)}</p>` : ''}</div>` : `<p class="mute small">No open job. Last proof-closed jobs appear in the feed.</p>`}`;
      } else {
        insp.innerHTML = `<div class="ih"><span class="dot2" data-st="p"></span><b>${o.id}</b><span class="mono mute">${o.role === 'picker' ? 'Picker' : 'Packer'}</span></div>
          <div class="kv"><span>Task</span><span>${o.role === 'picker' ? (o.waiting ? 'Waiting for a Droplet' : o.holding ? 'Carrying a pick' : o.animMode === 'reach' ? 'Picking' : 'Walking to next location') : (o.queue ? 'Unloading a Droplet' : 'Packing')}</span>
          ${o.role === 'picker' ? `<span>Aisle</span><span>A${o.aisle + 1}</span><span>Picks</span><span class="mono">${o.picks}</span><span>This batch</span><span class="mono">${o.batchDone || 0}/${o.batch.length || 6}</span>` : ''}
          <span>Walked</span><span class="mono">${o.walked.toFixed(0)} m</span><span>Waiting</span><span class="mono">${fmtT(o.waitT)}</span></div>`;
      }
    },
    tick(sim, sel, fps, tier) {
      $('clock').textContent = sim.now().slice(0, 5);
      const k = sim.kpi, hrs = Math.max(sim.t / 3600, 1e-6);
      const up = sim.robots.filter(r => r.link.up).length;
      const lat = k.latency.length ? k.latency.reduce((a, b) => a + b, 0) / k.latency.length : 0;
      const busy = sim.robots.filter(r => !['charge', 'idle'].includes(r.state)).length;
      const pph = sim.t > 60 ? (k.picks / hrs / 3) : null;
      $('kpis').innerHTML = [
        [k.picks, 'picks'], [pph ? pph.toFixed(0) : '…', 'picks / h / picker'], [k.proof, 'jobs closed with proof'], [k.held + k.denied, 'held or denied'],
        [`${busy}/${sim.robots.length}`, 'Droplets working'], [k.stops, 'safety stops'], [`${up}/${sim.robots.length} · ${Math.round(lat)} ms`, 'link · latency']
      ].map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join('');
      $('fps').textContent = `${Math.round(fps)} fps · ${tier}`;
      if (api.sel) api.renderInsp(api.sel);
      $('estopBanner').classList.toggle('hide', !sim.flags.estop);
    }
  };
  return api;
}

start().catch(e => { console.error(e); setLoad('Could not start: ' + e.message); });
