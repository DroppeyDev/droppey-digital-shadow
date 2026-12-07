// Realistic warehouse people: rigged avatar in workwear (hi-vis vest with reflective tape, work trousers, safety boots),
// motion-captured walk/idle clips blended by real ground speed, and bone aiming for picking, placing, scanning, driving.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const V3 = THREE.Vector3, Q = THREE.Quaternion;
export const AV = { ready: false };
const SKIN = [[0.97, 0.94, 0.92], [0.86, 0.76, 0.7], [0.68, 0.56, 0.5], [0.5, 0.4, 0.36], [0.38, 0.3, 0.27]];
const VEST = { yellow: 0xd8f01c, orange: 0xff6a13, lime: 0xb9e61e, blue: 0x2f6fd8 };
const PANTS = [0x16181b, 0x1b1d21, 0x121417, 0x202328];
const SHIRT = [0x1d5bd6, 0x1a55c9, 0x2163de, 0x1c58cf]; // royal-blue polos, as in the reference

function vestMaterial(base, vest, shirt, pants, skin) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0, normalMap: base.normalMap || null, envMapIntensity: 0.7 });
  m.onBeforeCompile = sh => {
    sh.uniforms.uVest = { value: new THREE.Color(vest) };
    sh.uniforms.uShirt = { value: new THREE.Color(shirt) };
    sh.uniforms.uHem = { value: new THREE.Color(pants) };
    sh.uniforms.uSkin = { value: new THREE.Color(skin[0] * 0.8, skin[1] * 0.62, skin[2] * 0.52) };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vBind;\nuniform vec3 uVest,uShirt,uHem,uSkin;\nfloat band(float y,float c,float w){return smoothstep(c-w-0.004,c-w,y)*(1.0-smoothstep(c+w,c+w+0.004,y));}')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `
        float ax=abs(vBind.x);
        float sleeve=smoothstep(0.175,0.19,ax);
        float hem=1.0-smoothstep(0.93,0.95,vBind.y);
        float tape=max(band(vBind.y,1.07,0.022),band(vBind.y,1.17,0.022));
        float strap=band(ax,0.095,0.018)*smoothstep(1.2,1.22,vBind.y);
        tape=max(tape,strap)*(1.0-sleeve)*(1.0-hem);
        vec3 c=mix(uVest,vec3(0.82,0.84,0.86),tape);
        float collar=smoothstep(1.42,1.45,vBind.y)*(1.0-smoothstep(0.1,0.125,ax));
        c=mix(c,uShirt,max(sleeve,collar));
        c=mix(c,uHem,hem*(1.0-sleeve));
        float bare=smoothstep(0.40,0.42,ax);
        c=mix(c,uSkin,bare);
        vec4 diffuseColor = vec4( c, opacity );`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor,0.3,tape);\nroughnessFactor = mix(roughnessFactor,0.55,smoothstep(0.40,0.42,abs(vBind.x)));')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uVest*0.08*(1.0-sleeve)*(1.0-hem)*(1.0-tape);');
  };
  m.customProgramCacheKey = () => 'vest';
  return m;
}
function tint(base, color, rough) {
  const m = base.clone(); m.map = null; m.color = new THREE.Color(color);
  if (rough != null) { m.roughness = rough; m.roughnessMap = null; m.metalnessMap = null; m.metalness = 0; }
  m.envMapIntensity = 0.6; return m;
}

AV.load = function (gltfUrl, clipUrl) {
  const L = new GLTFLoader();
  return Promise.all([new Promise((res, rej) => L.load(gltfUrl, res, undefined, rej)), fetch(clipUrl).then(r => r.json())]).then(([g, clips]) => {
    AV.src = g.scene;
    AV.src.traverse(o => { if (o.isMesh) { o.castShadow = /Body|Outfit|Skin/.test(o.material.name); o.receiveShadow = true; if (o.geometry) { o.geometry.computeBoundingSphere(); o.geometry.boundingSphere.radius = Math.max(o.geometry.boundingSphere.radius, 1.1); } } });
    AV.clips = {}; clips.forEach(c => AV.clips[c.name] = THREE.AnimationClip.parse(c));
    AV.mats = {}; AV.src.traverse(o => { if (o.isMesh) AV.mats[o.material.name] = o.material; });
    AV.cache = {}; AV.ready = true; return AV;
  });
};

function capMesh() {
  const g = new THREE.Group();
  const cm = new THREE.MeshStandardMaterial({ color: 0x1d2a44, roughness: 0.85 });
  const c = new THREE.Mesh(new THREE.SphereGeometry(0.108, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.5), cm); c.scale.set(1.0, 0.82, 1.12); c.rotation.x = -0.18; c.position.set(0, 1.752, 0.005); g.add(c);
  const br = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.008, 24, 1, false, -Math.PI / 2, Math.PI), cm); br.rotation.x = 0.12; br.position.set(0, 1.77, 0.1); g.add(br);
  const logo = new THREE.Mesh(new THREE.CircleGeometry(0.018, 16), new THREE.MeshStandardMaterial({ color: 0xd4141c, roughness: 0.4 })); logo.position.set(0, 1.8, 0.118); logo.rotation.x = -0.35; g.add(logo);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}

let made = 0;
// v: {vest, skin, pants, shirt, hair:'short'|'cap'|'shaved'|'none', hairCol, beard, scale, scanner}
AV.make = function (v = {}) {
  const root = new THREE.Group();
  const body = SkeletonUtils.clone(AV.src); root.add(body);
  body.rotation.y = Math.PI / 2; // avatar faces +Z; simulation faces +X
  const i = made++;
  v = Object.assign({ vest: 'yellow', skin: (i * 3) % 5, pants: i % 4, shirt: (i + 1) % 4, hair: i % 3 === 0 ? 'cap' : (i % 5 === 2 ? 'shaved' : 'short'), hairCol: [0x16110e, 0xb9b9b4, 0x2a1d14, 0x8d8c88, 0x111111][i % 5], beard: i % 4 === 1, scale: 0.95 + ((i * 7) % 5) * 0.025 }, v);
  const sk = SKIN[v.skin], key = JSON.stringify([v.vest, v.skin, v.pants, v.shirt, v.hair, v.hairCol]);
  let set = AV.cache[key];
  if (!set) {
    const skinT = c => {
      const m = AV.mats[c].clone(); m.color = new THREE.Color(sk[0], sk[1], sk[2]); m.envMapIntensity = 0.4; m.roughness = 0.6;
      if (c === 'Wolf3D_Body') { m.map = null; m.color = new THREE.Color(0.78 * sk[0], 0.6 * sk[1], 0.5 * sk[2]); }
      if (c === 'Wolf3D_Skin' && v.hair !== 'cap') {
        const hc = new THREE.Color(v.hairCol), amt = v.hair === 'none' ? 0.0 : (v.hair === 'shaved' ? 0.55 : 0.93);
        m.onBeforeCompile = sh => {
          sh.uniforms.uHair = { value: hc }; sh.uniforms.uAmt = { value: amt };
          sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBind;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;');
          sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vBind;\nuniform vec3 uHair;\nuniform float uAmt;')
            .replace('#include <map_fragment>', `#include <map_fragment>
              vec3 d=normalize(vBind-vec3(0.0,1.70,0.005));
              float t=0.16+0.52*max(d.z,0.0)-0.32*max(-d.z,0.0)+0.25*smoothstep(0.75,0.95,abs(d.x))*step(0.0,d.z);
              float n=fract(sin(dot(vBind.xz*900.0,vec2(12.9898,78.233)))*43758.5453);
              float hm=smoothstep(t-0.03,t+0.03,d.y)*uAmt*(0.9+0.1*n);
              diffuseColor.rgb=mix(diffuseColor.rgb,uHair,hm);`);
        };
        m.customProgramCacheKey = () => 'skinhair' + amt;
      }
      return m;
    };
    set = AV.cache[key] = {
      top: vestMaterial(AV.mats.Wolf3D_Outfit_Top, VEST[v.vest] ?? v.vest, SHIRT[v.shirt], PANTS[v.pants], sk),
      bottom: tint(AV.mats.Wolf3D_Outfit_Bottom, PANTS[v.pants], 0.85),
      foot: tint(AV.mats.Wolf3D_Outfit_Footwear, 0x1a1a1c, 0.55),
      skin: skinT('Wolf3D_Skin'), body: skinT('Wolf3D_Body'),
      beard: (() => { const m = AV.mats.Wolf3D_Beard.clone(); m.color = new THREE.Color(0.35, 0.3, 0.28); return m; })()
    };
  }
  const B = {};
  body.traverse(o => {
    if (o.isBone) B[o.name] = o;
    if (!o.isMesh) return;
    const n = o.material.name;
    if (n === 'Wolf3D_Headwear') o.visible = false;
    else if (n === 'Wolf3D_Outfit_Top') o.material = set.top;
    else if (n === 'Wolf3D_Outfit_Bottom') o.material = set.bottom;
    else if (n === 'Wolf3D_Outfit_Footwear') o.material = set.foot;
    else if (n === 'Wolf3D_Skin') o.material = set.skin;
    else if (n === 'Wolf3D_Body') o.material = set.body;
    else if (n === 'Wolf3D_Beard') { o.material = set.beard; o.visible = !!v.beard; }
  });
  body.updateMatrixWorld(true);
  if (v.hair === 'cap') { const h = capMesh(); body.add(h); body.updateMatrixWorld(true); B.Head.attach(h); }
  // hand-held scanner (left) and a slot for carried cartons (right)
  if (v.scanner) {
    const sc = new THREE.Group();
    sc.add(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.035, 0.15), new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.5 })));
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 0.06), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x8fc4ff, emissiveIntensity: 1.5 }));
    scr.rotation.x = -Math.PI / 2; scr.position.set(0, 0.019, -0.02); sc.add(scr);
    sc.position.set(-0.08, 0.95, 0.42); body.add(sc); body.updateMatrixWorld(true); B.LeftHand.attach(sc); sc.position.set(0.02, 0.09, 0.03);
  }
  // lanyard with ID badge on the chest
  {
    const bg = new THREE.Group();
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.006, 6, 24, Math.PI), new THREE.MeshStandardMaterial({ color: 0x1c4fb8, roughness: 0.7 }));
    strap.rotation.set(0, 0, Math.PI); strap.position.set(0, 1.4, 0.115); strap.scale.set(1, 1.5, 1); bg.add(strap);
    const card = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.075, 0.004), new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.3 }));
    card.position.set(0, 1.26, 0.135); bg.add(card);
    const photo = new THREE.Mesh(new THREE.PlaneGeometry(0.022, 0.026), new THREE.MeshStandardMaterial({ color: 0xd4141c })); photo.position.set(0, 1.272, 0.1375); bg.add(photo);
    body.add(bg); body.updateMatrixWorld(true); if (B.Spine2) B.Spine2.attach(bg);
  }
  if (v.tablet) {
    const tb = new THREE.Group();
    tb.add(new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.012, 0.25), new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.4 })));
    const sc = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.22), new THREE.MeshStandardMaterial({ color: 0, emissive: 0xbfd6ff, emissiveIntensity: 0.9 })); sc.rotation.x = -Math.PI / 2; sc.position.y = 0.007; tb.add(sc);
    tb.position.set(-0.1, 0.95, 0.4); body.add(tb); body.updateMatrixWorld(true); B.LeftHand.attach(tb); tb.position.set(0.0, 0.1, 0.06);
  }
  const hand = new THREE.Group(); body.add(hand); body.updateMatrixWorld(true); B.RightHand.attach(hand); hand.position.set(0, 0.13, 0.06);
  root.scale.setScalar(v.scale);
  const mixer = new THREE.AnimationMixer(body);
  const walk = mixer.clipAction(AV.clips.walk), idle = mixer.clipAction(AV.clips.idle);
  walk.play(); idle.play(); walk.setEffectiveWeight(0); idle.setEffectiveWeight(1); idle.time = Math.random() * 6; walk.time = Math.random();
  root.userData.av = { body, B, mixer, walk, idle, w: 0, hand };
  // soft contact shadow under the feet
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.75), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.005; blob.renderOrder = 1; root.add(blob);
  return root;
};

const _a = new V3(), _b = new V3(), _q = new Q(), _q2 = new Q(), _pq = new Q(), _rq = new Q();
function aim(av, boneName, childName, dir, w) {
  const b = av.B[boneName], c = av.B[childName]; if (!b || !c || w <= 0) return;
  av.body.getWorldQuaternion(_rq);
  b.getWorldPosition(_a); c.getWorldPosition(_b); _b.sub(_a).normalize();
  const t = dir.clone().normalize().applyQuaternion(_rq);
  _q.setFromUnitVectors(_b, t);
  b.getWorldQuaternion(_q2); _q2.premultiply(_q);
  b.parent.getWorldQuaternion(_pq); _q2.premultiply(_pq.invert());
  b.quaternion.slerp(_q2, w);
  b.updateMatrixWorld(true);
}
const D = (x, y, z) => new V3(x, y, z);
const POSES = {
  reach: [['Spine1', 'Spine2', D(0, 1, 0.22)], ['RightArm', 'RightForeArm', D(-0.15, -0.15, 1)], ['RightForeArm', 'RightHand', D(-0.05, 0.05, 1)]],
  reachLow: [['Spine1', 'Spine2', D(0, 1, 0.55)], ['RightArm', 'RightForeArm', D(-0.1, -0.7, 0.7)], ['RightForeArm', 'RightHand', D(0, -0.75, 0.6)], ['LeftArm', 'LeftForeArm', D(0.12, -0.7, 0.7)], ['LeftForeArm', 'LeftHand', D(0, -0.75, 0.6)]],
  carry: [['RightArm', 'RightForeArm', D(-0.2, -0.75, 0.6)], ['RightForeArm', 'RightHand', D(-0.15, 0.2, 1)], ['LeftArm', 'LeftForeArm', D(0.2, -0.75, 0.6)], ['LeftForeArm', 'LeftHand', D(0.15, 0.2, 1)]],
  place: [['Spine1', 'Spine2', D(0, 1, 0.6)], ['RightArm', 'RightForeArm', D(-0.15, -0.6, 0.8)], ['RightForeArm', 'RightHand', D(-0.1, -0.6, 0.8)], ['LeftArm', 'LeftForeArm', D(0.15, -0.6, 0.8)], ['LeftForeArm', 'LeftHand', D(0.1, -0.6, 0.8)]],
  work: [['Spine1', 'Spine2', D(0, 1, 0.25)], ['RightArm', 'RightForeArm', D(-0.2, -0.8, 0.45)], ['RightForeArm', 'RightHand', D(0.1, -0.35, 1)], ['LeftArm', 'LeftForeArm', D(0.2, -0.8, 0.45)], ['LeftForeArm', 'LeftHand', D(-0.1, -0.35, 1)]],
  drive: [['RightUpLeg', 'RightLeg', D(0.06, -0.05, 1)], ['RightLeg', 'RightFoot', D(0, -1, 0.15)], ['LeftUpLeg', 'LeftLeg', D(-0.06, -0.05, 1)], ['LeftLeg', 'LeftFoot', D(0, -1, 0.15)],
    ['RightArm', 'RightForeArm', D(-0.1, -0.6, 0.75)], ['RightForeArm', 'RightHand', D(0.1, 0.1, 1)], ['LeftArm', 'LeftForeArm', D(0.1, -0.6, 0.75)], ['LeftForeArm', 'LeftHand', D(-0.1, 0.1, 1)]],
  scan: [['LeftArm', 'LeftForeArm', D(0.1, -0.85, 0.35)], ['LeftForeArm', 'LeftHand', D(-0.25, 0.1, 1)]]
};
// mode: walk | idle | reach | reachLow | place | work | drive | carry ; k: pose strength 0..1 ; speed: ground speed m/s
AV.animate = function (root, mode, dt, k = 1, speed = 0) {
  const av = root.userData.av; if (!av) return;
  const moving = speed > 0.05;
  const target = moving ? Math.min(1, speed / 0.6) : 0;
  av.w += (target - av.w) * Math.min(1, dt * 8);
  av.walk.setEffectiveWeight(av.w); av.idle.setEffectiveWeight(1 - av.w);
  av.walk.timeScale = moving ? Math.max(0.35, speed / 1.3) : 0.6;
  av.mixer.update(dt);
  av.body.updateMatrixWorld(true);
  const apply = (name, w) => { for (const [b, c, d] of POSES[name]) aim(av, b, c, d, w); };
  av.body.getWorldQuaternion(_rq); const inv = _rq.clone().invert();
  for (const [u, f, sx] of [['LeftArm', 'LeftForeArm', 1], ['RightArm', 'RightForeArm', -1]]) {
    const b = av.B[u], c = av.B[f]; b.getWorldPosition(_a); c.getWorldPosition(_b); const cur = _b.sub(_a).normalize().applyQuaternion(inv);
    aim(av, u, f, new V3(sx * 0.16, -1, cur.z * 0.9), 0.85);
  }
  if (mode === 'drive') apply('drive', 1);
  else if (mode === 'carry') apply('carry', 0.9);
  else if (POSES[mode] && mode !== 'scan') apply(mode, Math.max(0, Math.min(1, k)));
  if (mode === 'walk' || mode === 'idle') apply('scan', moving ? 0.55 : 0.8);
};
