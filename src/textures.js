// Процедурные PBR-текстуры: бетон, ржавый металл, краска, резина.
// Ничего не скачиваем — всё считается в canvas при загрузке.

import * as THREE from 'three';

let MAX_ANISO = 8;
export function setMaxAnisotropy(a) { MAX_ANISO = Math.min(8, a || 8); }

function hash2(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = (h * 1274126177) | 0;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

const smooth = (t) => t * t * (3 - 2 * t);

function noise2(x, y, period, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const wrap = (v) => ((v % period) + period) % period;
  const x0 = wrap(xi), x1 = wrap(xi + 1);
  const y0 = wrap(yi), y1 = wrap(yi + 1);
  const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
  const u = smooth(xf), v = smooth(yf);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

/**
 * Тайлящийся фрактальный шум.
 * @param {number} size сторона текстуры
 * @param {number} basePeriod число ячеек на сторону у первого октава
 * @param {number} octaves
 * @param {number} seed
 * @param {number} gain
 */
function fbm(size, basePeriod, octaves, seed, gain = 0.5, stretchY = 1) {
  const out = new Float32Array(size * size);
  let amp = 1, sum = 0, period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    const p = Math.max(2, Math.round(period));
    for (let y = 0; y < size; y++) {
      const ny = (y / size) * p * stretchY;
      const row = y * size;
      for (let x = 0; x < size; x++) {
        out[row + x] += amp * noise2((x / size) * p, ny, p, seed + o * 17);
      }
    }
    sum += amp; amp *= gain; period *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

function normalize01(arr) {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (v < min) min = v; if (v > max) max = v; }
  const d = max - min || 1;
  for (let i = 0; i < arr.length; i++) arr[i] = (arr[i] - min) / d;
  return arr;
}

function canvasTexture(canvas, { srgb = false, repeat = [1, 1] } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = MAX_ANISO;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

/** Нормаль-мапа из карты высот (Sobel-подобный градиент с обёрткой). */
function normalMapFromHeight(size, h, strength) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hl = at(x - 1, y), hr = at(x + 1, y);
      const hd = at(x, y - 1), hu = at(x, y + 1);
      let nx = (hl - hr) * strength;
      let ny = (hd - hu) * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const i = (y * size + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function grayCanvas(size, values, map) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < values.length; i++) {
    const v = Math.max(0, Math.min(255, map(values[i]) * 255));
    d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function colorCanvas(size, values, base) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    d[i * 4] = Math.min(255, base[0] * v * 255);
    d[i * 4 + 1] = Math.min(255, base[1] * v * 255);
    d[i * 4 + 2] = Math.min(255, base[2] * v * 255);
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Бетон: пятна, мелкое зерно, потёки, ржавые разводы.
 */
export function concreteMaterial({ size = 512, seed = 1, repeat = [4, 8], base = [0.34, 0.33, 0.31], wet = false, normalStrength = 2.2 } = {}) {
  const blotch = normalize01(fbm(size, 5, 5, seed));
  const grain = normalize01(fbm(size, 48, 3, seed + 31));
  const streaks = normalize01(fbm(size, 3, 4, seed + 77, 0.55, 5.0));
  const rust = normalize01(fbm(size, 7, 4, seed + 131));

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const color = new Float32Array(size * size);

  for (let i = 0; i < size * size; i++) {
    const b = blotch[i], g = grain[i], s = streaks[i], r = rust[i];
    height[i] = b * 0.55 + g * 0.45;
    let shade = 0.72 + b * 0.42 + g * 0.16;
    shade *= 1.0 - Math.pow(s, 2.6) * 0.45;          // вертикальные потёки темнее
    shade *= 1.0 - Math.pow(Math.max(0, r - 0.74) / 0.26, 2) * 0.20; // рыжие разводы
    color[i] = Math.max(0.16, Math.min(1.55, shade));
    let rgh = 0.92 - b * 0.16 - g * 0.06;
    if (wet && b > 0.62) rgh = 0.10 + (1 - b) * 0.25;  // лужи
    rough[i] = Math.max(0.06, Math.min(0.98, rgh));
  }

  // ржавчина как цветовой сдвиг поверх серого
  const colCanvas = colorCanvas(size, color, base);
  if (true) {
    const ctx = colCanvas.getContext('2d');
    const img = ctx.getImageData(0, 0, size, size);
    const d = img.data;
    for (let i = 0; i < size * size; i++) {
      const r = rust[i];
      const k = Math.max(0, (r - 0.72) / 0.28);
      if (k > 0) {
        const a = Math.pow(k, 1.8) * 0.6;
        d[i * 4] = d[i * 4] * (1 - a) + 108 * a;
        d[i * 4 + 1] = d[i * 4 + 1] * (1 - a) + 62 * a;
        d[i * 4 + 2] = d[i * 4 + 2] * (1 - a) + 34 * a;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  const mat = new THREE.MeshStandardMaterial({
    map: canvasTexture(colCanvas, { srgb: true, repeat }),
    roughnessMap: canvasTexture(grayCanvas(size, rough, (v) => v), { repeat }),
    normalMap: canvasTexture(normalMapFromHeight(size, height, normalStrength), { repeat }),
    roughness: 1,
    metalness: 0.04,
    envMapIntensity: 0.5,
  });
  mat.normalScale.set(0.85, 0.85);
  return mat;
}

/**
 * Металл с ржавчиной: трубы, балки, рамы.
 */
export function metalMaterial({ size = 512, seed = 5, repeat = [2, 2], base = [0.42, 0.43, 0.44], rustAmount = 0.55 } = {}) {
  const blotch = normalize01(fbm(size, 6, 5, seed));
  const grain = normalize01(fbm(size, 64, 2, seed + 12));
  const rustMask = normalize01(fbm(size, 9, 5, seed + 44));

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const color = new Float32Array(size * size);
  const metalness = new Float32Array(size * size);
  const colCanvas = makeCanvas(size);
  const ctx = colCanvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const mc = makeCanvas(size);
  const mctx = mc.getContext('2d');
  const mimg = mctx.createImageData(size, size);
  const md = mimg.data;

  for (let i = 0; i < size * size; i++) {
    const b = blotch[i], g = grain[i];
    const rk = Math.min(1, Math.max(0, (rustMask[i] - (1 - rustAmount)) / Math.max(0.05, rustAmount)));
    const r = Math.pow(rk, 1.3);
    height[i] = b * 0.5 + g * 0.5 + r * 0.25;
    const shade = 0.72 + b * 0.5 + g * 0.22;
    rough[i] = (0.24 + b * 0.30 + g * 0.10) * (1 - r) + r * 0.95;
    metalness[i] = (0.92 - g * 0.08) * (1 - r * 0.85);
    // сталь -> ржавчина
    const cr = shade * base[0];
    const cg = shade * base[1];
    const cb = shade * base[2];
    d[i * 4] = (cr * (1 - r) + 0.42 * r) * 255;
    d[i * 4 + 1] = (cg * (1 - r) + 0.22 * r) * 255;
    d[i * 4 + 2] = (cb * (1 - r) + 0.11 * r) * 255;
    d[i * 4 + 3] = 255;
    const mv = metalness[i] * 255;
    md[i * 4] = mv; md[i * 4 + 1] = mv; md[i * 4 + 2] = mv; md[i * 4 + 3] = 255;
    color[i] = shade;
  }
  ctx.putImageData(img, 0, 0);
  mctx.putImageData(mimg, 0, 0);

  const mat = new THREE.MeshStandardMaterial({
    map: canvasTexture(colCanvas, { srgb: true, repeat }),
    roughnessMap: canvasTexture(grayCanvas(size, rough, (v) => v), { repeat }),
    metalnessMap: canvasTexture(mc, { repeat }),
    normalMap: canvasTexture(normalMapFromHeight(size, height, 3.0), { repeat }),
    roughness: 1,
    metalness: 1,
    envMapIntensity: 1.0,
  });
  return mat;
}

/**
 * Крашеная сталь: облупившаяся краска, под ней металл.
 */
export function paintedMaterial({ size = 512, seed = 9, repeat = [1, 1], base = [0.20, 0.34, 0.30] } = {}) {
  const blotch = normalize01(fbm(size, 7, 4, seed));
  const chips = normalize01(fbm(size, 14, 5, seed + 21));
  const grain = normalize01(fbm(size, 60, 2, seed + 5));

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metalness = new Float32Array(size * size);
  const colCanvas = makeCanvas(size);
  const ctx = colCanvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const mc = makeCanvas(size);
  const mctx = mc.getContext('2d');
  const mimg = mctx.createImageData(size, size);
  const md = mimg.data;

  for (let i = 0; i < size * size; i++) {
    const c = Math.min(1, Math.max(0, (chips[i] - 0.62) / 0.18));
    const metal = Math.pow(c, 1.4);
    const b = blotch[i], g = grain[i];
    height[i] = metal * 0.6 + b * 0.4;
    rough[i] = (0.55 + b * 0.25) * (1 - metal) + metal * 0.35;
    metalness[i] = metal * 0.9;
    const shade = 0.78 + b * 0.34 + g * 0.15;
    d[i * 4] = (base[0] * shade * (1 - metal) + 0.45 * metal) * 255;
    d[i * 4 + 1] = (base[1] * shade * (1 - metal) + 0.44 * metal) * 255;
    d[i * 4 + 2] = (base[2] * shade * (1 - metal) + 0.43 * metal) * 255;
    d[i * 4 + 3] = 255;
    const mv = metalness[i] * 255;
    md[i * 4] = mv; md[i * 4 + 1] = mv; md[i * 4 + 2] = mv; md[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  mctx.putImageData(mimg, 0, 0);

  return new THREE.MeshStandardMaterial({
    map: canvasTexture(colCanvas, { srgb: true, repeat }),
    roughnessMap: canvasTexture(grayCanvas(size, rough, (v) => v), { repeat }),
    metalnessMap: canvasTexture(mc, { repeat }),
    normalMap: canvasTexture(normalMapFromHeight(size, height, 2.0), { repeat }),
    roughness: 1,
    metalness: 1,
    envMapIntensity: 0.9,
  });
}

/** Тёмная резина/брезент для «смотрителей». */
export function rubberMaterial({ size = 256, seed = 3, repeat = [1, 1], base = [0.055, 0.058, 0.062] } = {}) {
  const blotch = normalize01(fbm(size, 8, 4, seed));
  const grain = normalize01(fbm(size, 40, 3, seed + 8));
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const color = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = blotch[i] * 0.6 + grain[i] * 0.4;
    rough[i] = 0.44 + blotch[i] * 0.28 + grain[i] * 0.1;
    color[i] = 0.75 + blotch[i] * 0.5 + grain[i] * 0.15;
  }
  return new THREE.MeshStandardMaterial({
    map: canvasTexture(colorCanvas(size, color, base), { srgb: true, repeat }),
    roughnessMap: canvasTexture(grayCanvas(size, rough, (v) => v), { repeat }),
    normalMap: canvasTexture(normalMapFromHeight(size, height, 1.6), { repeat }),
    roughness: 1,
    metalness: 0.02,
    envMapIntensity: 0.35,
  });
}

/** Круглый мягкий спрайт: пыль, вспышка, свечение. */
export function glowSprite(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)', power = 1) {
  const c = makeCanvas(128);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.25 * power, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Мягкое пятно на полу: лужа, потёк, масло. */
export function stainTexture(size = 256, seed = 12) {
  const n = normalize01(fbm(size, 4, 4, seed));
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = (x / size - 0.5) * 2, dy = (y / size - 0.5) * 2;
      const r = Math.hypot(dx, dy);
      const edge = 1 - Math.min(1, Math.max(0, (r - 0.35) / 0.5));
      const a = Math.pow(Math.max(0, edge), 1.2) * (0.45 + n[i] * 0.75);
      d[i * 4] = 10; d[i * 4 + 1] = 11; d[i * 4 + 2] = 12;
      d[i * 4 + 3] = Math.min(255, a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
