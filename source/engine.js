// Renderer, cameras, post-processing, planar floor reflections, quality tiers.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';

export const LAYER_NO_REFLECT = 2;
export const LAYER_ROOF = 3;

export function pickQuality() {
  const q = new URLSearchParams(location.search).get('q');
  if (q) return q;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);
  if (mobile) return 'phone';
  const mem = navigator.deviceMemory || 8, cores = navigator.hardwareConcurrency || 8;
  return mem >= 8 && cores >= 8 ? 'ultra' : 'high';
}

export const TIERS = {
  ultra: { dpr: 2, shadow: 4096, ao: true, aoHalf: false, refl: 0.5, bloom: true, smaa: true, dof: true, shafts: true },
  high: { dpr: 1.5, shadow: 4096, ao: true, aoHalf: true, refl: 0.4, bloom: true, smaa: true, dof: true, shafts: true },
  phone: { dpr: 1.25, shadow: 2048, ao: true, aoHalf: true, refl: 0.3, bloom: true, smaa: false, dof: false, shafts: true },
  low: { dpr: 1, shadow: 1024, ao: false, aoHalf: true, refl: 0, bloom: false, smaa: false, dof: false, shafts: false }
};

// Grade: vignette, film grain, faint chromatic aberration at the edges, slight S-curve. Runs after OutputPass (display space).
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uVig: { value: 0.32 }, uGrain: { value: 0.035 }, uCA: { value: 0.0016 }, uRes: { value: new THREE.Vector2(1, 1) } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime,uVig,uGrain,uCA; uniform vec2 uRes; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
    void main(){
      vec2 d=vUv-0.5; float r2=dot(d,d);
      vec2 off=d*uCA*r2*4.0;
      vec3 c=vec3(texture2D(tDiffuse,vUv+off).r, texture2D(tDiffuse,vUv).g, texture2D(tDiffuse,vUv-off).b);
      c=mix(c, c*c*(3.0-2.0*c), 0.12);
      c*=1.0-uVig*smoothstep(0.08,0.62,r2*1.6);
      float g=h(vUv*uRes+fract(uTime*7.13)*91.7)-0.5;
      c+=g*uGrain*(1.0-c*0.6);
      gl_FragColor=vec4(c,1.0);
    }`
};

export class PlanarReflection {
  // Renders the scene mirrored in the floor (y=0) into a mip-mapped target the floor shader samples by roughness.
  constructor(renderer, scale) {
    this.renderer = renderer; this.scale = scale;
    this.cam = new THREE.PerspectiveCamera();
    this.cam.layers.enableAll(); this.cam.layers.disable(LAYER_NO_REFLECT); this.cam.layers.disable(3);
    this.rt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 0 });
    this.rt.texture.generateMipmaps = true;
    this.rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.textureMatrix = new THREE.Matrix4();
    this.uniforms = { tReflect: { value: this.rt.texture }, uReflMat: { value: this.textureMatrix }, uReflOn: { value: 1 }, uReflSize: { value: new THREE.Vector2(16, 16) } };
    this._p = new THREE.Plane(); this._q = new THREE.Vector4(); this._v = new THREE.Vector3();
  }
  setSize(w, h) {
    const s = this.scale; const W = Math.max(64, Math.floor(w * s)), H = Math.max(64, Math.floor(h * s));
    this.rt.setSize(W, H); this.uniforms.uReflSize.value.set(W, H);
  }
  render(scene, camera, hide) {
    const cam = this.cam, N = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(0, 0, 0);
    const cwp = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const rot = new THREE.Matrix4().extractRotation(camera.matrixWorld);
    const view = new THREE.Vector3().subVectors(P, cwp);
    if (view.dot(N) > 0) return; // camera below floor
    view.reflect(N).negate().add(P);
    const look = new THREE.Vector3(0, 0, -1).applyMatrix4(rot).add(cwp);
    const target = new THREE.Vector3().subVectors(P, look).reflect(N).negate().add(P);
    cam.position.copy(view);
    cam.up.set(0, 1, 0).applyMatrix4(rot).reflect(N);
    cam.lookAt(target);
    cam.far = camera.far; cam.near = camera.near;
    cam.updateMatrixWorld();
    cam.projectionMatrix.copy(camera.projectionMatrix);
    this.textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.textureMatrix.multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    // oblique near plane so nothing below the floor leaks in
    this._p.setFromNormalAndCoplanarPoint(N, P).applyMatrix4(cam.matrixWorldInverse);
    const clip = new THREE.Vector4(this._p.normal.x, this._p.normal.y, this._p.normal.z, this._p.constant);
    const pm = cam.projectionMatrix, q = this._q;
    q.x = (Math.sign(clip.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(clip.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1.0; q.w = (1.0 + pm.elements[10]) / pm.elements[14];
    clip.multiplyScalar(2.0 / clip.dot(q));
    pm.elements[2] = clip.x; pm.elements[6] = clip.y; pm.elements[10] = clip.z + 1.0 - 0.0; pm.elements[14] = clip.w;
    const r = this.renderer, prevRT = r.getRenderTarget(), prevShadow = r.shadowMap.autoUpdate;
    hide.forEach(o => o.visible = false);
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rt); r.clear(); r.render(scene, cam);
    r.setRenderTarget(prevRT); r.shadowMap.autoUpdate = prevShadow;
    hide.forEach(o => o.visible = true);
  }
}

// Patch a MeshStandardMaterial so it adds the planar reflection, blurred by roughness and stretched vertically like real wet-look concrete.
export function addReflection(mat, refl, strength = 1) {
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, refl.uniforms, { uReflStrength: { value: strength } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uReflMat; varying vec4 vReflUv;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvReflUv = uReflMat * modelMatrix * vec4( transformed, 1.0 );');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tReflect; uniform float uReflOn,uReflStrength; uniform vec2 uReflSize; varying vec4 vReflUv;')
      .replace('#include <opaque_fragment>', `
        if (uReflOn > 0.5) {
          vec2 ruv = vReflUv.xy / vReflUv.w;
          ruv += normal.xy * 0.012;
          float lod = clamp(roughnessFactor * 7.5 - 0.6, 0.0, 7.0);
          float st = (0.004 + roughnessFactor * 0.03);
          vec3 rc = vec3(0.0);
          rc += textureLod(tReflect, ruv, lod).rgb * 0.30;
          rc += textureLod(tReflect, ruv + vec2(0.0, st), lod).rgb * 0.2;
          rc += textureLod(tReflect, ruv - vec2(0.0, st), lod).rgb * 0.2;
          rc += textureLod(tReflect, ruv + vec2(0.0, st * 2.2), lod + 0.6).rgb * 0.15;
          rc += textureLod(tReflect, ruv - vec2(0.0, st * 2.2), lod + 0.6).rgb * 0.15;
          float NoV = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          float F = 0.04 + 0.96 * pow(1.0 - NoV, 5.0);
          float gloss = pow(1.0 - roughnessFactor, 1.6);
          outgoingLight += rc * F * gloss * uReflStrength * 2.2;
        }
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => 'planarRefl';
  return mat;
}

export function createEngine(container, tierName) {
  const tier = TIERS[tierName] || TIERS.high;
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, tier.dpr));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 400);
  camera.layers.enable(3);
  camera.position.set(-6, 22, 38);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.maxPolarAngle = 1.5; controls.minDistance = 1.2; controls.maxDistance = 120;
  controls.target.set(-2, 0, 0);

  const refl = new PlanarReflection(renderer, tier.refl || 0.3);
  if (!tier.refl) refl.uniforms.uReflOn.value = 0;

  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: tier.smaa ? 0 : 4 }));
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  let gtao = null;
  if (tier.ao) {
    gtao = new GTAOPass(scene, camera, 16, 16);
    gtao.output = GTAOPass.OUTPUT.Default;
    gtao.blendIntensity = 1.0;
    gtao.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.6, thickness: 1.2, scale: 1.0, samples: tierName === 'phone' ? 8 : 16, distanceFallOff: 1.0 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: tierName === 'phone' ? 8 : 16 });
    composer.addPass(gtao);
  }
  let bokeh = null;
  if (tier.dof) {
    bokeh = new BokehPass(scene, camera, { focus: 12, aperture: 0.0022, maxblur: 0.006 });
    bokeh.enabled = false;
    composer.addPass(bokeh);
  }
  let bloom = null;
  if (tier.bloom) {
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.55, 0.92);
    composer.addPass(bloom);
  }
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  let smaa = null;
  if (tier.smaa) { smaa = new SMAAPass(16, 16); composer.addPass(smaa); }

  function resize() {
    const w = container.clientWidth || innerWidth, h = container.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px';
    camera.aspect = w / h; camera.updateProjectionMatrix();
    const pr = renderer.getPixelRatio();
    composer.setPixelRatio(pr); composer.setSize(w, h);
    if (gtao && tier.aoHalf) gtao.setSize(Math.floor(w * pr * 0.5), Math.floor(h * pr * 0.5));
    refl.setSize(w * pr, h * pr);
    grade.uniforms.uRes.value.set(w * pr, h * pr);
  }
  addEventListener('resize', resize);
  resize();

  return { THREE, renderer, scene, camera, controls, composer, gtao, bloom, bokeh, grade, refl, tier, tierName, resize };
}
