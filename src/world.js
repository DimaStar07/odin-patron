// Локация: затопленный подвал холодного хранения. Свет, пыль, объёмные лучи.

import * as THREE from 'three';
import { concreteMaterial, metalMaterial, paintedMaterial, glowSprite, stainTexture } from './textures.js';

export const ROOM = { w: 14, l: 44, h: 5.2 };
export const PLAYER_START = new THREE.Vector3(0, 1.62, 18.5);

function volumetricMaterial({ color = 0xffe6c0, intensity = 0.12, length = 6, radius = 2 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: intensity },
      uLength: { value: length },
      uRadius: { value: radius },
    },
    vertexShader: /* glsl */`
      varying vec3 vLocal;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vLocal = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uLength;
      uniform float uRadius;
      varying vec3 vLocal;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float axial = clamp(-vLocal.z / uLength, 0.0, 1.0);
        float radial = clamp(length(vLocal.xy) / uRadius, 0.0, 1.0);
        float a = pow(1.0 - axial, 1.7);
        a *= 1.0 - radial * radial * 0.92;
        a *= pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.1);
        a *= uIntensity;
        if (a < 0.001) discard;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: true,
  });
}

function signTexture({ w = 512, h = 256, text, sub, color = '#8d1f14' }) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(h * 0.34)}px "Arial Narrow", Arial, sans-serif`;
  ctx.fillText(text, w / 2, h * (sub ? 0.42 : 0.5));
  if (sub) {
    ctx.font = `${Math.round(h * 0.14)}px Arial, sans-serif`;
    ctx.fillText(sub, w / 2, h * 0.72);
  }
  // облупить краску
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] > 0 && Math.random() < 0.42) d[i + 3] = Math.random() * 90;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function buildWorld(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05060a);
  scene.fog = new THREE.FogExp2(0x04050a, 0.052);

  const colliders = [];
  const root = new THREE.Group();
  scene.add(root);

  // ---------- окружение для отражений ----------
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(
    new THREE.BoxGeometry(30, 16, 60),
    new THREE.MeshBasicMaterial({ color: 0x0a0d12, side: THREE.BackSide })
  ));
  const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 0.85, 0.72) });
  for (const [x, z, len] of [[-3, 8, 7], [3, -6, 7], [0, -18, 6]]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.8, len), stripMat);
    strip.position.set(x, 7.8, z);
    strip.rotation.x = Math.PI / 2;
    envScene.add(strip);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromScene(envScene, 0.06);
  scene.environment = envRT.texture;
  pmrem.dispose();

  // ---------- материалы ----------
  const floorMat = concreteMaterial({ seed: 11, repeat: [4, 11], base: [0.30, 0.295, 0.275], wet: true });
  const wallMat = concreteMaterial({ seed: 23, repeat: [2, 7], base: [0.315, 0.305, 0.285] });
  const metalBase = metalMaterial({ seed: 5, repeat: [2, 2], size: 256 });
  const paintBase = paintedMaterial({ seed: 9, base: [0.15, 0.26, 0.24], size: 256 });

  const ceilMat = wallMat.clone(); ceilMat.color.setHex(0x7c7c84);
  const columnMat = wallMat.clone();
  const metalDark = metalBase.clone(); metalDark.color.setHex(0x7e838c);
  const rustMat = metalBase.clone(); rustMat.color.setHex(0xffc9a2);
  const paintYellow = paintBase.clone(); paintYellow.color.setHex(0xffd07a);

  const M = {
    floor: floorMat,
    wall: wallMat,
    ceil: ceilMat,
    column: columnMat,
    metal: metalBase,
    metalDark,
    paint: paintBase,
    paintYellow,
    rust: rustMat,
  };

  const geoBox = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const add = (mesh, cast = true, receive = true) => {
    mesh.castShadow = cast; mesh.receiveShadow = receive; root.add(mesh); return mesh;
  };

  // ---------- оболочка ----------
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.l), M.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.l), M.ceil);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = ROOM.h;
  ceil.receiveShadow = true;
  root.add(ceil);

  const wallGeoLong = new THREE.PlaneGeometry(ROOM.l, ROOM.h);
  const left = new THREE.Mesh(wallGeoLong, M.wall);
  left.rotation.y = Math.PI / 2;
  left.position.set(-ROOM.w / 2, ROOM.h / 2, 0);
  left.receiveShadow = true;
  root.add(left);

  const right = new THREE.Mesh(wallGeoLong, M.wall);
  right.rotation.y = -Math.PI / 2;
  right.position.set(ROOM.w / 2, ROOM.h / 2, 0);
  right.receiveShadow = true;
  root.add(right);

  const wallGeoShort = new THREE.PlaneGeometry(ROOM.w, ROOM.h);
  const farWall = new THREE.Mesh(wallGeoShort, M.wall);
  farWall.position.set(0, ROOM.h / 2, -ROOM.l / 2);
  farWall.receiveShadow = true;
  root.add(farWall);

  const nearWall = new THREE.Mesh(wallGeoShort, M.wall);
  nearWall.rotation.y = Math.PI;
  nearWall.position.set(0, ROOM.h / 2, ROOM.l / 2);
  nearWall.receiveShadow = true;
  root.add(nearWall);

  // плинтус по стенам
  for (const side of [-1, 1]) {
    const skirt = add(new THREE.Mesh(geoBox(0.18, 0.34, ROOM.l), M.paintYellow), false, true);
    skirt.position.set(side * (ROOM.w / 2 - 0.09), 0.17, 0);
  }

  // ---------- колонны ----------
  const columnGeo = geoBox(0.72, ROOM.h, 0.72);
  for (const x of [-5.1, 5.1]) {
    for (const z of [-15, -6.5, 2, 10.5]) {
      const col = add(new THREE.Mesh(columnGeo, M.column));
      col.position.set(x, ROOM.h / 2, z);
      colliders.push({ x, z, hw: 0.42, hd: 0.42 });
      // ржавая капитель
      const cap = add(new THREE.Mesh(geoBox(0.9, 0.18, 0.9), M.rust), false, true);
      cap.position.set(x, ROOM.h - 0.1, z);
      const base = add(new THREE.Mesh(geoBox(0.9, 0.22, 0.9), M.metalDark), false, true);
      base.position.set(x, 0.11, z);
    }
  }

  // ---------- потолочные балки ----------
  for (let z = -20; z <= 20; z += 4.5) {
    const beam = add(new THREE.Mesh(geoBox(ROOM.w, 0.26, 0.34), M.metalDark), true, true);
    beam.position.set(0, ROOM.h - 0.15, z);
  }

  // ---------- трубы ----------
  const pipeGeo = new THREE.CylinderGeometry(0.11, 0.11, ROOM.l, 14, 1, true);
  const pipeBig = new THREE.CylinderGeometry(0.19, 0.19, ROOM.l, 16, 1, true);
  for (const [x, y, geo] of [[-6.35, 3.5, pipeGeo], [-6.15, 3.86, pipeBig], [6.4, 3.2, pipeGeo], [6.15, 3.62, pipeGeo]]) {
    const pipe = add(new THREE.Mesh(geo, M.rust), true, true);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(x, y, 0);
  }
  // хомуты
  for (let z = -18; z <= 18; z += 6) {
    for (const x of [-6.28, 6.28]) {
      const clamp = add(new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.03, 6, 12, Math.PI), M.metal), false, true);
      clamp.rotation.y = Math.PI / 2;
      clamp.position.set(x, 3.35, z);
    }
  }

  // ---------- ящики и бочки ----------
  const crateGeo = geoBox(1.05, 1.05, 1.05);
  const crateSpots = [
    [-4.2, 14.2, 0], [-4.2, 13.1, 1.05], [-3.05, 14.2, 0],
    [4.3, 6.4, 0], [4.3, 5.3, 0], [4.3, 6.4, 1.05],
    [-4.6, -3.6, 0], [-4.6, -4.7, 0],
    [3.4, -13.5, 0], [3.4, -12.4, 0],
    [-3.9, -18.2, 0], [-2.8, -18.2, 0],
  ];
  for (const [x, z, y] of crateSpots) {
    const crate = add(new THREE.Mesh(crateGeo, Math.random() > 0.5 ? M.paint : M.rust));
    crate.position.set(x, 0.53 + y, z);
    crate.rotation.y = (Math.random() - 0.5) * 0.35;
    colliders.push({ x, z, hw: 0.6, hd: 0.6 });
  }

  const barrelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.88, 18, 1);
  const barrelSpots = [[-5.6, 9.4], [-5.6, 8.2], [5.5, -9.5], [5.6, -10.7], [-2.2, -20.4], [1.9, 16.7]];
  for (const [x, z] of barrelSpots) {
    const b = add(new THREE.Mesh(barrelGeo, M.paintYellow));
    b.position.set(x, 0.44, z);
    b.rotation.y = Math.random() * 3;
    colliders.push({ x, z, hw: 0.38, hd: 0.38 });
    const ring = add(new THREE.Mesh(new THREE.TorusGeometry(0.335, 0.022, 6, 20), M.metalDark), false, true);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(x, 0.66, z);
  }

  // ---------- цепи ----------
  for (const [x, z, len] of [[-5.9, 0.5, 2.2], [5.9, 12.5, 3.1], [-5.9, -9, 1.7]]) {
    const chain = add(new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, len, 6), M.metalDark), true, false);
    chain.position.set(x, ROOM.h - len / 2 - 0.3, z);
    const hook = add(new THREE.Mesh(new THREE.TorusGeometry(0.10, 0.02, 6, 12, Math.PI * 1.4), M.metalDark), true, false);
    hook.position.set(x, ROOM.h - len - 0.3, z);
  }

  // ---------- разметка и лужи ----------
  const lineMat = new THREE.MeshStandardMaterial({ color: 0x8a7a2a, roughness: 0.85, metalness: 0.0, transparent: true, opacity: 0.55 });
  for (const x of [-2.6, 2.6]) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.12, ROOM.l - 3), lineMat);
    line.rotation.x = -Math.PI / 2;
    line.position.set(x, 0.006, 0);
    line.receiveShadow = true;
    root.add(line);
  }

  const puddleMat = new THREE.MeshStandardMaterial({
    map: stainTexture(256, 7), transparent: true, roughness: 0.05, metalness: 0.15,
    envMapIntensity: 1.4, depthWrite: false, color: 0x8b95a2, opacity: 0.6,
  });
  for (const [x, z, s] of [[-1.4, 9, 4.2], [2.2, 1.5, 5.5], [-2.8, -7.5, 3.6], [1.1, -16, 4.8], [0.2, 15.4, 2.8]]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(s, s * 0.85), puddleMat);
    p.rotation.x = -Math.PI / 2;
    p.rotation.z = Math.random() * 3;
    p.position.set(x, 0.004, z);
    root.add(p);
  }

  // ---------- мусор ----------
  const debrisGeo = new THREE.BoxGeometry(1, 1, 1);
  const debrisMat = M.rust;
  const debris = new THREE.InstancedMesh(debrisGeo, debrisMat, 90);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 90; i++) {
    dummy.position.set((Math.random() - 0.5) * 12.6, 0.02 + Math.random() * 0.03, (Math.random() - 0.5) * 42);
    dummy.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    const s = 0.045 + Math.random() * 0.16;
    dummy.scale.set(s * (1 + Math.random()), s * 0.35, s * (1 + Math.random()));
    dummy.updateMatrix();
    debris.setMatrixAt(i, dummy.matrix);
  }
  debris.castShadow = false;
  debris.receiveShadow = true;
  root.add(debris);

  // ---------- дверь в конце ----------
  const doorFrame = add(new THREE.Mesh(geoBox(2.6, 3.0, 0.16), M.metalDark), true, true);
  doorFrame.position.set(0, 1.5, -ROOM.l / 2 + 0.09);
  const door = add(new THREE.Mesh(geoBox(2.2, 2.6, 0.1), M.paint), true, true);
  door.position.set(0, 1.3, -ROOM.l / 2 + 0.2);
  const handle = add(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.5, 10), M.metal), false, true);
  handle.rotation.z = Math.PI / 2;
  handle.position.set(0.55, 1.25, -ROOM.l / 2 + 0.28);
  colliders.push({ x: 0, z: -ROOM.l / 2 + 0.4, hw: 1.4, hd: 0.5 });

  // трафарет на дальней стене
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(2.4, 1.2),
    new THREE.MeshBasicMaterial({
      map: signTexture({ text: 'ВЫХОДА НЕТ', sub: 'СЕКТОР 4 · ХОЛОД', color: '#7d1a10' }),
      transparent: true, opacity: 0.75, depthWrite: false,
    })
  );
  sign.position.set(0, 3.9, -ROOM.l / 2 + 0.02);
  root.add(sign);

  // ---------- освещение ----------
  const hemi = new THREE.HemisphereLight(0x2b3846, 0x08090c, 0.95);
  scene.add(hemi);

  const tubes = [];
  const fixtures = [
    { z: 12.0, on: false },
    { z: 2.0, on: true, flicker: true },
    { z: -8.5, on: true, flicker: false, dim: 0.55 },
    { z: -19.0, on: false },
  ];

  for (const f of fixtures) {
    const body = add(new THREE.Mesh(geoBox(0.22, 0.1, 2.5), M.metalDark), true, false);
    body.position.set(0, ROOM.h - 0.32, f.z);
    const diffuserMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0, 0, 0) });
    const diffuser = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 2.35), diffuserMat);
    diffuser.position.set(0, ROOM.h - 0.385, f.z);
    root.add(diffuser);

    let spot = null;
    let cone = null;
    if (f.on) {
      const intensity = f.dim ? 95 : 210;
      spot = new THREE.SpotLight(0xdfe7ff, intensity, 18, 1.02, 0.95, 1.35);
      spot.position.set(0, ROOM.h - 0.42, f.z);
      spot.target.position.set(0, 0, f.z);
      spot.castShadow = false;
      scene.add(spot, spot.target);

      const coneGeo = new THREE.ConeGeometry(2.6, ROOM.h - 0.5, 28, 1, true);
      coneGeo.translate(0, -(ROOM.h - 0.5) / 2, 0);
      coneGeo.rotateX(Math.PI / 2);
      cone = new THREE.Mesh(coneGeo, volumetricMaterial({
        color: 0xcfe0ff, intensity: 0.085 * (f.dim ? 0.65 : 1), length: ROOM.h - 0.5, radius: 2.6,
      }));
      cone.position.set(0, ROOM.h - 0.42, f.z);
      cone.rotation.x = -Math.PI / 2;
      cone.renderOrder = 5;
      cone.userData.noHit = true;
      root.add(cone);
    }
    tubes.push({ ...f, spot, cone, diffuser, baseIntensity: f.dim ? 95 : 210, level: f.on ? 1 : 0, timer: 0, onNow: !!f.on });
  }

  // аварийная красная лампа над дверью
  const redMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0, 0, 0) });
  const redLamp = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), redMat);
  redLamp.position.set(0, 3.32, -ROOM.l / 2 + 0.25);
  root.add(redLamp);
  const redLight = new THREE.PointLight(0xff2a12, 6, 12, 2);
  redLight.position.copy(redLamp.position);
  scene.add(redLight);

  // ---------- пыль ----------
  const dustCount = 1700;
  const dustPos = new Float32Array(dustCount * 3);
  const dustSeed = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * (ROOM.w - 0.6);
    dustPos[i * 3 + 1] = Math.random() * (ROOM.h - 0.4);
    dustPos[i * 3 + 2] = (Math.random() - 0.5) * (ROOM.l - 1);
    dustSeed[i * 3] = Math.random() * 6.28;
    dustSeed[i * 3 + 1] = 0.04 + Math.random() * 0.09;
    dustSeed[i * 3 + 2] = 0.15 + Math.random() * 0.5;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    size: 0.022, map: glowSprite(), color: 0x93a7bd, transparent: true,
    opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);

  let time = 0;
  let redPhase = 0;
  let flickerRest = 2.5;

  function update(dt) {
    time += dt;

    // пыль: медленный подъём и покачивание
    const pos = dustGeo.attributes.position.array;
    for (let i = 0; i < dustCount; i++) {
      const i3 = i * 3;
      pos[i3 + 1] += dustSeed[i3 + 1] * dt;
      pos[i3] += Math.sin(time * dustSeed[i3 + 2] + dustSeed[i3]) * dt * 0.04;
      pos[i3 + 2] += Math.cos(time * dustSeed[i3 + 2] * 0.7 + dustSeed[i3]) * dt * 0.03;
      if (pos[i3 + 1] > ROOM.h - 0.2) pos[i3 + 1] = 0.1;
    }
    dustGeo.attributes.position.needsUpdate = true;

    // мерцание лампы
    for (const t of tubes) {
      if (!t.on || !t.flicker) {
        if (t.on) { t.level = 1; }
        continue;
      }
      flickerRest -= dt;
      t.timer -= dt;
      if (t.timer <= 0) {
        if (t.onNow && flickerRest <= 0) {
          t.onNow = false;
          t.timer = 0.04 + Math.random() * 0.28;
        } else {
          t.onNow = true;
          t.timer = Math.random() < 0.25 ? 20 : 0.6 + Math.random() * 4.5;
          if (Math.random() < 0.18) { t.timer = 0.03; }
          flickerRest = 0.3 + Math.random() * 1.5;
        }
      }
      const target = t.onNow ? 1 : 0.04;
      t.level += (target - t.level) * Math.min(1, dt * 26);
    }

    for (const t of tubes) {
      const lv = t.level;
      if (t.spot) t.spot.intensity = t.baseIntensity * lv;
      if (t.cone) t.cone.material.uniforms.uIntensity.value = (t.dim ? 0.055 : 0.085) * lv;
      if (t.diffuser) {
        const m = t.on ? 3.2 * lv : 0;
        t.diffuser.material.color.setRGB(m * 1.0, m * 0.94, m * 0.82);
      }
    }

    // мигающая красная лампа
    redPhase += dt;
    const blink = Math.pow(Math.max(0, Math.sin(redPhase * 1.35)), 6);
    redLight.intensity = 5 + blink * 14;
    redMat.color.setRGB(blink * 4.2, blink * 0.5, blink * 0.25);
  }

  const spawnPoints = [
    new THREE.Vector3(-4.2, 0, -19.5),
    new THREE.Vector3(3.6, 0, -20),
    new THREE.Vector3(0, 0, -17.5),
    new THREE.Vector3(-1.8, 0, -21),
    new THREE.Vector3(5.2, 0, -16),
    new THREE.Vector3(-5.3, 0, -15),
  ];

  return { scene, colliders, tubes, update, spawnPoints, root };
}
