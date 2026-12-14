// «Смотрители» — то, что идёт к вам из темноты. Долго, ровно, без остановки.

import * as THREE from 'three';
import { rubberMaterial } from './textures.js';

const COAT = rubberMaterial({ base: [0.062, 0.064, 0.070] });
COAT.envMapIntensity = 0.06;

const TROUSER = rubberMaterial({ seed: 5, base: [0.030, 0.031, 0.034] });
TROUSER.envMapIntensity = 0.05;

const MASK = new THREE.MeshStandardMaterial({
  color: 0x101216, roughness: 0.62, metalness: 0.30, envMapIntensity: 0.12,
});
const GLOVE = new THREE.MeshStandardMaterial({
  color: 0x090a0c, roughness: 0.92, metalness: 0.05, envMapIntensity: 0.05,
});

function makeLens() {
  const m = new THREE.MeshStandardMaterial({
    color: 0x1a0b02, emissive: 0xff7a24, emissiveIntensity: 3.2, roughness: 0.3, metalness: 0.1,
  });
  const g = new THREE.CylinderGeometry(0.036, 0.036, 0.02, 14);
  g.rotateX(Math.PI / 2);
  return new THREE.Mesh(g, m);
}

/** Профиль пальто: до колен, узкое к плечам, чуть расклешённое внизу. */
function coatGeometry() {
  const pts = [
    new THREE.Vector2(0.258, 0.52),
    new THREE.Vector2(0.252, 0.72),
    new THREE.Vector2(0.238, 1.02),
    new THREE.Vector2(0.226, 1.24),
    new THREE.Vector2(0.214, 1.44),
    new THREE.Vector2(0.196, 1.58),
  ];
  const geo = new THREE.LatheGeometry(pts, 30);
  geo.computeVertexNormals();
  return geo;
}

export class Watcher {
  constructor(scene, position, speed) {
    this.speed = speed;
    this.baseSpeed = speed;
    this.alive = true;
    this.dying = false;
    this.dieT = 0;
    this.deadT = 0;
    this.grabbing = false;
    this.grabT = 0;
    this.stepPhase = Math.random() * 6.28;
    this.bob = 0;
    this.eyeFade = 1;

    const g = new THREE.Group();
    g.position.copy(position);
    g.position.y = 0;

    const coat = new THREE.Mesh(coatGeometry(), COAT);
    coat.castShadow = true;
    coat.receiveShadow = true;
    g.add(coat);

    // подол — закрывает открытый край lathe
    const hem = new THREE.Mesh(new THREE.TorusGeometry(0.256, 0.014, 6, 30), COAT);
    hem.rotation.x = Math.PI / 2;
    hem.position.y = 0.52;
    g.add(hem);

    // ноги
    this.legs = [];
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.105, 0.56, 0);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.042, 0.56, 10), TROUSER);
      leg.position.y = -0.27;
      leg.castShadow = true;
      hip.add(leg);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.072, 0.245), GLOVE);
      boot.position.set(0, -0.552, 0.045);
      boot.castShadow = true;
      hip.add(boot);
      g.add(hip);
      this.legs.push(hip);
    }

    // плечи
    const shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.255, 22, 14), COAT);
    shoulders.scale.set(1.22, 0.62, 0.80);
    shoulders.position.y = 1.565;
    shoulders.castShadow = true;
    g.add(shoulders);

    // шея
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.082, 0.13, 12), MASK);
    neck.position.y = 1.665;
    g.add(neck);

    // голова
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.152, 20, 16), MASK);
    head.scale.set(0.86, 1.18, 0.96);
    head.position.y = 1.845;
    head.castShadow = true;
    g.add(head);

    // две линзы противогаза
    this.lenses = [];
    for (const x of [-0.058, 0.058]) {
      const lens = makeLens();
      lens.position.set(x, 1.855, 0.132);
      g.add(lens);
      this.lenses.push(lens);
    }

    // фильтр
    const filter = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.09, 14), MASK);
    filter.rotation.x = Math.PI / 2;
    filter.position.set(0, 1.765, 0.132);
    g.add(filter);

    // шланг к плечу
    const hoseCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 1.66, 0.14),
      new THREE.Vector3(0.05, 1.56, 0.18),
      new THREE.Vector3(0.09, 1.48, 0.10),
      new THREE.Vector3(0.07, 1.46, -0.02),
    ]);
    const hose = new THREE.Mesh(new THREE.TubeGeometry(hoseCurve, 18, 0.022, 8, false), GLOVE);
    g.add(hose);

    // руки — висят вдоль тела, чуть вперёд
    this.arms = [];
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.295, 1.545, 0.02);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.060, 0.94, 10), COAT);
      arm.position.y = -0.47;
      arm.castShadow = true;
      pivot.add(arm);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), GLOVE);
      hand.position.y = -0.94;
      hand.scale.set(0.9, 1.35, 0.65);
      pivot.add(hand);
      pivot.rotation.x = 0.06;
      pivot.rotation.z = side * 0.05;
      g.add(pivot);
      this.arms.push(pivot);
    }

    // воротник
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.034, 8, 20), COAT);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 1.625;
    g.add(collar);

    // ремень
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.242, 0.016, 6, 24), GLOVE);
    belt.rotation.x = Math.PI / 2;
    belt.position.y = 1.06;
    belt.scale.set(1, 1, 1.05);
    g.add(belt);

    // лямка через грудь
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.80, 0.020), GLOVE);
    strap.position.set(0.055, 1.30, 0.205);
    strap.rotation.z = 0.30;
    strap.rotation.x = -0.14;
    g.add(strap);

    this.group = g;
    scene.add(g);

    // тёплый отблеск под маской
    this.breath = new THREE.PointLight(0xff5a18, 0.16, 1.1, 2);
    this.breath.position.set(0, 1.80, 0.15);
    g.add(this.breath);
    this.breathPhase = Math.random() * 6.28;

    this.velocity = new THREE.Vector3();
  }

  /** @param {number} dt @param {THREE.Vector3} playerPos @param {Watcher[]} others */
  update(dt, playerPos, others) {
    if (!this.alive) {
      this.dieT += dt;
      const k = Math.min(1, this.dieT / 0.75);
      const e = 1 - Math.pow(1 - k, 3);
      this.group.rotation.x = -e * 1.35;
      this.group.position.y = -e * 0.05;
      this.group.position.x += this.velocity.x * dt * (1 - e);
      this.group.position.z += this.velocity.z * dt * (1 - e);
      this.velocity.multiplyScalar(1 - Math.min(1, dt * 6));
      this.eyeFade = Math.max(0, 1 - k * 1.6);
      for (const l of this.lenses) l.material.emissiveIntensity = 3.2 * this.eyeFade;
      this.breath.intensity = 0.16 * this.eyeFade;
      this.deadT += dt;
      if (this.deadT > 1.2) {
        const s = Math.max(0.001, 1 - (this.deadT - 1.2) / 8);
        this.group.scale.setScalar(s);
      }
      return { state: this.deadT > 9.2 ? 'gone' : 'dead' };
    }

    const toP = new THREE.Vector3().subVectors(playerPos, this.group.position);
    toP.y = 0;
    const dist = toP.length();
    const dir = toP.clone().normalize();

    // расталкивание, чтобы не слипались в один силуэт
    const sep = new THREE.Vector3();
    for (const o of others) {
      if (o === this || !o.alive) continue;
      const d = new THREE.Vector3().subVectors(this.group.position, o.group.position);
      d.y = 0;
      const len = d.length();
      if (len < 1.3 && len > 0.001) sep.addScaledVector(d.normalize(), (1.3 - len) * 0.7);
    }

    const speed = this.grabbing ? 0 : this.speed;
    this.velocity.lerp(new THREE.Vector3().addVectors(dir.multiplyScalar(speed), sep), Math.min(1, dt * 2.2));
    this.group.position.addScaledVector(this.velocity, dt);
    this.group.position.y = 0;

    // поворот к игроку
    const targetYaw = Math.atan2(dir.x, dir.z);
    let dy = targetYaw - this.group.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    this.group.rotation.y += dy * Math.min(1, dt * 2.6);

    // походка-скольжение
    const sp = this.velocity.length();
    this.stepPhase += dt * (1.6 + sp * 2.4);
    this.bob = Math.sin(this.stepPhase * 2) * 0.022 * (0.4 + sp);
    this.group.position.y = this.bob;
    this.group.rotation.z = Math.sin(this.stepPhase) * 0.018 * (0.3 + sp);
    this.group.rotation.x = -0.02 + Math.sin(this.stepPhase * 2) * 0.012;

    for (let i = 0; i < this.arms.length; i++) {
      const side = i === 0 ? -1 : 1;
      this.arms[i].rotation.x = 0.06 + Math.sin(this.stepPhase * 2 + side) * 0.12 * (0.3 + sp);
    }
    for (let i = 0; i < this.legs.length; i++) {
      const ph = this.stepPhase * 2 + (i === 0 ? 0 : Math.PI);
      this.legs[i].rotation.x = Math.sin(ph) * 0.34 * Math.min(1, sp * 1.8);
    }

    this.breathPhase += dt * (1.1 + Math.random() * 0.02);
    this.breath.intensity = 0.10 + Math.pow(Math.max(0, Math.sin(this.breathPhase * 1.6)), 3) * 0.22;

    // захват
    if (!this.grabbing && dist < 1.35) {
      this.grabbing = true;
      this.grabT = 0;
    }
    if (this.grabbing) {
      this.grabT += dt;
      this.speed = 0;
      this.group.rotation.x = -0.55;
      for (const a of this.arms) a.rotation.x = -1.15;
      if (this.grabT > 0.55) return { state: 'grab' };
      return { state: 'grabbing' };
    }

    return { state: 'walk', dist };
  }

  kill() {
    if (!this.alive) return;
    this.alive = false;
    this.dieT = 0;
    this.grabbing = false;
    this.group.rotation.x = 0;
  }

  /** Точка, где лежит пуля. */
  bulletPoint() {
    const p = this.group.position.clone();
    p.y = 0.06;
    return p;
  }

  dispose(scene) {
    scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && o.material !== COAT && o.material !== MASK && o.material !== GLOVE) o.material.dispose();
    });
  }
}
