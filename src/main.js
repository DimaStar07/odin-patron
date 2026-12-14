import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

import { buildWorld, ROOM, PLAYER_START } from './world.js';
import { Watcher } from './enemy.js';
import { Audio3D } from './audio.js';
import { glowSprite, setMaxAnisotropy } from './textures.js';

const CFG = {
  targetKills: 7,
  pickupRadius: 2.7,
  pickupTime: 1.4,
  sensitivity: 0.0021,
  walkSpeed: 2.45,
  sprintSpeed: 4.5,
  eyeHeight: 1.62,
};

const $ = (id) => document.getElementById(id);
const ui = {
  boot: $('boot'), hud: $('hud'), title: $('title'), pause: $('pause'),
  dead: $('dead'), win: $('win'), threat: $('threat'),
  killsNum: $('killsNum'), killsMax: $('killsMax'),
  batFill: $('batFill'), chamberDot: $('chamberDot'),
  prompt: $('prompt'), promptFill: $('promptFill'), promptTxt: $('prompt').querySelector('.txt'),
  marker: $('marker'), mDist: $('mDist'), hint: $('hint'),
  deadLine: $('deadLine'), winStats: $('winStats'),
};

const canvas = $('c');
const audio = new Audio3D();

let renderer, composer, gradePass, bloomPass;
let scene, world, camera, colliders;
let flashLight, flashCone, flashGlow;
let gun, muzzleFlash, muzzleLight;
let bulletMesh, bulletGlow, bulletPoint = null;
let clock;

const player = {
  pos: PLAYER_START.clone(),
  vel: new THREE.Vector3(),
  yaw: 0,
  pitch: -0.03,
  battery: 1,
  stamina: 1,
  flashOn: true,
  loaded: true,
  bob: 0,
  roll: 0,
  shake: 0,
  recoil: 0,
  swayX: 0,
  swayY: 0,
  moving: false,
  sprinting: false,
  holdBreath: false,
  eHeld: false,
  holdT: 0,
};

const enemies = [];
const state = {
  mode: 'boot', // boot | title | playing | paused | dead | win
  kills: 0,
  shots: 0,
  hits: 0,
  spawnTimer: 0,
  time: 0,
  threat: 0,
  proximity: 0,
  hintTimer: 0,
  reloadAnim: 0,
  flashPulse: 0,
};

const keys = new Set();

// ------------------------------------------------------------------ инициализация

function init() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());

  world = buildWorld(renderer);
  scene = world.scene;
  colliders = world.colliders;

  camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.04, 140);
  camera.rotation.order = 'YXZ';
  camera.position.copy(player.pos);
  scene.add(camera);

  buildFlashlight();
  buildGun();
  buildBulletMesh();
  buildPost();

  clock = new THREE.Clock();
  bindEvents();

  // отладочный доступ: тесты и скриншоты
  window.__game = {
    get renderer() { return renderer; },
    get scene() { return scene; },
    get camera() { return camera; },
    get state() { return state; },
    get player() { return player; },
    get enemies() { return enemies; },
    get world() { return world; },
    get composer() { return composer; },
    get bloom() { return bloomPass; },
    get flash() { return flashLight; },
    get bulletPoint() { return bulletPoint; },
    get ui() { return ui; },
    startRun, spawnEnemy, shoot, pickupBullet, setMode: (m) => { state.mode = m; },

    /** Прогон логики без ожидания кадров (в троттлящей вкладке). */
    step(seconds = 1, dt = 0.05) {
      const n = Math.max(1, Math.round(seconds / dt));
      for (let i = 0; i < n; i++) update(dt, clock.elapsedTime + i * dt);
      return n;
    },

    // один кадр -> файл на сервере (обход троттлинга вкладки)
    async capture(name = 'shot') {
      renderer.setAnimationLoop(null);
      composer.render();
      const url = canvas.toDataURL('image/jpeg', 0.86);
      await fetch('/capture?name=' + encodeURIComponent(name), { method: 'POST', body: url });
      renderer.setAnimationLoop(tick);
      return url.length;
    },
    // честный замер кадра: ждём GPU через gl.finish
    bench(frames = 8) {
      renderer.setAnimationLoop(null);
      const gl = renderer.getContext();
      for (let i = 0; i < 2; i++) composer.render();
      gl.finish();
      const t0 = performance.now();
      for (let i = 0; i < frames; i++) { composer.render(); gl.finish(); }
      const ms = +((performance.now() - t0) / frames).toFixed(1);
      renderer.setAnimationLoop(tick);
      return ms;
    },
  };

  ui.killsMax.textContent = String(CFG.targetKills);
  ui.boot.style.opacity = '0';
  setTimeout(() => ui.boot.classList.add('hidden'), 500);
  state.mode = 'title';

  renderer.setAnimationLoop(tick);
}

function buildPost() {
  composer = new EffectComposer(renderer);
  composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  composer.setSize(window.innerWidth, window.innerHeight);

  composer.addPass(new RenderPass(scene, camera));

  bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.62, 0.72, 0.82);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  gradePass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uVignette: { value: 0.78 },
      uGrain: { value: 0.055 },
      uChroma: { value: 1.0 },
      uThreat: { value: 0 },
      uRes: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform float uVignette;
      uniform float uGrain;
      uniform float uChroma;
      uniform float uThreat;
      uniform vec2 uRes;
      varying vec2 vUv;

      void main() {
        vec2 uv = vUv;
        vec2 c = uv - 0.5;
        float r2 = dot(c, c);

        float ca = (0.0011 + r2 * 0.0075) * uChroma;
        vec3 col;
        col.r = texture2D(tDiffuse, uv + c * ca).r;
        col.g = texture2D(tDiffuse, uv).g;
        col.b = texture2D(tDiffuse, uv - c * ca).b;

        float l = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, col * vec3(0.84, 0.97, 1.14), (1.0 - l) * 0.55);
        col = mix(col, col * vec3(1.10, 1.02, 0.90), l * 0.5);
        col = mix(vec3(l), col, 1.08);

        float vig = smoothstep(1.05, 0.30, length(c * vec2(1.0, 1.06)));
        col *= mix(1.0, vig, uVignette);

        float n = fract(sin(dot(uv * uRes + uTime * 137.13, vec2(12.9898, 78.233))) * 43758.5453);
        col += (n - 0.5) * uGrain;

        float edge = 1.0 - vig;
        col.r += uThreat * edge * 0.42;
        col.g *= 1.0 - uThreat * edge * 0.42;
        col.b *= 1.0 - uThreat * edge * 0.5;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  composer.addPass(gradePass);
  composer.addPass(new SMAAPass(window.innerWidth, window.innerHeight));
}

function buildFlashlight() {
  flashLight = new THREE.SpotLight(0xfff1d6, 88, 38, 0.42, 0.72, 1.45);
  flashLight.position.set(-0.19, -0.19, -0.50);
  flashLight.castShadow = true;
  flashLight.shadow.mapSize.set(1024, 1024);
  flashLight.shadow.camera.near = 0.2;
  flashLight.shadow.camera.far = 42;
  flashLight.shadow.bias = -0.0012;
  flashLight.shadow.normalBias = 0.035;
  flashLight.target.position.set(-0.16, -1.05, -7.5);
  camera.add(flashLight);
  camera.add(flashLight.target);

  const len = 11;
  const radius = len * Math.tan(0.42);
  const geo = new THREE.ConeGeometry(radius, len, 32, 1, true);
  geo.translate(0, -len / 2, 0);
  geo.rotateX(Math.PI / 2);

  flashCone = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xd8e4ff) },
      uIntensity: { value: 0.02 },
      uLength: { value: len },
      uRadius: { value: radius },
    },
    vertexShader: /* glsl */`
      varying vec3 vLocal; varying vec3 vN; varying vec3 vV;
      void main() {
        vLocal = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uIntensity; uniform float uLength; uniform float uRadius;
      varying vec3 vLocal; varying vec3 vN; varying vec3 vV;
      void main() {
        float axial = clamp(-vLocal.z / uLength, 0.0, 1.0);
        float radial = clamp(length(vLocal.xy) / uRadius, 0.0, 1.0);
        float a = pow(1.0 - axial, 2.4);
        a *= 1.0 - radial * radial * 0.9;
        a *= smoothstep(0.0, 0.35, axial);          // не светим себе в объектив
        a *= pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        a *= uIntensity;
        if (a < 0.002) discard;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  flashCone.position.set(-0.19, -0.19, -0.50);
  flashCone.renderOrder = 4;
  flashCone.frustumCulled = false;
  camera.add(flashCone);

  flashGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowSprite('rgba(255,236,200,1)'),
    color: 0xfff0d0,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
    opacity: 0.32,
  }));
  flashGlow.scale.set(0.05, 0.05, 0.05);
  flashGlow.position.set(-0.19, -0.19, -0.52);
  flashGlow.visible = false;
  camera.add(flashGlow);

  // фонарь в левой руке
  const torch = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1c1e22, metalness: 0.8, roughness: 0.55, envMapIntensity: 0.3 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x0d0e11, metalness: 0.05, roughness: 0.95, envMapIntensity: 0.15 });
  const bodyGeo = new THREE.CylinderGeometry(0.021, 0.023, 0.15, 14);
  bodyGeo.rotateX(Math.PI / 2);
  torch.add(new THREE.Mesh(bodyGeo, bodyMat));
  const headGeo = new THREE.CylinderGeometry(0.030, 0.022, 0.07, 18);
  headGeo.rotateX(Math.PI / 2);
  const head = new THREE.Mesh(headGeo, bodyMat);
  head.position.z = -0.105;
  torch.add(head);
  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(0.023, 18),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.35, 1.05) })
  );
  lens.position.z = -0.136;
  lens.rotation.y = Math.PI;
  torch.add(lens);
  const handGeo = new THREE.SphereGeometry(0.038, 12, 10);
  const hand = new THREE.Mesh(handGeo, gloveMat);
  hand.scale.set(0.95, 1.2, 1.1);
  hand.position.set(0.005, -0.012, 0.03);
  hand.visible = false;
  torch.add(hand);
  const armGeo = new THREE.CylinderGeometry(0.052, 0.070, 0.32, 12);
  const arm = new THREE.Mesh(armGeo, gloveMat);
  arm.position.set(0.035, -0.12, 0.17);
  arm.rotation.set(1.18, 0, 0.20);
  arm.visible = false;
  torch.add(arm);

  torch.position.set(-0.335, -0.335, -0.55);
  torch.rotation.set(0.02, -0.24, 0.06);
  torch.scale.setScalar(0.92);
  torch.traverse((o) => { o.layers.set(1); o.castShadow = false; o.receiveShadow = false; });
  torch.visible = false;
  camera.add(torch);
}

function buildGun() {
  gun = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0x22252a, metalness: 0.5, roughness: 0.5, envMapIntensity: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x212429, metalness: 0.5, roughness: 0.6, envMapIntensity: 0.45 });
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x161310, metalness: 0.08, roughness: 0.78, envMapIntensity: 0.2 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x0d0e11, metalness: 0.05, roughness: 0.95, envMapIntensity: 0.15 });

  const add = (mesh, x, y, z) => { mesh.position.set(x, y, z); gun.add(mesh); return mesh; };

  const grip = add(new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.105, 0.050), gripMat), 0, -0.062, 0.030);
  grip.rotation.x = -0.24;

  const frame = add(new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.062, 0.118), steel), 0, 0.004, -0.018);

  const drumGeo = new THREE.CylinderGeometry(0.041, 0.041, 0.054, 18);
  drumGeo.rotateX(Math.PI / 2);
  const drum = add(new THREE.Mesh(drumGeo, dark), 0, 0.0, -0.053);

  const barrelGeo = new THREE.CylinderGeometry(0.0145, 0.0145, 0.21, 14);
  barrelGeo.rotateX(Math.PI / 2);
  const barrel = add(new THREE.Mesh(barrelGeo, steel), 0, 0.024, -0.165);

  const shroud = add(new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.008, 0.10), dark), 0, 0.034, -0.148);

  // прицельные
  add(new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.010, 0.010), dark), 0, 0.037, -0.262);
  const rear = add(new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.008, 0.009), dark), 0, 0.036, -0.098);

  // спусковая скоба и курок
  const guard = add(new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.005, 6, 14, Math.PI), steel), 0, -0.028, 0.002);
  guard.rotation.set(Math.PI / 2, 0, Math.PI);
  add(new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.028, 0.011), steel), 0, 0.014, 0.052);

  // рука
  const hand = add(new THREE.Mesh(new THREE.SphereGeometry(0.043, 12, 10), gloveMat), 0.0, -0.072, 0.045);
  hand.scale.set(0.95, 1.15, 1.05);
  const sleeve = add(new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 0.34, 12), gloveMat), 0.03, -0.20, 0.14);
  sleeve.rotation.set(1.15, 0, -0.28);
  hand.visible = false;
  sleeve.visible = false;

  muzzleLight = new THREE.PointLight(0xffb060, 0, 12, 2);
  muzzleLight.position.set(0, 0.021, -0.27);
  gun.add(muzzleLight);

  muzzleFlash = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowSprite('rgba(255,240,205,1)'),
    color: 0xffd9a0,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
  }));
  muzzleFlash.scale.set(0.34, 0.34, 0.34);
  muzzleFlash.position.set(0, 0.021, -0.27);
  muzzleFlash.visible = false;
  gun.add(muzzleFlash);

  gun.position.set(0.30, -0.305, -0.60);
  gun.rotation.set(0.06, 0.22, 0);
  gun.scale.setScalar(0.55);
  gun.traverse((o) => { o.layers.set(1); o.castShadow = false; o.receiveShadow = false; });
  camera.add(gun);
  camera.layers.enable(1);

  // оружие живёт в отдельном слое — фонарь его не пересвечивает
  const viewLight = new THREE.PointLight(0xfff0d8, 1.15, 3.0, 2);
  viewLight.position.set(0.16, 0.20, -0.42);
  viewLight.layers.set(1);
  camera.add(viewLight);

  const rimLight = new THREE.PointLight(0x9fc4ff, 0.4, 2.6, 2);
  rimLight.position.set(-0.32, 0.14, 0.05);
  rimLight.layers.set(1);
  camera.add(rimLight);
}

function buildBulletMesh() {
  bulletMesh = new THREE.Group();

  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.018, 10, 8),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.7, 0.7) })
  );
  bulletMesh.add(core);

  bulletGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowSprite('rgba(255,196,120,1)'),
    color: 0xffc074,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
    opacity: 0.85,
  }));
  bulletGlow.scale.set(0.5, 0.5, 0.5);
  bulletMesh.add(bulletGlow);

  bulletMesh.visible = false;
  scene.add(bulletMesh);
}

// ------------------------------------------------------------------ события

function lockPointer() {
  try {
    const p = canvas.requestPointerLock();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (e) { /* браузер может отказать */ }
}

function bindEvents() {
  window.addEventListener('resize', onResize);

  $('startBtn').addEventListener('click', () => startRun());
  $('retryBtn').addEventListener('click', () => startRun());
  $('againBtn').addEventListener('click', () => startRun());
  $('resumeBtn').addEventListener('click', () => resume());
  ui.pause.addEventListener('click', (e) => { if (e.target === ui.pause) resume(); });

  canvas.addEventListener('click', () => {
    if (state.mode === 'playing' && !document.pointerLockElement) lockPointer();
  });

  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && state.mode === 'playing') pause();
  });

  document.addEventListener('mousemove', (e) => {
    if (state.mode !== 'playing' || !document.pointerLockElement) return;
    const s = CFG.sensitivity * (player.holdBreath ? 0.85 : 1);
    player.yaw -= e.movementX * s;
    player.pitch -= e.movementY * s;
    player.pitch = Math.max(-1.35, Math.min(1.35, player.pitch));
    player.swayX += e.movementX * 0.00035;
    player.swayY += e.movementY * 0.00035;
  });

  document.addEventListener('mousedown', (e) => {
    if (state.mode !== 'playing') return;
    if (e.button === 0) shoot();
    if (e.button === 2) player.holdBreath = true;
  });
  document.addEventListener('mouseup', (e) => {
    if (e.button === 2) player.holdBreath = false;
  });
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyF' && state.mode === 'playing') toggleFlash();
    if (e.code === 'KeyE') player.eHeld = true;
    if (e.code === 'Escape' && state.mode === 'playing') document.exitPointerLock();
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space'].includes(e.code)) keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
    if (e.code === 'KeyE') { player.eHeld = false; player.holdT = 0; }
  });
  window.addEventListener('blur', () => { keys.clear(); player.holdBreath = false; player.eHeld = false; });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.mode === 'playing') document.exitPointerLock();
  });
}

function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  gradePass.uniforms.uRes.value.set(w, h);
}

// ------------------------------------------------------------------ управление светом и оружием

function toggleFlash() {
  if (player.battery <= 0.02) {
    audio.dryClick();
    hint('ФОНАРЬ СЕЛ. ЖДИТЕ.', 1600);
    return;
  }
  player.flashOn = !player.flashOn;
  audio.noise({ dur: 0.04, type: 'bandpass', freq: 2200, q: 3, gain: 0.25, send: 0.15 });
}

// ------------------------------------------------------------------ выстрел

function shoot() {
  if (state.mode !== 'playing') return;
  if (!player.loaded) {
    audio.dryClick();
    hint('ПУСТО. НАЙДИТЕ ПУЛЮ.', 1400);
    return;
  }

  player.loaded = false;
  state.shots++;
  const origin = camera.getWorldPosition(new THREE.Vector3());
  const dir = camera.getWorldDirection(new THREE.Vector3()).normalize();

  const result = castShot(origin, dir);

  // отдача
  player.recoil = 1;
  player.shake = 1;
  player.pitch += 0.045;
  player.yaw += (Math.random() - 0.5) * 0.012;
  muzzleLight.intensity = 90;
  muzzleFlash.visible = true;
  muzzleFlash.material.rotation = Math.random() * 6.28;
  state.flashPulse = 1;
  audio.gunshot();

  if (result.type === 'enemy') {
    state.hits++;
    result.enemy.kill();
    state.kills++;
    hint('ПУЛЯ ВНУТРИ. ИДИТЕ ЗА НЕЙ.', 2600);
    audio.enemyStep(0, 1.6);
  } else if (result.type === 'world') {
    hint('МИМО. ПУЛЯ В БЕТОНЕ.', 2200);
  }

  bulletPoint = result.point.clone();
  bulletMesh.position.copy(bulletPoint);
  bulletMesh.visible = true;

  updateChamber();
}

function castShot(origin, dir) {
  let best = null;
  for (const e of enemies) {
    if (!e.alive) continue;
    const base = e.group.position;
    const head = new THREE.Vector3(base.x, 1.76, base.z);
    const body = new THREE.Vector3(base.x, 1.05, base.z);
    const th = raySphere(origin, dir, head, 0.26);
    const tb = raySphere(origin, dir, body, 0.46);
    const t = Math.min(th > 0 ? th : Infinity, tb > 0 ? tb : Infinity);
    if (t < Infinity && (!best || t < best.t)) best = { t, enemy: e };
  }
  if (best) {
    return { type: 'enemy', enemy: best.enemy, point: origin.clone().addScaledVector(dir, best.t) };
  }

  const ray = new THREE.Raycaster(origin, dir, 0.05, 120);
  const hits = ray.intersectObject(world.root, true)
    .filter((h) => h.object.isMesh && !h.object.userData.noHit && h.object.visible && !(h.object.material && h.object.material.transparent && h.object.material.opacity < 0.35));
  if (hits.length) return { type: 'world', point: hits[0].point.clone() };
  return { type: 'none', point: origin.clone().addScaledVector(dir, 40) };
}

function raySphere(origin, dir, center, radius) {
  const ox = origin.x - center.x, oy = origin.y - center.y, oz = origin.z - center.z;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  const t0 = -b - sq;
  if (t0 > 0) return t0;
  const t1 = -b + sq;
  return t1 > 0 ? t1 : -1;
}

function pickupBullet() {
  player.loaded = true;
  bulletPoint = null;
  bulletMesh.visible = false;
  player.holdT = 0;
  state.reloadAnim = 1;
  audio.pickup();
  setTimeout(() => audio.cylinder(), 180);
  updateChamber();
  hint('ПАТРОН В БАРАБАНЕ.', 1800);
}

function updateChamber() {
  ui.chamberDot.classList.toggle('loaded', player.loaded);
}

// ------------------------------------------------------------------ игровой цикл

function startRun() {
  audio.init();
  audio.resume();

  // сброс
  for (const e of enemies) e.dispose(scene);
  enemies.length = 0;
  state.kills = 0;
  state.shots = 0;
  state.hits = 0;
  state.time = 0;
  state.spawnTimer = 0;
  state.threat = 0;
  state.reloadAnim = 0;
  player.pos.copy(PLAYER_START);
  player.vel.set(0, 0, 0);
  player.yaw = 0;
  player.pitch = -0.03;
  player.battery = 1;
  player.stamina = 1;
  player.flashOn = true;
  player.loaded = true;
  player.holdT = 0;
  player.shake = 0;
  player.recoil = 0;
  bulletPoint = null;
  bulletMesh.visible = false;
  updateChamber();

  ui.title.classList.add('hidden');
  ui.dead.classList.add('hidden');
  ui.win.classList.add('hidden');
  ui.pause.classList.add('hidden');
  ui.hud.classList.remove('hidden');
  ui.marker.classList.add('hidden');
  ui.prompt.classList.add('hidden');
  ui.hint.style.opacity = '0';

  state.mode = 'playing';
  lockPointer();
  hint('ОДИН ПАТРОН. СЕМЬ СМОТРИТЕЛЕЙ.', 3200);

  for (let i = 0; i < 2; i++) spawnEnemy();
  ui.killsNum.textContent = '0';
}

function resume() {
  ui.pause.classList.add('hidden');
  state.mode = 'playing';
  audio.resume();
  lockPointer();
}

function pause() {
  if (state.mode !== 'playing') return;
  state.mode = 'paused';
  ui.pause.classList.remove('hidden');
  keys.clear();
  player.holdBreath = false;
}

function die() {
  if (state.mode !== 'playing') return;
  state.mode = 'dead';
  audio.deathStinger();
  document.exitPointerLock();
  ui.hud.classList.add('hidden');
  const lines = [
    'Смотрители не торопятся. Они просто идут.',
    'Патрон остался в барабане. Вы — нет.',
    'Их было слышно всё это время.',
    'Кто-то заберёт пулю. Не вы.',
  ];
  ui.deadLine.textContent = lines[Math.floor(Math.random() * lines.length)];
  setTimeout(() => ui.dead.classList.remove('hidden'), 900);
  player.shake = 1.4;
}

function win() {
  state.mode = 'win';
  audio.winStinger();
  document.exitPointerLock();
  ui.hud.classList.add('hidden');
  const acc = state.shots ? Math.round((state.hits / state.shots) * 100) : 0;
  ui.winStats.innerHTML =
    `<div>ВРЕМЯ<b>${formatTime(state.time)}</b></div>` +
    `<div>ВЫСТРЕЛОВ<b>${state.shots}</b></div>` +
    `<div>ПОПАДАНИЙ<b>${acc}%</b></div>`;
  setTimeout(() => ui.win.classList.remove('hidden'), 900);
}

function formatTime(t) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function spawnEnemy() {
  const pts = world.spawnPoints;
  const p = pts[Math.floor(Math.random() * pts.length)].clone();
  p.x += (Math.random() - 0.5) * 1.8;
  p.z += (Math.random() - 0.5) * 1.6;
  const speed = Math.min(1.05, 0.6 + state.kills * 0.04 + Math.random() * 0.14);
  enemies.push(new Watcher(scene, p, speed));
}

function hint(text, ms = 2200) {
  ui.hint.textContent = text;
  ui.hint.style.opacity = '1';
  state.hintTimer = ms / 1000;
}

// ------------------------------------------------------------------ tick

function tick() {
  const dt = Math.min(0.05, clock.getDelta());
  update(dt, clock.elapsedTime);
  composer.render();
}

function update(dt, t) {
  if (state.mode === 'playing') {
    state.time += dt;
    updatePlayer(dt);
    updateEnemies(dt);
    updateBullet(dt);
    updateCombatFeedback(dt);
  } else if (state.mode === 'dead' && player.shake > 0.02) {
    player.shake *= 1 - Math.min(1, dt * 2.2);
  } else if (state.mode === 'title') {
    // живой фон на титульном экране: лёгкий дрейф и фонарь
    player.flashOn = true;
    player.battery = 1;
    player.yaw = Math.sin(t * 0.09) * 0.11;
    player.pitch = 0.035 + Math.sin(t * 0.062) * 0.02;
  }

  updateCamera(dt);
  updateWeapon(dt, t);
  updateFlashlight(dt, t);
  updateWorldTint(dt);
  world.update(dt);

  const lamp = world.tubes.find((x) => x.flicker && x.on);
  audio.update(dt, {
    proximity: state.mode === 'playing' ? state.proximity : 0,
    exertion: 1 - player.stamina,
    moving: state.mode === 'playing' && player.moving,
    sprint: player.sprinting,
    buzz: lamp ? lamp.level : 0,
    growlPan: (Math.random() - 0.5) * 0.8,
  });

  if (state.mode === 'playing') updateHud(dt);

  gradePass.uniforms.uTime.value = t;
  gradePass.uniforms.uThreat.value = state.threat;
}

function updatePlayer(dt) {
  const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const r = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const wantSprint = (keys.has('ShiftLeft') || keys.has('ShiftRight')) && f > 0 && player.stamina > 0.06;

  player.sprinting = wantSprint;
  const speed = wantSprint ? CFG.sprintSpeed : CFG.walkSpeed;

  const forward = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const wish = new THREE.Vector3().addScaledVector(forward, f).addScaledVector(right, r);
  const moving = wish.lengthSq() > 0.001;
  if (moving) wish.normalize().multiplyScalar(speed);

  player.vel.lerp(wish, 1 - Math.exp(-dt * (moving ? 13 : 9)));
  player.pos.addScaledVector(player.vel, dt);
  resolveCollisions(player.pos);

  player.moving = player.vel.length() > 0.35;

  // выносливость
  if (wantSprint && player.moving) {
    player.stamina = Math.max(0, player.stamina - dt * 0.26);
  } else {
    player.stamina = Math.min(1, player.stamina + dt * (player.moving ? 0.12 : 0.22));
  }

  // удержание дыхания
  if (player.holdBreath && player.stamina > 0.02) {
    player.stamina = Math.max(0, player.stamina - dt * 0.3);
  }

  // покачивание при ходьбе
  const sp = player.vel.length();
  player.bob += dt * (2.2 + sp * 1.25);
  player.roll += ((r * -0.022) - player.roll) * Math.min(1, dt * 5);

  // индикатор фонаря
  if (player.flashOn) {
    player.battery = Math.max(0, player.battery - dt * 0.032);
    if (player.battery <= 0) {
      player.flashOn = false;
      hint('ФОНАРЬ СЕЛ.', 1600);
    }
  } else {
    player.battery = Math.min(1, player.battery + dt * 0.028);
  }

  // забрать патрон
  if (bulletPoint && !player.loaded) {
    const d = bulletPoint.distanceTo(player.pos);
    if (d < CFG.pickupRadius) {
      if (player.eHeld) {
        player.holdT += dt;
        if (player.holdT >= CFG.pickupTime) pickupBullet();
      } else {
        player.holdT = Math.max(0, player.holdT - dt * 2);
      }
    } else {
      player.holdT = Math.max(0, player.holdT - dt * 2);
    }
  }
}

function resolveCollisions(p) {
  const r = 0.36;
  p.x = Math.max(-ROOM.w / 2 + 0.5, Math.min(ROOM.w / 2 - 0.5, p.x));
  p.z = Math.max(-ROOM.l / 2 + 0.75, Math.min(ROOM.l / 2 - 0.6, p.z));

  for (const c of colliders) {
    const dx = p.x - c.x;
    const dz = p.z - c.z;
    const px = c.hw + r - Math.abs(dx);
    const pz = c.hd + r - Math.abs(dz);
    if (px > 0 && pz > 0) {
      if (px < pz) p.x = c.x + Math.sign(dx || 1) * (c.hw + r);
      else p.z = c.z + Math.sign(dz || 1) * (c.hd + r);
    }
  }
}

function updateEnemies(dt) {
  let nearest = Infinity;
  let nearestPan = 0;

  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    const res = e.update(dt, player.pos, enemies);

    if (res.state === 'grab') {
      die();
      return;
    }
    if (res.state === 'gone') {
      e.dispose(scene);
      enemies.splice(i, 1);
      continue;
    }
    if (e.alive) {
      const d = e.group.position.distanceTo(player.pos);
      if (d < nearest) {
        nearest = d;
        const local = player.pos.clone().sub(e.group.position);
        nearestPan = Math.max(-1, Math.min(1, local.x * 0.12));
      }
      // тяжёлые шаги
      e.stepSoundT = (e.stepSoundT || 0) - dt;
      if (e.stepSoundT <= 0 && d < 26) {
        e.stepSoundT = 1.15 / Math.max(0.3, e.velocity.length() + 0.25);
        audio.enemyStep(nearestPan, Math.max(0.05, 1 - d / 26));
      }
    }
  }

  // близость
  const prox = Number.isFinite(nearest) ? Math.max(0, Math.min(1, 1 - (nearest - 1.6) / 11)) : 0;
  state.proximity = prox;

  // спавн
  const alive = enemies.filter((e) => e.alive).length;
  state.spawnTimer -= dt;
  const maxAlive = Math.min(3, 2 + Math.floor(state.kills / 3));
  if (state.spawnTimer <= 0 && alive < maxAlive && state.kills + alive < CFG.targetKills) {
    spawnEnemy();
    state.spawnTimer = 2.4;
  }

  if (state.kills >= CFG.targetKills) win();
}

function updateBullet(dt) {
  if (!bulletPoint || !bulletMesh.visible) return;
  const t = clock.elapsedTime;
  bulletGlow.scale.setScalar(0.42 + Math.sin(t * 3.4) * 0.08);
  bulletGlow.material.opacity = 0.6 + Math.sin(t * 2.1) * 0.2;
}

function updateCombatFeedback(dt) {
  state.threat += (Math.pow(state.proximity, 1.7) * 0.85 - state.threat) * Math.min(1, dt * 4);
  ui.threat.style.opacity = String(state.threat * 0.5);

  ui.killsNum.textContent = String(state.kills);

  if (state.hintTimer > 0) {
    state.hintTimer -= dt;
    if (state.hintTimer <= 0) ui.hint.style.opacity = '0';
  }
}

function updateCamera(dt) {
  const sp = player.vel.length();
  const bobY = Math.sin(player.bob * 2) * 0.018 * Math.min(1, sp / 3);
  const bobX = Math.cos(player.bob) * 0.012 * Math.min(1, sp / 3);

  player.shake = Math.max(0, player.shake - dt * 3.2);
  const sh = player.shake * player.shake;
  const shX = (Math.random() - 0.5) * 0.016 * sh;
  const shY = (Math.random() - 0.5) * 0.016 * sh;

  const breathShake = Math.sin(clock.elapsedTime * 1.7) * 0.0012 * (1 + state.proximity * 3);

  camera.position.set(player.pos.x + bobX, CFG.eyeHeight + bobY, player.pos.z);
  camera.rotation.set(
    player.pitch + shY + breathShake,
    player.yaw + shX,
    player.roll + Math.sin(player.bob) * 0.006 + shX * 0.5
  );
}

function updateWeapon(dt, t) {
  if (!gun) return;

  player.swayX *= 1 - Math.min(1, dt * 6);
  player.swayY *= 1 - Math.min(1, dt * 6);

  const breath = Math.sin(t * 1.5) * 0.0022 + Math.sin(t * 0.71) * 0.0016;
  const swayScale = player.holdBreath ? 0.18 : 1;
  const bobAmt = Math.min(1, player.vel.length() / 3);

  player.recoil = Math.max(0, player.recoil - dt * 4.2);
  const rec = player.recoil * player.recoil;

  const baseX = 0.30;
  const baseY = -0.305;
  const baseZ = -0.60;

  const targetX = baseX + player.swayX * 0.6 * swayScale + Math.cos(player.bob) * 0.006 * bobAmt;
  const targetY = baseY + player.swayY * 0.6 * swayScale + Math.abs(Math.sin(player.bob)) * 0.008 * bobAmt + breath * 2.2 * swayScale;
  const targetZ = baseZ + rec * 0.075 - state.reloadAnim * 0.06;

  gun.position.x += (targetX - gun.position.x) * Math.min(1, dt * 14);
  gun.position.y += (targetY - gun.position.y) * Math.min(1, dt * 14);
  gun.position.z += (targetZ - gun.position.z) * Math.min(1, dt * 12);

  gun.rotation.x = 0.02 - rec * 0.42 - state.reloadAnim * 0.5;
  gun.rotation.y = 0.22 + player.swayX * 1.4 * swayScale;
  gun.rotation.z = -state.reloadAnim * 0.35;

  state.reloadAnim = Math.max(0, state.reloadAnim - dt * 2.4);

  if (muzzleLight.intensity > 0.4) {
    muzzleLight.intensity *= Math.pow(0.0002, dt);
    if (muzzleLight.intensity < 0.4) {
      muzzleLight.intensity = 0;
      muzzleFlash.visible = false;
    }
  }
  if (muzzleFlash.visible) {
    const s = 0.26 + Math.random() * 0.16;
    muzzleFlash.scale.set(s, s, s);
    muzzleFlash.material.opacity = Math.max(0, muzzleFlash.material.opacity - dt * 12);
  } else {
    muzzleFlash.material.opacity = 1;
  }
}

function updateFlashlight(dt, t) {
  let intensity = 0;
  let flick = 1;
  if (player.flashOn && player.battery > 0) {
    if (player.battery < 0.2) {
      const n = Math.sin(t * 37) * Math.sin(t * 13.3) * Math.sin(t * 5.7);
      flick = n > 0.25 ? 1 : 0.25 + Math.random() * 0.2;
    }
    intensity = 88 * (0.9 + 0.1 * Math.sin(t * 3.1)) * flick;
  }
  flashLight.intensity += (intensity - flashLight.intensity) * Math.min(1, dt * 22);
  flashCone.material.uniforms.uIntensity.value = 0.075 * (flashLight.intensity / 88);
  flashGlow.material.opacity = 0.18 + 0.35 * (flashLight.intensity / 88);

  // мигание лампы озвучиваем
}

function updateWorldTint(dt) {
  // «пульс» при опасности
}

function updateHud(dt) {
  ui.batFill.style.transform = `scaleX(${Math.max(0, player.battery)})`;
  ui.batFill.style.background = player.battery < 0.2
    ? 'linear-gradient(90deg, #7a2418, #c8462f)'
    : 'linear-gradient(90deg, #8a6a3c, #e0a05a)';

  // маркер пули
  if (bulletPoint && !player.loaded) {
    const v = bulletPoint.clone().project(camera);
    const dist = bulletPoint.distanceTo(player.pos);
    const onScreen = v.z < 1 && Math.abs(v.x) < 0.92 && Math.abs(v.y) < 0.9;
    if (dist < CFG.pickupRadius) {
      ui.marker.classList.add('hidden');
    } else {
      ui.marker.classList.remove('hidden');
      const angle = Math.atan2(v.x, v.y);
      ui.marker.style.transform = `rotate(${angle}rad)`;
      ui.marker.style.opacity = onScreen ? '0.32' : '1';
      ui.mDist.textContent = `${dist < 10 ? dist.toFixed(1) : Math.round(dist)} м`;
      ui.mDist.style.transform = `rotate(${-angle}rad)`;
    }
  } else {
    ui.marker.classList.add('hidden');
  }

  // подсказка про патрон
  if (bulletPoint && !player.loaded && bulletPoint.distanceTo(player.pos) < CFG.pickupRadius) {
    ui.prompt.classList.remove('hidden');
    ui.promptFill.style.transform = `scaleX(${Math.min(1, player.holdT / CFG.pickupTime)})`;
    ui.promptTxt.textContent = player.holdT > 0.02 ? 'ДОСТАВАЙТЕ…' : 'ЗАБРАТЬ ПАТРОН';
  } else {
    ui.prompt.classList.add('hidden');
  }
}

// ------------------------------------------------------------------ запуск

requestAnimationFrame(() => {
  setTimeout(() => {
    try {
      init();
    } catch (err) {
      console.error(err);
      ui.boot.innerHTML = `<span style="color:#c8462f">ОШИБКА: ${String(err && err.message || err)}</span>`;
    }
  }, 40);
});
