import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  createAsphaltRoadTexture,
  createDryStoneWallTexture,
  createSoftGlowTexture,
  createTennisCourtTexture,
} from './textures';
import type { BushData, BushKind, Season, SiteData, TreeData, TreeSpecies, WeatherState } from './types';

export interface LandscapeRig {
  group: THREE.Group;
  update: (
    elapsed: number,
    dt: number,
    sunDir: THREE.Vector3,
    windowGlow: number,
    weather: WeatherState,
    cameraPos: THREE.Vector3,
    cameraTarget: THREE.Vector3,
    suppressClearView?: boolean,
    hour?: number
  ) => void;
  setSeason: (season: Season) => void;
  setTreesVisible: (visible: boolean) => void;
  setClearViewEnabled: (enabled: boolean) => void;
  setTrafficVisible: (visible: boolean) => void;
  setFastMode: (fast: boolean) => void;
  setChristmasMode: (enabled: boolean) => void;
  setWetness: (amount: number) => void;
  setAtmosphere: (
    nightFactor: number,
    fogColor: THREE.Color,
    fogDensity: number,
    cloudCover: number,
    fogBoost: number
  ) => void;
}

function seeded(i: number): number {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function displaceAndShadeCrown(geom: THREE.BufferGeometry, dispAmp: number): void {
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const centerY = 0.62;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const n1 = Math.sin(x * 8.7 + y * 5.3) * Math.cos(z * 7.9 - y * 4.1);
    const n2 = Math.cos(x * 13.4 - z * 11.2) * Math.sin(y * 10.6);
    const disp = 1.0 + (n1 * 0.65 + n2 * 0.35) * dispAmp;
    x *= disp;
    z *= disp;
    y += (n1 + n2) * dispAmp * 0.12;
    pos.setXYZ(i, x, y, z);

    // Per-vertex ambient occlusion + sunlit upper canopy gradient
    const radial = Math.min(1.0, Math.hypot(x, (y - centerY) * 1.1, z) / 0.65);
    const heightFactor = THREE.MathUtils.clamp((y - 0.32) / 0.65, 0, 1);
    const shade = THREE.MathUtils.clamp(0.56 + heightFactor * 0.34 + radial * 0.22, 0.52, 1.12);
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade * 1.01;
    colors[i * 3 + 2] = shade * 0.97;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();
}

function buildCrownGeometry(species: TreeSpecies): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  if (species === 'oak') {
    const blobs: [number, number, number, number][] = [
      [0, 0.66, 0, 0.56],
      [-0.34, 0.56, 0.24, 0.43],
      [0.36, 0.60, -0.20, 0.45],
      [0.12, 0.82, 0.20, 0.41],
      [-0.18, 0.71, -0.30, 0.40],
      [0.24, 0.52, 0.28, 0.36],
    ];
    for (const [bx, by, bz, r] of blobs) {
      const g = new THREE.IcosahedronGeometry(r, 2);
      g.translate(bx, by, bz);
      parts.push(g);
    }
  } else if (species === 'birch') {
    const blobs: [number, number, number, number, number][] = [
      [0, 0.65, 0, 0.41, 1.32],
      [-0.17, 0.54, 0.16, 0.31, 1.2],
      [0.19, 0.74, -0.14, 0.30, 1.25],
      [0.04, 0.85, 0.10, 0.25, 1.15],
    ];
    for (const [bx, by, bz, r, sy] of blobs) {
      const g = new THREE.IcosahedronGeometry(r, 2);
      g.scale(1, sy, 1);
      g.translate(bx, by, bz);
      parts.push(g);
    }
  } else if (species === 'willow') {
    const blobs: [number, number, number, number, number][] = [
      [0, 0.58, 0, 0.62, 0.90],
      [-0.34, 0.44, 0.22, 0.44, 1.18],
      [0.33, 0.46, -0.22, 0.44, 1.18],
      [0.05, 0.44, 0.34, 0.42, 1.12],
      [-0.14, 0.48, -0.32, 0.38, 1.12],
    ];
    for (const [bx, by, bz, r, sy] of blobs) {
      const g = new THREE.IcosahedronGeometry(r, 2);
      g.scale(1, sy, 1);
      g.translate(bx, by, bz);
      parts.push(g);
    }
  } else {
    // Subdivided conifer tiers
    const tiers: [number, number, number][] = [
      [0.50, 0.45, 0.42],
      [0.39, 0.43, 0.63],
      [0.25, 0.36, 0.83],
    ];
    for (const [r, h, y] of tiers) {
      const g = new THREE.ConeGeometry(r, h, 10, 3);
      g.translate(0, y, 0);
      parts.push(g);
    }
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  displaceAndShadeCrown(merged, species === 'conifer' ? 0.08 : 0.14);
  return merged;
}

function buildBushGeometry(): THREE.BufferGeometry {
  const lobes: [number, number, number, number][] = [
    [0, 0.44, 0, 0.56],
    [-0.36, 0.36, 0.24, 0.42],
    [0.36, 0.38, -0.22, 0.44],
    [0.18, 0.42, 0.34, 0.38],
    [-0.24, 0.40, -0.32, 0.39],
    [0.04, 0.56, 0.02, 0.38],
  ];
  const parts: THREE.BufferGeometry[] = [];
  for (const [bx, by, bz, r] of lobes) {
    const g = new THREE.IcosahedronGeometry(r, 2);
    g.scale(1.05, 0.72, 1.05);
    g.translate(bx, by, bz);
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();

  const pos = merged.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const n1 = Math.sin(x * 11.3 + y * 7.9) * Math.cos(z * 10.7 - y * 5.2);
    const n2 = Math.cos(x * 17.1 - z * 14.3) * Math.sin(y * 12.8);
    const disp = 1.0 + (n1 * 0.65 + n2 * 0.35) * 0.20;
    x *= disp;
    z *= disp;
    y = Math.max(0.05, y + (n1 + n2) * 0.05);
    pos.setXYZ(i, x, y, z);

    const hFrac = THREE.MathUtils.clamp((y - 0.10) / 0.65, 0, 1);
    const radial = Math.min(1.0, Math.hypot(x, z) / 0.72);
    const shade = THREE.MathUtils.clamp(0.45 + hFrac * 0.45 + radial * 0.22, 0.44, 1.12);
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade * 1.02;
    colors[i * 3 + 2] = shade * 0.96;
  }
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.computeVertexNormals();
  return merged;
}

function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const bladeCount = 8;
  const verts: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let b = 0; b < bladeCount; b++) {
    const ang = (b / bladeCount) * Math.PI * 2 + seeded(b * 13) * 0.45;
    const rad = 0.05 + seeded(b * 29) * 0.13;
    const h = 0.28 + seeded(b * 41) * 0.16;
    const lean = 0.14 + seeded(b * 53) * 0.14;
    const w0 = 0.036;
    const w1 = 0.022;

    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    // Tangent along blade width (perpendicular to radial lean)
    const tx = -sa;
    const tz = ca;
    const bx = ca * rad;
    const bz = sa * rad;

    const baseIdx = verts.length / 3;
    // 0: left-base, 1: right-base
    verts.push(bx - tx * w0, 0, bz - tz * w0);
    verts.push(bx + tx * w0, 0, bz + tz * w0);
    colors.push(0.42, 0.46, 0.36, 0.42, 0.46, 0.36);

    // 2: left-mid, 3: right-mid
    const mx = bx + ca * lean * 0.42;
    const mz = bz + sa * lean * 0.42;
    verts.push(mx - tx * w1, h * 0.54, mz - tz * w1);
    verts.push(mx + tx * w1, h * 0.54, mz + tz * w1);
    colors.push(0.76, 0.82, 0.68, 0.76, 0.82, 0.68);

    // 4: tip
    verts.push(bx + ca * lean, h, bz + sa * lean);
    colors.push(1.12, 1.16, 0.98);

    indices.push(
      baseIdx, baseIdx + 1, baseIdx + 2,
      baseIdx + 1, baseIdx + 3, baseIdx + 2,
      baseIdx + 2, baseIdx + 3, baseIdx + 4
    );
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function buildReedClumpGeometry(): THREE.BufferGeometry {
  const verts: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // 11 arching slender reed & sedge blades
  const bladeCount = 11;
  for (let b = 0; b < bladeCount; b++) {
    const ang = (b / bladeCount) * Math.PI * 2 + seeded(b * 17 + 5) * 0.42;
    const rad = 0.04 + seeded(b * 31 + 3) * 0.20;
    const h = 0.92 + seeded(b * 43 + 7) * 0.88;
    const lean = 0.18 + seeded(b * 59 + 11) * 0.32;
    const w0 = 0.052;
    const w1 = 0.032;

    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const tx = -sa;
    const tz = ca;
    const bx = ca * rad;
    const bz = sa * rad;

    const baseIdx = verts.length / 3;
    verts.push(bx - tx * w0, 0, bz - tz * w0);
    verts.push(bx + tx * w0, 0, bz + tz * w0);
    colors.push(0.42, 0.46, 0.36, 0.42, 0.46, 0.36);

    const mx = bx + ca * lean * 0.40;
    const mz = bz + sa * lean * 0.40;
    verts.push(mx - tx * w1, h * 0.56, mz - tz * w1);
    verts.push(mx + tx * w1, h * 0.56, mz + tz * w1);
    colors.push(0.78, 0.84, 0.70, 0.78, 0.84, 0.70);

    verts.push(bx + ca * lean, h, bz + sa * lean);
    colors.push(1.12, 1.16, 0.98);

    indices.push(
      baseIdx, baseIdx + 1, baseIdx + 2,
      baseIdx + 1, baseIdx + 3, baseIdx + 2,
      baseIdx + 2, baseIdx + 3, baseIdx + 4
    );
  }

  // 2 taller upright bulrush / cattail stalks with dark velvety seed heads
  const stalkSpecs = [
    { x: 0.06, z: -0.04, h: 1.52 },
    { x: -0.07, z: 0.05, h: 1.76 },
  ];
  for (const st of stalkSpecs) {
    const sw = 0.024;
    const baseIdx = verts.length / 3;
    verts.push(st.x - sw, 0, st.z);
    verts.push(st.x + sw, 0, st.z);
    verts.push(st.x - sw * 0.7, st.h, st.z);
    verts.push(st.x + sw * 0.7, st.h, st.z);
    colors.push(0.46, 0.50, 0.38, 0.46, 0.50, 0.38, 0.72, 0.76, 0.58, 0.72, 0.76, 0.58);
    indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx + 1, baseIdx + 3, baseIdx + 2);

    // Velvety dark brown bulrush head
    const headBase = verts.length / 3;
    const hw = 0.048;
    const hy0 = st.h - 0.34;
    const hy1 = st.h - 0.08;
    verts.push(st.x - hw, hy0, st.z, st.x + hw, hy0, st.z, st.x - hw, hy1, st.z, st.x + hw, hy1, st.z);
    verts.push(st.x, hy0, st.z - hw, st.x, hy0, st.z + hw, st.x, hy1, st.z - hw, st.x, hy1, st.z + hw);
    for (let k = 0; k < 8; k++) colors.push(0.30, 0.18, 0.10);
    indices.push(
      headBase, headBase + 1, headBase + 2,
      headBase + 1, headBase + 3, headBase + 2,
      headBase + 4, headBase + 5, headBase + 6,
      headBase + 5, headBase + 7, headBase + 6
    );
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

const SEASON_PALETTES: Record<Season, Record<TreeSpecies, number[]>> = {
  spring: {
    oak: [0x3a6432, 0x527b3a, 0x6c883b, 0x829140, 0x4b7438],
    birch: [0x5a8e42, 0x7cb04b, 0x98c45a, 0x699a48, 0xb2cc6c],
    willow: [0x467a44, 0x64964f, 0x86b35c, 0x568950],
    conifer: [0x1d422a, 0x295434, 0x36643f],
  },
  summer: {
    oak: [0x2e592b, 0x416f37, 0x568443],
    birch: [0x42753d, 0x5a8f4d, 0x72a35c],
    willow: [0x3d7047, 0x528859, 0x679c68],
    conifer: [0x1d4029, 0x295236, 0x356141],
  },
  autumn: {
    oak: [0xc47e2c, 0xa84b26],
    birch: [0xdcb23c, 0xc98b2c],
    willow: [0xb4963a, 0x8d8838],
    conifer: [0x264b33, 0x355e3f],
  },
  winter: {
    oak: [0x6e6257, 0x594e45],
    birch: [0x8c8276, 0x726960],
    willow: [0x756c5c, 0x615b4d],
    conifer: [0x264734, 0x325941],
  },
};

export function buildLandscape(
  site: SiteData,
  sampleY: (x: number, z: number) => number,
  isCastTv = false
): LandscapeRig {
  const group = new THREE.Group();
  group.name = 'LandscapeGroup';

  // -------------------------------------------------------------------------
  // 1. Enhanced Animated Water (Mill Pond, Nailsworth Stream & East Mill Leat)
  // -------------------------------------------------------------------------
  const waterUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.4).normalize() },
    uMoonDir: { value: new THREE.Vector3(-0.56, 0.22, -0.80).normalize() },
    uNightFactor: { value: 0.0 },
    uFogColor: { value: new THREE.Color(0xd8e6f0) },
    uFogDensity: { value: 0.0012 },
    uMuteFactor: { value: 0.0 },
  };

  const makeWaterMaterial = (flowSpeed: number, isPond = false) =>
    new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: waterUniforms.uTime,
        uSunDir: waterUniforms.uSunDir,
        uMoonDir: waterUniforms.uMoonDir,
        uNightFactor: waterUniforms.uNightFactor,
        uFogColor: waterUniforms.uFogColor,
        uFogDensity: waterUniforms.uFogDensity,
        uMuteFactor: waterUniforms.uMuteFactor,
        uDeepColor: { value: new THREE.Color(0x06192e) },
        uShallowColor: { value: new THREE.Color(0x0e3150) },
        uSkyColor: { value: new THREE.Color(0x4f789e) },
        uFlowSpeed: { value: flowSpeed },
        uIsPond: { value: isPond ? 1.0 : 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        uniform vec3 uSkyColor;
        uniform float uNightFactor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform float uMuteFactor;
        uniform float uFlowSpeed;
        uniform float uIsPond;
        varying vec3 vWorldPos;
        varying vec2 vUv;

        float wHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float wNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(wHash(i + vec2(0.0, 0.0)), wHash(i + vec2(1.0, 0.0)), u.x),
            mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float waterFbm(vec2 p) {
          mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 3; i++) {
            v += a * wNoise(p);
            p = rot * p * 2.03 + vec2(17.1, 9.4);
            a *= 0.5;
          }
          return v;
        }

        float sampleRipple(vec2 worldXZ) {
          vec2 p = worldXZ * 0.48;
          vec2 driftA = vec2(uTime * (0.05 + uFlowSpeed * 0.24), uTime * (0.09 + uFlowSpeed * 0.55));
          vec2 driftB = vec2(uTime * (-0.04 + uFlowSpeed * 0.14), uTime * (-0.06 + uFlowSpeed * 0.32));
          float h1 = waterFbm(p + driftA);
          float h2 = waterFbm(p * 1.65 + driftB);
          return h1 * 0.6 + h2 * 0.4;
        }

        void main() {
          float eps = 0.16;
          float h0 = sampleRipple(vWorldPos.xz);
          float hx = sampleRipple(vWorldPos.xz + vec2(eps, 0.0));
          float hz = sampleRipple(vWorldPos.xz + vec2(0.0, eps));
          float normScale = mix(0.95, 0.65, uIsPond);
          vec3 n = normalize(vec3((h0 - hx) * normScale, 1.0, (h0 - hz) * normScale));

          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 3.6);

          float depthSwirl = waterFbm(vWorldPos.xz * 0.085 + vec2(uTime * 0.015, uTime * 0.012));
          float shallowMix = 0.16 + depthSwirl * 0.32;
          vec3 baseCol = mix(uDeepColor, uShallowColor, shallowMix);
          vec3 skyRef = mix(uSkyColor, uFogColor, clamp(uMuteFactor * 0.72, 0.0, 0.8));
          float skyRefAmt = 0.08 + fresnel * 0.58;
          vec3 col = mix(baseCol, skyRef, clamp(skyRefAmt, 0.0, 0.78));

          // Desaturate and mute water saturation under mist and overcast cloud
          float luma = dot(col, vec3(0.299, 0.587, 0.114));
          col = mix(col, vec3(luma) * vec3(0.88, 0.93, 0.98), clamp(uMuteFactor * 0.68, 0.0, 0.72));

          // Crisp sunlit water sparkles (softened under heavy mist/cloud)
          vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
          float spec = pow(max(dot(n, halfVec), 0.0), 135.0);
          float broadGlint = pow(max(dot(n, halfVec), 0.0), 26.0);
          float glintScale = 1.0 - uMuteFactor * 0.65;
          col += vec3(0.94, 0.96, 1.0) * (spec * 1.15 + broadGlint * 0.16) * glintScale;

          if (uFlowSpeed > 0.1) {
            float foam = smoothstep(0.66, 0.84, h0);
            col = mix(col, vec3(0.84, 0.94, 1.0), foam * 0.24 * (1.0 - uMuteFactor * 0.4));
          }

          vec3 nightWater = col * vec3(0.34, 0.42, 0.58);
          col = mix(col, nightWater, uNightFactor * 0.85);

          // Crescent moon & silver moonbeam reflection across Mill Pond ripples
          if (uNightFactor > 0.05) {
            vec3 mDir = normalize(uMoonDir);
            vec3 reflDir = reflect(-viewDir, n);
            float moonAlign = max(dot(reflDir, mDir), 0.0);
            vec3 mRight = normalize(cross(vec3(0.0, 1.0, 0.0), mDir));
            vec3 mUp = cross(mDir, mRight);
            float rmx = dot(reflDir, mRight);
            float rmy = dot(reflDir, mUp);
            float moonRefDisc = 1.0 - smoothstep(0.028, 0.044, length(vec2(rmx, rmy)));
            float moonCut = 1.0 - smoothstep(0.022, 0.036, length(vec2(rmx - 0.015, rmy - 0.010)));
            float moonCrescentRef = clamp(moonRefDisc - moonCut, 0.0, 1.0);
            float moonVis = uNightFactor * (1.0 - uMuteFactor * 0.65);
            col += vec3(0.88, 0.93, 1.0) * (moonCrescentRef * 0.95 + pow(moonAlign, 180.0) * 1.05 + pow(moonAlign, 28.0) * 0.16) * moonVis;
          }

          // Apply matching FogExp2 atmospheric distance fade so water dissolves into mist/fog
          float fogDist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * fogDist * fogDist);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, 0.95);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

  if (site.pond.polygon.length >= 3) {
    const shape = new THREE.Shape();
    site.pond.polygon.forEach(([px, pz], idx) => {
      if (idx === 0) shape.moveTo(px, -pz);
      else shape.lineTo(px, -pz);
    });
    const pondGeom = new THREE.ShapeGeometry(shape);
    pondGeom.rotateX(-Math.PI / 2);
    const pondMesh = new THREE.Mesh(pondGeom, makeWaterMaterial(0.0, true));
    pondMesh.position.y = site.pond.waterY;
    group.add(pondMesh);
  }

  const buildStreamRibbon = (
    rawPts: { x: number; z: number; y?: number }[],
    halfWidth: number,
    yOffset: number,
    mat: THREE.Material
  ) => {
    if (rawPts.length < 2) return;
    // Subdivide along each span so water/paths hug the 1m LiDAR terrain smoothly
    const pts: { x: number; z: number; y?: number }[] = [];
    for (let i = 0; i < rawPts.length - 1; i++) {
      const a = rawPts[i];
      const b = rawPts[i + 1];
      const segDist = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.ceil(segDist / 2.0));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const py = a.y !== undefined && b.y !== undefined ? a.y + (b.y - a.y) * t : undefined;
        pts.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: py });
      }
    }
    pts.push(rawPts[rawPts.length - 1]);

    const verts: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let distAcc = 0;

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      if (i > 0) distAcc += Math.hypot(p.x - prev.x, p.z - prev.z);
      const wy = p.y !== undefined ? p.y : sampleY(p.x, p.z) + yOffset;
      verts.push(p.x + nx * halfWidth, wy, p.z + nz * halfWidth);
      verts.push(p.x - nx * halfWidth, wy, p.z - nz * halfWidth);
      uvs.push(0, distAcc * 0.25, 1, distAcc * 0.25);

      if (i < pts.length - 1) {
        const b = i * 2;
        indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    sg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    sg.setIndex(indices);
    sg.computeVertexNormals();
    const mesh = new THREE.Mesh(sg, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  // Dunkirk Mill valley coordinate helper for the East footpath & level mill leat
  const millAngLong = 1.0773;
  const millAngCross = millAngLong - Math.PI / 2;
  const millOx = -12.0;
  const millOz = -90.6;
  const uvToMillXZ = (u: number, v: number): { x: number; z: number } => ({
    x: millOx + u * Math.cos(millAngLong) + v * Math.cos(millAngCross),
    z: millOz + u * Math.sin(millAngLong) + v * Math.sin(millAngCross),
  });

  const gravelPathMat = new THREE.MeshStandardMaterial({
    color: 0x9b9282,
    roughness: 0.94,
    metalness: 0.01,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const streamMat = makeWaterMaterial(1.6);
  const leatMat = makeWaterMaterial(2.0);
  for (const seg of site.streams) {
    const isEastLeat = seg.length >= 5 && seg[0].z > 50 && seg[seg.length - 1].z < -110;
    if (isEastLeat) {
      // Single continuous little East-side leat descending to a level channel alongside the footpath, then turning under the building
      const singleEastLeat: { x: number; z: number; y?: number }[] = [
        ...seg.slice(0, 5),
        { x: 38.0, z: -47.0 },
        { ...uvToMillXZ(45.5, 12.6) },
        { ...uvToMillXZ(43.0, 12.6), y: 3.48 },
        { ...uvToMillXZ(35.0, 12.6), y: 3.44 },
        { ...uvToMillXZ(31.5, 8.65), y: 3.42 },
        { ...uvToMillXZ(24.0, 8.65), y: 3.40 },
        { ...uvToMillXZ(14.0, 8.65), y: 3.38 },
        { ...uvToMillXZ(4.0, 8.65), y: 3.35 },
        { ...uvToMillXZ(-6.0, 8.65), y: 3.32 },
        { ...uvToMillXZ(-16.0, 8.65), y: 3.30 },
        { ...uvToMillXZ(-24.5, 8.65), y: 3.28 },
        { ...uvToMillXZ(-26.4, 6.7), y: 3.26 },
        { ...uvToMillXZ(-26.2, 4.9), y: 3.25 },
      ];
      buildStreamRibbon(singleEastLeat, 0.68, 0.22, leatMat);

      // Narrow gravel footpath between Dunkirk Mill's East wall and the stream
      const eastPathPts: { x: number; z: number; y: number }[] = [
        { ...uvToMillXZ(42.0, 10.6), y: 3.72 },
        { ...uvToMillXZ(35.0, 10.6), y: 3.72 },
        { ...uvToMillXZ(31.5, 6.45), y: 3.72 },
        { ...uvToMillXZ(20.0, 6.45), y: 3.72 },
        { ...uvToMillXZ(0.0, 6.45), y: 3.72 },
        { ...uvToMillXZ(-23.5, 6.45), y: 3.72 },
      ];
      buildStreamRibbon(eastPathPts, 0.80, 0.0, gravelPathMat);

      // Small dark culvert arch opening where the leat goes under the East wall
      const intakePos = uvToMillXZ(-26.1, 5.25);
      const culvertVoid = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 0.85, 0.55),
        new THREE.MeshBasicMaterial({ color: 0x090b0f })
      );
      culvertVoid.position.set(intakePos.x, 3.60, intakePos.z);
      culvertVoid.rotation.y = -millAngLong;
      group.add(culvertVoid);

      const culvertLintel = new THREE.Mesh(
        new THREE.BoxGeometry(1.9, 0.22, 0.68),
        new THREE.MeshStandardMaterial({ color: 0x9b8e78, roughness: 0.9 })
      );
      culvertLintel.position.set(intakePos.x, 4.08, intakePos.z);
      culvertLintel.rotation.y = -millAngLong;
      group.add(culvertLintel);
    } else {
      buildStreamRibbon(seg, 1.15, 0.22, streamMat);
    }
  }

  const sluiceMat = new THREE.MeshStandardMaterial({ color: 0x3b3530, roughness: 0.8 });
  for (const gate of site.sluiceGates) {
    const gy = sampleY(gate.x, gate.z);
    const gm = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.1, 0.45), sluiceMat);
    gm.position.set(gate.x, gy + 0.4, gate.z);
    gm.castShadow = true;
    group.add(gm);
  }

  // -------------------------------------------------------------------------
  // 2. Cotswold Dry-Stone Walls, Hedges & Private Tennis Court
  // -------------------------------------------------------------------------
  const wallTex = createDryStoneWallTexture();
  const wallMat = new THREE.MeshStandardMaterial({
    map: wallTex.map,
    bumpMap: wallTex.bumpMap,
    bumpScale: 0.09,
    roughness: 0.9,
  });

  const addLinearWall = (
    pts: { x: number; y: number; z: number }[],
    width: number,
    height: number,
    mat: THREE.Material
  ) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.4) continue;
      const midX = (a.x + b.x) * 0.5;
      const midZ = (a.z + b.z) * 0.5;
      const midY = sampleY(midX, midZ);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(len + 0.15, height + 0.6, width), mat);
      mesh.position.set(midX, midY + height * 0.5 - 0.3, midZ);
      mesh.rotation.y = -Math.atan2(dz, dx);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  };

  for (const w of site.walls) addLinearWall(w, 0.52, 1.25, wallMat);

  const hedgeMat = new THREE.MeshStandardMaterial({ color: 0x3b5f32, roughness: 0.92 });
  for (const h of site.hedges) addLinearWall(h, 1.1, 1.5, hedgeMat);

  if (site.tennisCourt) {
    const tc = site.tennisCourt;
    const courtGroup = new THREE.Group();
    courtGroup.position.set(tc.cx, tc.y, tc.cz);
    courtGroup.rotation.y = -tc.angle;

    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(tc.length + 0.6, 2.2, tc.width + 0.6),
      new THREE.MeshStandardMaterial({ color: 0x625f57, roughness: 0.9 })
    );
    pad.position.y = -1.02;
    pad.receiveShadow = true;
    courtGroup.add(pad);

    const courtTex = createTennisCourtTexture();
    const surface = new THREE.Mesh(
      new THREE.PlaneGeometry(tc.width, tc.length),
      new THREE.MeshStandardMaterial({ map: courtTex, roughness: 0.85 })
    );
    surface.rotation.x = -Math.PI / 2;
    surface.rotation.z = Math.PI / 2;
    surface.position.y = 0.09;
    surface.receiveShadow = true;
    courtGroup.add(surface);

    const net = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.95, tc.width * 0.72),
      new THREE.MeshStandardMaterial({ color: 0xe6e8e4, roughness: 0.7 })
    );
    net.position.y = 0.55;
    net.castShadow = true;
    courtGroup.add(net);

    group.add(courtGroup);
  }

  // -------------------------------------------------------------------------
  // 3. Seasonal Garden Flowerbeds & Shrubs inside Mill Gardens
  // -------------------------------------------------------------------------
  const flowerGeom = new THREE.IcosahedronGeometry(0.42, 1);
  const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
  const flowerTransforms: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (const g of site.gardens) {
    if (g.kind !== 'garden' && g.kind !== 'flowerbed') continue;
    const pts = g.points;
    for (let i = 0; i < pts.length; i++) {
      const p1 = pts[i];
      const p2 = pts[(i + 1) % pts.length];
      const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const steps = Math.max(2, Math.floor(segLen / 3.2));
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const jx = (seeded(i * 31 + s) - 0.5) * 1.8;
        const jz = (seeded(i * 57 + s * 3) - 0.5) * 1.8;
        const fx = p1[0] + (p2[0] - p1[0]) * t + jx;
        const fz = p1[1] + (p2[1] - p1[1]) * t + jz;
        const fy = sampleY(fx, fz);
        dummy.position.set(fx, fy + 0.25, fz);
        const sc = 0.7 + seeded(i * 19 + s) * 0.85;
        dummy.scale.set(sc * 1.25, sc * 0.85, sc * 1.25);
        dummy.rotation.y = seeded(s * 7) * Math.PI * 2;
        dummy.updateMatrix();
        flowerTransforms.push(dummy.matrix.clone());
      }
    }
  }

  let flowerMesh: THREE.InstancedMesh | null = null;
  if (flowerTransforms.length > 0) {
    flowerMesh = new THREE.InstancedMesh(flowerGeom, flowerMat, flowerTransforms.length);
    flowerMesh.castShadow = true;
    flowerMesh.receiveShadow = true;
    flowerTransforms.forEach((m, idx) => flowerMesh!.setMatrixAt(idx, m));
    flowerMesh.instanceMatrix.needsUpdate = true;
    group.add(flowerMesh);
  }

  // -------------------------------------------------------------------------
  // 3b. North & South A46 Road Extensions (smoothly bending into trees)
  // -------------------------------------------------------------------------
  interface RoadExtSample {
    x: number;
    z: number;
    heading: number;
    s: number;
  }
  const baseRoadPts = site.mainRoad ?? [];
  const northRoadExt: RoadExtSample[] = [];
  const southRoadExt: RoadExtSample[] = [];
  if (baseRoadPts.length >= 6) {
    const last = baseRoadPts[baseRoadPts.length - 1];
    const prev = baseRoadPts[baseRoadPts.length - 6];
    const dx = last[0] - prev[0];
    const dz = last[1] - prev[1];
    let heading = Math.atan2(dx, -dz);
    let cx = last[0];
    let cz = last[1];
    const step = 4.0;
    for (let s = step; s <= 472; s += step) {
      if (s > 268 && s <= 416) {
        const u = (s - 268) / 148;
        heading += (1.36 / 148) * (Math.PI * 0.5) * Math.sin(u * Math.PI) * step;
      }
      cx += Math.sin(heading) * step;
      cz += -Math.cos(heading) * step;
      northRoadExt.push({ x: cx, z: cz, heading, s });
    }

    const first = baseRoadPts[0];
    const nextPt = baseRoadPts[5];
    const sdx = first[0] - nextPt[0];
    const sdz = first[1] - nextPt[1];
    let sHeading = Math.atan2(sdx, -sdz);
    let sx = first[0];
    let sz = first[1];
    for (let s = step; s <= 260; s += step) {
      if (s > 132 && s <= 220) {
        const u = (s - 132) / 88;
        sHeading += (0.68 / 88) * (Math.PI * 0.5) * Math.sin(u * Math.PI) * step;
      }
      sx += Math.sin(sHeading) * step;
      sz += -Math.cos(sHeading) * step;
      southRoadExt.push({ x: sx, z: sz, heading: sHeading, s });
    }
  }
  const extendedRoadPts: [number, number][] = [
    ...southRoadExt.slice().reverse().map((p) => [p.x, p.z] as [number, number]),
    ...baseRoadPts,
    ...northRoadExt.map((p) => [p.x, p.z] as [number, number]),
  ];

  // -------------------------------------------------------------------------
  // 4. Real LiDAR-Driven Organic 3D Trees (InstancedMesh + Wind Sway)
  // -------------------------------------------------------------------------
  const treesGroup = new THREE.Group();
  treesGroup.name = 'TreesGroup';
  group.add(treesGroup);

  const bySpecies: Record<TreeSpecies, TreeData[]> = {
    oak: [],
    birch: [],
    willow: [],
    conifer: [],
  };
  for (const t of site.trees) bySpecies[t.species].push(t);

  // Supplement lush deciduous woodland framing the north hillside behind Walkers Mill (matching user Photo 1)
  const northWoodlandSpots: [number, number, number, number, 'oak' | 'birch'][] = [
    [-25.5, -153.5, 16.5, 5.2, 'oak'],
    [-21.0, -152.5, 15.0, 4.8, 'birch'],
    [-16.0, -151.0, 17.5, 5.6, 'oak'],
    [-10.5, -152.0, 18.0, 5.8, 'oak'],
    [-4.5, -154.0, 16.0, 5.0, 'birch'],
    [-24.5, -161.0, 19.0, 6.0, 'oak'],
    [-18.5, -159.5, 18.5, 5.8, 'oak'],
    [-12.5, -158.0, 20.0, 6.4, 'oak'],
    [-6.0, -161.5, 17.0, 5.4, 'birch'],
    [1.0, -161.0, 16.5, 5.2, 'oak'],
    [11.5, -162.5, 15.5, 4.9, 'birch'],
    [-20.5, -168.5, 20.5, 6.6, 'oak'],
    [-14.5, -166.5, 19.5, 6.2, 'oak'],
    [-9.0, -165.0, 18.0, 5.6, 'birch'],
    [-17.0, -173.5, 18.5, 5.9, 'oak'],
    [-11.5, -172.0, 19.0, 6.1, 'oak'],
  ];
  for (const [tx, tz, th, tr, sp] of northWoodlandSpots) {
    bySpecies[sp].push({
      x: tx,
      y: sampleY(tx, tz),
      z: tz,
      height: th,
      radius: tr,
      species: sp,
      zone: 'woodland',
    });
  }

  // Pond island constants & 3 waterside trees (matching aerial imagery at (119.5, 113.5))
  const ISLAND_X = 119.5;
  const ISLAND_Z = 113.5;
  const ISLAND_RX = 6.8;
  const ISLAND_RZ = 9.2;
  const ISLAND_ROT = -0.16;
  const islandShapeScale = (ang: number): number =>
    1.0 +
    0.11 * Math.sin(ang * 3 + 0.6) +
    0.07 * Math.cos(ang * 5 - 0.8) +
    0.05 * Math.sin(ang * 2 + 1.4);

  if (site.pond.polygon.length >= 3) {
    const islandTrees: [number, number, number, number, TreeSpecies][] = [
      [118.4, 111.2, 8.2, 3.5, 'willow'],
      [121.2, 115.6, 7.6, 3.1, 'oak'],
      [117.7, 116.4, 7.0, 2.6, 'birch'],
    ];
    for (const [tx, tz, th, tr, sp] of islandTrees) {
      bySpecies[sp].push({
        x: tx,
        y: site.pond.waterY + 0.92,
        z: tz,
        height: th,
        radius: tr,
        species: sp,
        zone: 'woodland',
      });
    }
  }

  // Roadside Cotswold woodland along N & S A46 extensions + surrounding outer hills apron
  if (northRoadExt.length > 0) {
    const clearRoadPts = extendedRoadPts.slice(5, Math.max(5, extendedRoadPts.length - 5));
    const addRoadTree = (
      tx: number,
      tz: number,
      minHeight: number,
      maxHeight: number,
      seedIdx: number,
      allowOnEndRoad = false,
      minRoadClearance = 8.6
    ) => {
      if (!allowOnEndRoad) {
        for (let i = 0; i < clearRoadPts.length; i++) {
          const [rx, rz] = clearRoadPts[i];
          if (Math.hypot(tx - rx, tz - rz) < minRoadClearance) return;
        }
      }
      const spRoll = seeded(seedIdx * 13 + 5);
      const sp: TreeSpecies = spRoll < 0.52 ? 'oak' : spRoll < 0.76 ? 'birch' : 'conifer';
      const th = minHeight + seeded(seedIdx * 29 + 11) * (maxHeight - minHeight);
      const tr = th * (0.29 + seeded(seedIdx * 41 + 17) * 0.08);
      bySpecies[sp].push({
        x: tx,
        y: sampleY(tx, tz),
        z: tz,
        height: th,
        radius: tr,
        species: sp,
        zone: 'woodland',
      });
    };

    let seedCursor = 9001;
    // 1. Scattered verge/hillside trees along the ~300-yard north straight
    for (let sIdx = 6; sIdx < northRoadExt.length; sIdx += 6) {
      const p = northRoadExt[sIdx];
      if (p.s > 256) break;
      const rx = Math.cos(p.heading);
      const rz = Math.sin(p.heading);
      const side = (sIdx / 6) % 2 === 0 ? 1 : -1;
      const dist = 13.0 + seeded(seedCursor * 7) * 21.0;
      const jAlong = (seeded(seedCursor * 11) - 0.5) * 10.0;
      const tx = p.x + rx * side * dist + Math.sin(p.heading) * jAlong;
      const tz = p.z + rz * side * dist - Math.cos(p.heading) * jAlong;
      addRoadTree(tx, tz, 12.5, 18.5, seedCursor++);
      if (seeded(seedCursor * 19) > 0.45) {
        const oppDist = 14.0 + seeded(seedCursor * 23) * 20.0;
        addRoadTree(
          p.x - rx * side * oppDist,
          p.z - rz * side * oppDist,
          12.5,
          18.5,
          seedCursor++
        );
      }
    }

    // 2. Dense framing woodland around the north right-hand bend
    for (let sIdx = 0; sIdx < northRoadExt.length; sIdx += 3) {
      const p = northRoadExt[sIdx];
      if (p.s < 256 || p.s > 432) continue;
      const rx = Math.cos(p.heading);
      const rz = Math.sin(p.heading);
      // Inside (right/east) bank: 4 staggered rows
      for (const baseOff of [10.5, 19.5, 29.5, 41.0]) {
        const off = baseOff + (seeded(seedCursor * 5) - 0.5) * 5.0;
        const jAlong = (seeded(seedCursor * 9) - 0.5) * 7.5;
        addRoadTree(
          p.x + rx * off + Math.sin(p.heading) * jAlong,
          p.z + rz * off - Math.cos(p.heading) * jAlong,
          14.5,
          22.5,
          seedCursor++
        );
      }
      // Outside (left/west) bank: 3 staggered rows
      for (const baseOff of [-11.5, -22.0, -34.5]) {
        const off = baseOff + (seeded(seedCursor * 5) - 0.5) * 5.5;
        const jAlong = (seeded(seedCursor * 9) - 0.5) * 7.5;
        addRoadTree(
          p.x + rx * off + Math.sin(p.heading) * jAlong,
          p.z + rz * off - Math.cos(p.heading) * jAlong,
          14.0,
          21.5,
          seedCursor++
        );
      }
    }

    // 3. Dense closing woodland grove swallowing the north road end
    for (let sIdx = 0; sIdx < northRoadExt.length; sIdx += 2) {
      const p = northRoadExt[sIdx];
      if (p.s < 428) continue;
      const rx = Math.cos(p.heading);
      const rz = Math.sin(p.heading);
      for (const side of [-1, 1]) {
        for (const baseOff of [9.0, 18.0, 28.0, 38.0]) {
          const off = side * (baseOff + seeded(seedCursor * 3) * 4.5);
          addRoadTree(p.x + rx * off, p.z + rz * off, 15.0, 23.0, seedCursor++);
        }
      }
    }
    const endP = northRoadExt[northRoadExt.length - 1];
    const endFx = Math.sin(endP.heading);
    const endFz = -Math.cos(endP.heading);
    const endRx = Math.cos(endP.heading);
    const endRz = Math.sin(endP.heading);
    for (let fwd = 4; fwd <= 46; fwd += 6) {
      for (let lat = -24; lat <= 24; lat += 6.5) {
        const jFwd = fwd + (seeded(seedCursor * 7) - 0.5) * 3.5;
        const jLat = lat + (seeded(seedCursor * 11) - 0.5) * 3.5;
        addRoadTree(
          endP.x + endFx * jFwd + endRx * jLat,
          endP.z + endFz * jFwd + endRz * jLat,
          15.0,
          23.0,
          seedCursor++,
          true
        );
      }
    }

    // 4. Framing & closing woodland grove on the south A46 extension
    if (southRoadExt.length > 0) {
      for (let sIdx = 0; sIdx < southRoadExt.length; sIdx += 3) {
        const p = southRoadExt[sIdx];
        if (p.s < 128) continue;
        const rx = Math.cos(p.heading);
        const rz = Math.sin(p.heading);
        for (const side of [-1, 1]) {
          for (const baseOff of [10.0, 19.5, 30.5]) {
            const off = side * (baseOff + seeded(seedCursor * 3) * 4.5);
            addRoadTree(p.x + rx * off, p.z + rz * off, 14.0, 22.0, seedCursor++);
          }
        }
      }
      const sEnd = southRoadExt[southRoadExt.length - 1];
      const sFx = Math.sin(sEnd.heading);
      const sFz = -Math.cos(sEnd.heading);
      const sRx = Math.cos(sEnd.heading);
      const sRz = Math.sin(sEnd.heading);
      for (let fwd = 4; fwd <= 42; fwd += 6) {
        for (let lat = -22; lat <= 22; lat += 6.5) {
          const jFwd = fwd + (seeded(seedCursor * 7) - 0.5) * 3.5;
          const jLat = lat + (seeded(seedCursor * 11) - 0.5) * 3.5;
          addRoadTree(
            sEnd.x + sFx * jFwd + sRx * jLat,
            sEnd.z + sFz * jFwd + sRz * jLat,
            14.5,
            22.5,
            seedCursor++,
            true
          );
        }
      }
    }

    // 5. Organic Cotswold woodland copses & hedgerow belts smoothing all four outer tile edges
    const apronStep = 19;
    let gridIdx = 0;
    for (let gx = -380; gx <= 380; gx += apronStep) {
      for (let gz = -400; gz <= 400; gz += apronStep) {
        gridIdx++;
        const jx = (seeded(gridIdx * 17 + 3) - 0.5) * 17.0;
        const jz = (seeded(gridIdx * 31 + 7) - 0.5) * 17.0;
        const tx = gx + jx;
        const tz = gz + jz;
        const edgeOut = Math.max(Math.abs(tx) - 178, Math.abs(tz) - 198);
        if (edgeOut < -4 || edgeOut > 205) continue;

        const n1 = Math.sin(tx * 0.015 + tz * 0.011 + 0.6) * Math.cos(tx * 0.012 - tz * 0.017);
        const n2 = Math.sin(tx * 0.038 - tz * 0.029 + 1.4);
        const mask = n1 * 0.65 + n2 * 0.35;
        const isCopse = mask > 0.04;
        const isBorderBlend = edgeOut < 44 && mask > -0.18;
        const isHedgerow = Math.abs(n2) > 0.88 && edgeOut < 150;
        if (!isCopse && !isBorderBlend && !isHedgerow) continue;

        addRoadTree(tx, tz, 13.5, 22.5, seedCursor++, false, 10.0);
        if (isCopse && seeded(gridIdx * 53 + 11) > 0.42) {
          addRoadTree(
            tx + (seeded(gridIdx * 61) - 0.5) * 11.0,
            tz + (seeded(gridIdx * 67) - 0.5) * 11.0,
            13.5,
            22.5,
            seedCursor++,
            false,
            10.0
          );
        }
      }
    }
  }

  const trunkGeom = new THREE.CylinderGeometry(0.11, 0.19, 0.45, 7);
  trunkGeom.translate(0, 0.225, 0);

  const barkMat = new THREE.MeshStandardMaterial({ color: 0x524235, roughness: 0.92 });
  const birchBarkMat = new THREE.MeshStandardMaterial({ color: 0x5e4b3c, roughness: 0.90 });
  const windUniform = { value: 0 };
  const windAmpUniform = { value: 1.0 };
  const snowDustUniform = { value: 0.0 };

  const applyFoliageSnowAndWind = (
    mat: THREE.MeshStandardMaterial,
    swayStart: number,
    swayScale: number,
    snowStrength: number
  ) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = windUniform;
      shader.uniforms.uWindAmp = windAmpUniform;
      shader.uniforms.uSnowDust = snowDustUniform;
      shader.vertexShader =
        'uniform float uWindTime;\nuniform float uWindAmp;\nvarying vec3 vFoliageWorldNormal;\n' +
        shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float swayAmt = max(0.0, position.y - ${swayStart.toFixed(2)}) * uWindAmp;
        transformed.x += sin(uWindTime * 1.3 + position.y * 3.1 + position.z * 2.4) * ${swayScale.toFixed(3)} * swayAmt;
        transformed.z += cos(uWindTime * 1.05 + position.x * 2.7 + position.y * 2.0) * ${(swayScale * 0.75).toFixed(3)} * swayAmt;`
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        #ifdef USE_INSTANCING
          vFoliageWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
        #else
          vFoliageWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        #endif`
      );
      shader.fragmentShader =
        'uniform float uSnowDust;\nvarying vec3 vFoliageWorldNormal;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        if (uSnowDust > 0.001) {
          float up = smoothstep(0.15, 0.75, vFoliageWorldNormal.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 0.99), clamp(uSnowDust * up * ${snowStrength.toFixed(2)}, 0.0, 0.92));
        }`
      );
    };
  };

  interface SpeciesBatch {
    species: TreeSpecies;
    trees: TreeData[];
    trunkMesh: THREE.InstancedMesh;
    crownMesh: THREE.InstancedMesh;
    rotYs: Float32Array;
    vis: Float32Array;
    targetVis: Float32Array;
  }
  const batches: SpeciesBatch[] = [];

  const TREE_SCALE = 2 / 3;
  (['oak', 'birch', 'willow', 'conifer'] as TreeSpecies[]).forEach((species) => {
    const rawList = bySpecies[species];
    if (rawList.length === 0) return;
    const list = rawList.map((t) => ({
      ...t,
      height: t.height * TREE_SCALE,
      radius: t.radius * TREE_SCALE,
    }));

    const crownGeom = buildCrownGeometry(species);
    const crownMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.01,
      envMapIntensity: 0.65,
      flatShading: false,
    });
    applyFoliageSnowAndWind(crownMat, 0.30, 0.024, 0.86);

    const trunkMesh = new THREE.InstancedMesh(
      trunkGeom,
      species === 'birch' ? birchBarkMat : barkMat,
      list.length
    );
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;

    const crownMesh = new THREE.InstancedMesh(crownGeom, crownMat, list.length);
    crownMesh.castShadow = true;
    crownMesh.receiveShadow = true;

    const rotYs = new Float32Array(list.length);
    const vis = new Float32Array(list.length);
    const targetVis = new Float32Array(list.length);
    list.forEach((t, idx) => {
      const rotY = seeded(idx * 17 + species.length) * Math.PI * 2;
      rotYs[idx] = rotY;
      vis[idx] = 1.0;
      targetVis[idx] = 1.0;
      const sx = t.radius * 1.45;
      const sy = t.height;
      dummy.position.set(t.x, t.y - 0.15, t.z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(sx, sy, sx);
      dummy.updateMatrix();
      trunkMesh.setMatrixAt(idx, dummy.matrix);
      crownMesh.setMatrixAt(idx, dummy.matrix);
    });

    trunkMesh.instanceMatrix.needsUpdate = true;
    crownMesh.instanceMatrix.needsUpdate = true;
    treesGroup.add(trunkMesh);
    treesGroup.add(crownMesh);
    batches.push({ species, trees: list, trunkMesh, crownMesh, rotYs, vis, targetVis });
  });

  // -------------------------------------------------------------------------
  // 5. Realistic Multi-Cluster 3D Bushes, Flowering Shrubs & 4,500+ Grass Tufts
  // -------------------------------------------------------------------------
  const bushList: BushData[] = site.bushes ?? [];
  let bushMesh: THREE.InstancedMesh | null = null;
  let blossomMesh: THREE.InstancedMesh | null = null;
  const floweringBushes: BushData[] = [];

  if (bushList.length > 0) {
    const bushGeom = buildBushGeometry();
    const bushMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.01,
      envMapIntensity: 0.6,
    });
    applyFoliageSnowAndWind(bushMat, 0.15, 0.015, 0.85);

    bushMesh = new THREE.InstancedMesh(bushGeom, bushMat, bushList.length);
    bushMesh.castShadow = true;
    bushMesh.receiveShadow = true;

    bushList.forEach((b, idx) => {
      dummy.position.set(b.x, b.y - 0.08, b.z);
      dummy.rotation.set(0, seeded(idx * 37) * Math.PI * 2, 0);
      dummy.scale.set(b.radius * 1.12, b.height * 1.15, b.radius * 1.12);
      dummy.updateMatrix();
      bushMesh!.setMatrixAt(idx, dummy.matrix);
      if (b.kind === 'flowering') floweringBushes.push(b);
    });
    bushMesh.instanceMatrix.needsUpdate = true;
    treesGroup.add(bushMesh);

    if (floweringBushes.length > 0) {
      const blGeom = new THREE.IcosahedronGeometry(0.16, 1);
      const blMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 });
      blossomMesh = new THREE.InstancedMesh(blGeom, blMat, floweringBushes.length * 3);
      floweringBushes.forEach((b, bIdx) => {
        for (let k = 0; k < 3; k++) {
          const ang = seeded(bIdx * 11 + k * 5) * Math.PI * 2;
          const dist = b.radius * (0.28 + seeded(bIdx * 17 + k) * 0.34);
          dummy.position.set(
            b.x + Math.cos(ang) * dist,
            b.y + b.height * (0.68 + seeded(bIdx * 23 + k) * 0.22),
            b.z + Math.sin(ang) * dist
          );
          const sc = 0.8 + seeded(bIdx * 7 + k) * 0.7;
          dummy.scale.set(sc, sc * 0.85, sc);
          dummy.rotation.set(0, ang, 0);
          dummy.updateMatrix();
          blossomMesh!.setMatrixAt(bIdx * 3 + k, dummy.matrix);
        }
      });
      blossomMesh.instanceMatrix.needsUpdate = true;
      treesGroup.add(blossomMesh);
    }
  }

  // 4,500+ Instanced 3D Multi-Blade Grass Tufts across verified green lawns & banks
  const rawGrass = isCastTv ? [] : site.grass ?? [];
  interface GrassEntry {
    x: number;
    z: number;
    zone: number;
  }
  const grassEntries: GrassEntry[] = [];
  let grassMesh: THREE.InstancedMesh | null = null;
  const islandGrassCount = site.pond.polygon.length >= 3 ? 85 : 0;
  if (rawGrass.length > 0 || islandGrassCount > 0) {
    const grassGeom = buildGrassTuftGeometry();
    const grassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.01,
      side: THREE.DoubleSide,
    });
    applyFoliageSnowAndWind(grassMat, 0.0, 0.065, 0.72);

    const totalTufts = rawGrass.length * 2 + islandGrassCount;
    grassMesh = new THREE.InstancedMesh(grassGeom, grassMat, totalTufts);
    grassMesh.castShadow = false;
    grassMesh.receiveShadow = true;

    let gIdx = 0;
    rawGrass.forEach(([gx, gz, sc, zone], i) => {
      for (let sub = 0; sub < 2; sub++) {
        const jx = (seeded(i * 19 + sub * 7) - 0.5) * 0.72;
        const jz = (seeded(i * 29 + sub * 11) - 0.5) * 0.72;
        const tx = gx + jx;
        const tz = gz + jz;
        const ty = sampleY(tx, tz);
        const sScale = sc * (0.85 + seeded(i * 31 + sub) * 0.45);
        dummy.position.set(tx, ty - 0.03, tz);
        dummy.rotation.set(
          (seeded(i * 7 + sub) - 0.5) * 0.14,
          seeded(i * 43 + sub) * Math.PI * 2,
          (seeded(i * 13 + sub) - 0.5) * 0.14
        );
        dummy.scale.set(sScale, sScale * (zone === 0 ? 0.92 : 1.15), sScale);
        dummy.updateMatrix();
        grassMesh!.setMatrixAt(gIdx++, dummy.matrix);
        grassEntries.push({ x: tx, z: tz, zone });
      }
    });

    if (islandGrassCount > 0) {
      const cosR = Math.cos(ISLAND_ROT);
      const sinR = Math.sin(ISLAND_ROT);
      const wY = site.pond.waterY;
      for (let k = 0; k < islandGrassCount; k++) {
        const seedBase = 8400 + k * 19;
        const ang = (k / islandGrassCount) * Math.PI * 2 + (seeded(seedBase) - 0.5) * 0.45;
        const rFrac = 0.06 + Math.sqrt(seeded(seedBase + 1)) * 0.80;
        const scShape = islandShapeScale(ang);
        const lx = Math.cos(ang) * ISLAND_RX * scShape * rFrac;
        const lz = Math.sin(ang) * ISLAND_RZ * scShape * rFrac;
        const tx = ISLAND_X + lx * cosR - lz * sinR;
        const tz = ISLAND_Z + lx * sinR + lz * cosR;
        const ty =
          wY +
          0.06 +
          Math.pow(1.0 - rFrac * rFrac, 0.72) * 1.22 +
          (1.0 - rFrac) * 0.1 * Math.sin(ang * 3.0 + rFrac * 4.0) -
          0.03;
        const gScale = 1.15 + seeded(seedBase + 2) * 0.70;
        dummy.position.set(tx, ty, tz);
        dummy.rotation.set(
          (seeded(seedBase + 3) - 0.5) * 0.14,
          seeded(seedBase + 4) * Math.PI * 2,
          (seeded(seedBase + 5) - 0.5) * 0.14
        );
        dummy.scale.set(gScale, gScale * 1.12, gScale);
        dummy.updateMatrix();
        grassMesh!.setMatrixAt(gIdx++, dummy.matrix);
        grassEntries.push({ x: tx, z: tz, zone: 1 });
      }
    }

    grassMesh.instanceMatrix.needsUpdate = true;
    treesGroup.add(grassMesh);
  }

  // -------------------------------------------------------------------------
  // 5b. Natural Pond-Edge Reeds, Bulrushes, Marginal Plants, Island & Lily Pads
  // -------------------------------------------------------------------------
  let pondReedsMesh: THREE.InstancedMesh | null = null;
  let pondMarginMesh: THREE.InstancedMesh | null = null;
  let pondIrisMesh: THREE.InstancedMesh | null = null;
  let lilyPadMesh: THREE.InstancedMesh | null = null;
  let islandMat: THREE.MeshStandardMaterial | null = null;

  type WaterfowlKind = 'goose' | 'duck' | 'swan';
  interface WaterfowlEntry {
    kind: WaterfowlKind;
    group: THREE.Group;
    leftWing?: THREE.Object3D;
    rightWing?: THREE.Object3D;
    neckGroup?: THREE.Object3D;
    cx: number;
    cz: number;
    rx: number;
    rz: number;
    speed: number;
    phase: number;
    dir: 1 | -1;
    baseY: number;
    x: number;
    z: number;
    yaw: number;
    chaseTargetIdx?: number;
    chaseTimer?: number;
    chaseCooldown?: number;
    fleeTimer?: number;
    fleeDirX?: number;
    fleeDirZ?: number;
    wingFlare?: number;
  }
  const waterfowlList: WaterfowlEntry[] = [];
  let isValidPondWater: (x: number, z: number) => boolean = () => true;

  if (site.pond.polygon.length >= 3) {
    const pondPoly = site.pond.polygon;
    const waterY = site.pond.waterY;
    const cosRot = Math.cos(ISLAND_ROT);
    const sinRot = Math.sin(ISLAND_ROT);

    const islandWorldPoint = (ang: number, rFrac: number): [number, number] => {
      const s = islandShapeScale(ang);
      const lx = Math.cos(ang) * ISLAND_RX * s * rFrac;
      const lz = Math.sin(ang) * ISLAND_RZ * s * rFrac;
      return [ISLAND_X + lx * cosRot - lz * sinRot, ISLAND_Z + lx * sinRot + lz * cosRot];
    };

    const isInsideIsland = (x: number, z: number, rFactor = 1.05): boolean => {
      const dx = x - ISLAND_X;
      const dz = z - ISLAND_Z;
      const lx = dx * cosRot + dz * sinRot;
      const lz = -dx * sinRot + dz * cosRot;
      const ang = Math.atan2(lz / ISLAND_RZ, lx / ISLAND_RX);
      const normDist = Math.hypot(lx / ISLAND_RX, lz / ISLAND_RZ);
      return normDist <= islandShapeScale(ang) * rFactor;
    };

    // 3D Textured Island Mound inside Mill Pond
    {
      const segAng = 32;
      const rings = 7;
      const iVerts: number[] = [];
      const iColors: number[] = [];
      const iIdx: number[] = [];
      const cWet = new THREE.Color(0x3e392d);
      const cMoss = new THREE.Color(0x4b7734);
      const cCrown = new THREE.Color(0x628f3e);
      const cTmp = new THREE.Color();

      for (let r = 0; r <= rings; r++) {
        const rFrac = (r / rings) * 1.18;
        for (let a = 0; a < segAng; a++) {
          const ang = (a / segAng) * Math.PI * 2;
          const [wx, wz] = islandWorldPoint(ang, rFrac);
          let wy: number;
          if (rFrac <= 1.0) {
            wy =
              waterY +
              0.06 +
              Math.pow(1.0 - rFrac * rFrac, 0.72) * 1.22 +
              (1.0 - rFrac) * 0.1 * Math.sin(ang * 3.0 + rFrac * 4.0);
          } else {
            const subT = (rFrac - 1.0) / 0.18;
            wy = waterY + 0.06 - subT * 0.91;
          }
          iVerts.push(wx, wy, wz);

          if (rFrac >= 0.88) {
            cTmp.copy(cWet);
          } else {
            const crownT = THREE.MathUtils.clamp(1.0 - rFrac / 0.88, 0, 1);
            cTmp.copy(cMoss).lerp(cCrown, crownT * 0.85);
            if (rFrac > 0.72) {
              cTmp.lerp(cWet, (rFrac - 0.72) / 0.16);
            }
          }
          iColors.push(cTmp.r, cTmp.g, cTmp.b);
        }
      }

      for (let r = 0; r < rings; r++) {
        for (let a = 0; a < segAng; a++) {
          const nextA = (a + 1) % segAng;
          const v00 = r * segAng + a;
          const v01 = r * segAng + nextA;
          const v10 = (r + 1) * segAng + a;
          const v11 = (r + 1) * segAng + nextA;
          iIdx.push(v00, v01, v10, v01, v11, v10);
        }
      }

      const islandGeom = new THREE.BufferGeometry();
      islandGeom.setAttribute('position', new THREE.Float32BufferAttribute(iVerts, 3));
      islandGeom.setAttribute('color', new THREE.Float32BufferAttribute(iColors, 3));
      islandGeom.setIndex(iIdx);
      islandGeom.computeVertexNormals();

      islandMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.01,
      });
      applyFoliageSnowAndWind(islandMat, 10.0, 0.0, 0.88);
      const islandMesh = new THREE.Mesh(islandGeom, islandMat);
      islandMesh.castShadow = true;
      islandMesh.receiveShadow = true;
      group.add(islandMesh);
    }

    const pointInPond = (x: number, z: number): boolean => {
      let inside = false;
      for (let i = 0, j = pondPoly.length - 1; i < pondPoly.length; j = i++) {
        const [xi, zi] = pondPoly[i];
        const [xj, zj] = pondPoly[j];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi) {
          inside = !inside;
        }
      }
      return inside;
    };

    isValidPondWater = (x: number, z: number): boolean => {
      if (isInsideIsland(x, z, 1.18)) return false;
      const bankClear = 1.4;
      return (
        pointInPond(x, z) &&
        pointInPond(x + bankClear, z) &&
        pointInPond(x - bankClear, z) &&
        pointInPond(x, z + bankClear) &&
        pointInPond(x, z - bankClear)
      );
    };

    const reedMats: THREE.Matrix4[] = [];
    const marginMats: THREE.Matrix4[] = [];
    const irisMats: THREE.Matrix4[] = [];
    const lilyMats: THREE.Matrix4[] = [];

    let edgeAcc = 0;
    for (let i = 0; i < pondPoly.length; i++) {
      const [x1, z1] = pondPoly[i];
      const [x2, z2] = pondPoly[(i + 1) % pondPoly.length];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.5) continue;

      // Positive XZ signed area: inward into water is (-dz, dx), outward onto bank is (dz, -dx)
      const inX = -dz / segLen;
      const inZ = dx / segLen;
      const outX = -inX;
      const outZ = -inZ;

      const reedSteps = Math.max(1, Math.floor(segLen / 0.85));
      for (let s = 0; s < reedSteps; s++) {
        const t = (s + 0.5) / reedSteps;
        const alongD = edgeAcc + t * segLen;
        // Gentle natural gaps along shoreline (~84% coverage)
        if (Math.sin(alongD * 0.19 + 0.7) <= -0.68) continue;

        const seedBase = i * 97 + s * 13;
        const perp = -0.75 + seeded(seedBase + 1) * 1.65; // negative = inside shallow water, positive = bank
        const rx = x1 + dx * t + outX * perp;
        const rz = z1 + dz * t + outZ * perp;
        const groundY = sampleY(rx, rz);
        const baseY = perp < 0.15 ? Math.min(waterY - 0.14, groundY - 0.08) : groundY - 0.08;

        const sx = 0.78 + seeded(seedBase + 2) * 0.68;
        const sy = 0.74 + seeded(seedBase + 3) * 0.62;
        dummy.position.set(rx, baseY, rz);
        dummy.rotation.set(
          (seeded(seedBase + 4) - 0.5) * 0.12,
          seeded(seedBase + 5) * Math.PI * 2,
          (seeded(seedBase + 6) - 0.5) * 0.12
        );
        dummy.scale.set(sx, sy, sx);
        dummy.updateMatrix();
        reedMats.push(dummy.matrix.clone());

        // Occasional yellow flag iris / marsh blossom tucked inside the reed belt
        if (seeded(seedBase + 7) > 0.72) {
          dummy.position.set(
            rx + (seeded(seedBase + 8) - 0.5) * 0.3,
            baseY + sy * (0.72 + seeded(seedBase + 9) * 0.35),
            rz + (seeded(seedBase + 10) - 0.5) * 0.3
          );
          const bs = 0.75 + seeded(seedBase + 11) * 0.55;
          dummy.scale.set(bs, bs * 1.15, bs);
          dummy.updateMatrix();
          irisMats.push(dummy.matrix.clone());
        }
      }

      // Low lush marginal sedge & waterside plant cushions straddling the shoreline seam
      const marginSteps = Math.max(1, Math.floor(segLen / 1.85));
      for (let m = 0; m < marginSteps; m++) {
        const t = (m + 0.5) / marginSteps;
        const seedBase = i * 131 + m * 19;
        const perp = -0.15 + seeded(seedBase + 1) * 2.15;
        const mx = x1 + dx * t + outX * perp;
        const mz = z1 + dz * t + outZ * perp;
        const my = Math.max(waterY - 0.16, sampleY(mx, mz) - 0.14);

        const mw = 0.9 + seeded(seedBase + 2) * 1.05;
        const mh = 0.45 + seeded(seedBase + 3) * 0.52;
        dummy.position.set(mx, my, mz);
        dummy.rotation.set(0, seeded(seedBase + 4) * Math.PI * 2, 0);
        dummy.scale.set(mw, mh, mw);
        dummy.updateMatrix();
        marginMats.push(dummy.matrix.clone());
      }

      // Floating lily pads nestled gently along quiet inner water shallows
      const lilySteps = Math.max(1, Math.floor(segLen / 2.6));
      for (let l = 0; l < lilySteps; l++) {
        const t = (l + 0.5) / lilySteps;
        const seedBase = i * 167 + l * 23;
        if (seeded(seedBase) < 0.35) continue;
        const inDist = 0.65 + seeded(seedBase + 1) * 2.8;
        const lx = x1 + dx * t + inX * inDist;
        const lz = z1 + dz * t + inZ * inDist;
        if (!pointInPond(lx, lz) || isInsideIsland(lx, lz, 1.15)) continue;

        const ls = 0.68 + seeded(seedBase + 2) * 0.78;
        dummy.position.set(lx, waterY + 0.025, lz);
        dummy.rotation.set(0, seeded(seedBase + 3) * Math.PI * 2, 0);
        dummy.scale.set(ls, 1, ls);
        dummy.updateMatrix();
        lilyMats.push(dummy.matrix.clone());
      }

      edgeAcc += segLen;
    }

    // Reeds, bulrushes, marginal sedges, flag iris & lily pads ringing the pond island
    for (let k = 0; k < 48; k++) {
      const seedBase = 7100 + k * 17;
      if (Math.sin(k * 0.62 + 0.5) <= -0.78) continue;
      const ang = (k / 48) * Math.PI * 2 + (seeded(seedBase) - 0.5) * 0.08;
      const rFrac = 0.90 + seeded(seedBase + 1) * 0.19;
      const [rx, rz] = islandWorldPoint(ang, rFrac);
      const baseY = rFrac > 0.98 ? waterY - 0.14 : waterY + 0.04;
      const sx = 0.8 + seeded(seedBase + 2) * 0.62;
      const sy = 0.78 + seeded(seedBase + 3) * 0.58;
      dummy.position.set(rx, baseY, rz);
      dummy.rotation.set(
        (seeded(seedBase + 4) - 0.5) * 0.12,
        seeded(seedBase + 5) * Math.PI * 2,
        (seeded(seedBase + 6) - 0.5) * 0.12
      );
      dummy.scale.set(sx, sy, sx);
      dummy.updateMatrix();
      reedMats.push(dummy.matrix.clone());

      if (seeded(seedBase + 7) > 0.70) {
        dummy.position.set(
          rx + (seeded(seedBase + 8) - 0.5) * 0.25,
          baseY + sy * (0.72 + seeded(seedBase + 9) * 0.32),
          rz + (seeded(seedBase + 10) - 0.5) * 0.25
        );
        const bs = 0.75 + seeded(seedBase + 11) * 0.5;
        dummy.scale.set(bs, bs * 1.15, bs);
        dummy.updateMatrix();
        irisMats.push(dummy.matrix.clone());
      }
    }

    for (let k = 0; k < 22; k++) {
      const seedBase = 7500 + k * 19;
      const ang = (k / 22) * Math.PI * 2 + seeded(seedBase) * 0.15;
      const rFrac = 0.78 + seeded(seedBase + 1) * 0.24;
      const [mx, mz] = islandWorldPoint(ang, rFrac);
      const my =
        waterY +
        (rFrac <= 1.0 ? Math.pow(Math.max(0, 1 - rFrac * rFrac), 0.72) * 1.1 : -0.1) -
        0.08;
      const mw = 0.85 + seeded(seedBase + 2) * 0.85;
      const mh = 0.45 + seeded(seedBase + 3) * 0.48;
      dummy.position.set(mx, my, mz);
      dummy.rotation.set(0, seeded(seedBase + 4) * Math.PI * 2, 0);
      dummy.scale.set(mw, mh, mw);
      dummy.updateMatrix();
      marginMats.push(dummy.matrix.clone());
    }

    for (let k = 0; k < 6; k++) {
      const seedBase = 7700 + k * 23;
      const ang = (k / 6) * Math.PI * 2 + 0.4;
      const rFrac = 0.22 + seeded(seedBase) * 0.40;
      const [mx, mz] = islandWorldPoint(ang, rFrac);
      const my = waterY + 0.65 + (1 - rFrac) * 0.42;
      const mw = 1.05 + seeded(seedBase + 1) * 0.85;
      const mh = 0.65 + seeded(seedBase + 2) * 0.55;
      dummy.position.set(mx, my, mz);
      dummy.rotation.set(0, seeded(seedBase + 3) * Math.PI * 2, 0);
      dummy.scale.set(mw, mh, mw);
      dummy.updateMatrix();
      marginMats.push(dummy.matrix.clone());
    }

    for (let k = 0; k < 12; k++) {
      const seedBase = 7900 + k * 29;
      const ang = (k / 12) * Math.PI * 2 + seeded(seedBase) * 0.3;
      const rFrac = 1.18 + seeded(seedBase + 1) * 0.34;
      const [lx, lz] = islandWorldPoint(ang, rFrac);
      if (!pointInPond(lx, lz)) continue;
      const ls = 0.7 + seeded(seedBase + 2) * 0.75;
      dummy.position.set(lx, waterY + 0.025, lz);
      dummy.rotation.set(0, seeded(seedBase + 3) * Math.PI * 2, 0);
      dummy.scale.set(ls, 1, ls);
      dummy.updateMatrix();
      lilyMats.push(dummy.matrix.clone());
    }

    if (reedMats.length > 0) {
      const reedGeom = buildReedClumpGeometry();
      const reedMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.88,
        metalness: 0.01,
        side: THREE.DoubleSide,
      });
      applyFoliageSnowAndWind(reedMat, 0.12, 0.034, 0.72);
      pondReedsMesh = new THREE.InstancedMesh(reedGeom, reedMat, reedMats.length);
      pondReedsMesh.castShadow = true;
      pondReedsMesh.receiveShadow = true;
      reedMats.forEach((m, idx) => pondReedsMesh!.setMatrixAt(idx, m));
      pondReedsMesh.instanceMatrix.needsUpdate = true;
      group.add(pondReedsMesh);
    }

    if (marginMats.length > 0) {
      const marginGeom = buildBushGeometry();
      const marginMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.90,
        metalness: 0.01,
      });
      applyFoliageSnowAndWind(marginMat, 0.12, 0.014, 0.82);
      pondMarginMesh = new THREE.InstancedMesh(marginGeom, marginMat, marginMats.length);
      pondMarginMesh.castShadow = true;
      pondMarginMesh.receiveShadow = true;
      marginMats.forEach((m, idx) => pondMarginMesh!.setMatrixAt(idx, m));
      pondMarginMesh.instanceMatrix.needsUpdate = true;
      group.add(pondMarginMesh);
    }

    if (irisMats.length > 0) {
      const irisGeom = new THREE.IcosahedronGeometry(0.15, 0);
      const irisMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72 });
      pondIrisMesh = new THREE.InstancedMesh(irisGeom, irisMat, irisMats.length);
      irisMats.forEach((m, idx) => pondIrisMesh!.setMatrixAt(idx, m));
      pondIrisMesh.instanceMatrix.needsUpdate = true;
      group.add(pondIrisMesh);
    }

    if (lilyMats.length > 0) {
      const lilyGeom = new THREE.CylinderGeometry(0.32, 0.32, 0.025, 11);
      const lilyMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.56,
        metalness: 0.02,
      });
      lilyPadMesh = new THREE.InstancedMesh(lilyGeom, lilyMat, lilyMats.length);
      lilyMats.forEach((m, idx) => lilyPadMesh!.setMatrixAt(idx, m));
      lilyPadMesh.instanceMatrix.needsUpdate = true;
      group.add(lilyPadMesh);
    }

    // -----------------------------------------------------------------------
    // 5c. Swimming Mute Swans (2), Canada Geese (2) & Mallard Ducks (5) on Mill Pond
    // -----------------------------------------------------------------------
    const buildGoose = (): THREE.Group => {
      const bird = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0x8d8274, roughness: 0.78 });
      const paleMat = new THREE.MeshStandardMaterial({ color: 0xede9e0, roughness: 0.8 });
      const wingMat = new THREE.MeshStandardMaterial({ color: 0x74695c, roughness: 0.82 });
      const blackMat = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.55 });
      const billMat = new THREE.MeshStandardMaterial({ color: 0x2b2926, roughness: 0.5 });

      const body = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 9), bodyMat);
      body.scale.set(0.92, 0.74, 1.58);
      body.position.set(0, 0.14, 0);
      body.castShadow = true;
      bird.add(body);

      const breast = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), paleMat);
      breast.scale.set(0.96, 0.82, 1.0);
      breast.position.set(0, 0.13, 0.19);
      bird.add(breast);

      const rump = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), paleMat);
      rump.position.set(0, 0.16, -0.32);
      bird.add(rump);

      for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.SphereGeometry(0.17, 9, 7), wingMat);
        wing.scale.set(0.45, 0.7, 1.55);
        wing.position.set(side * 0.14, 0.17, -0.02);
        bird.add(wing);
      }

      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.24, 7), blackMat);
      tail.rotation.x = -1.25;
      tail.position.set(0, 0.21, -0.43);
      bird.add(tail);

      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.068, 0.44, 8), blackMat);
      neck.rotation.x = 0.24;
      neck.position.set(0, 0.39, 0.29);
      neck.castShadow = true;
      bird.add(neck);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 8), blackMat);
      head.scale.set(0.88, 0.92, 1.16);
      head.position.set(0, 0.59, 0.35);
      bird.add(head);

      const cheekStrap = new THREE.Mesh(new THREE.SphereGeometry(0.072, 8, 6), paleMat);
      cheekStrap.scale.set(1.22, 0.42, 0.65);
      cheekStrap.position.set(0, 0.565, 0.34);
      bird.add(cheekStrap);

      const bill = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.13, 7), billMat);
      bill.rotation.x = Math.PI / 2;
      bill.position.set(0, 0.575, 0.49);
      bird.add(bill);

      return bird;
    };

    const buildDuck = (isDrake: boolean): THREE.Group => {
      const bird = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({
        color: isDrake ? 0xb6b0a6 : 0x8e7254,
        roughness: 0.78,
      });
      const breastMat = new THREE.MeshStandardMaterial({
        color: isDrake ? 0x703923 : 0x7d6245,
        roughness: 0.8,
      });
      const wingMat = new THREE.MeshStandardMaterial({
        color: isDrake ? 0x5c5852 : 0x5c4632,
        roughness: 0.82,
      });
      const headMatDuck = new THREE.MeshStandardMaterial({
        color: isDrake ? 0x1b5c34 : 0x866b4c,
        roughness: isDrake ? 0.42 : 0.78,
      });
      const billMat = new THREE.MeshStandardMaterial({
        color: isDrake ? 0xe2a829 : 0xc48636,
        roughness: 0.48,
      });

      const body = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), bodyMat);
      body.scale.set(0.95, 0.72, 1.56);
      body.position.set(0, 0.09, 0);
      body.castShadow = true;
      bird.add(body);

      const breast = new THREE.Mesh(new THREE.SphereGeometry(0.12, 9, 7), breastMat);
      breast.position.set(0, 0.095, 0.13);
      bird.add(breast);

      for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), wingMat);
        wing.scale.set(0.42, 0.65, 1.48);
        wing.position.set(side * 0.095, 0.11, -0.02);
        bird.add(wing);
      }

      if (isDrake) {
        const collar = new THREE.Mesh(
          new THREE.TorusGeometry(0.056, 0.015, 6, 12),
          new THREE.MeshStandardMaterial({ color: 0xf2f2ec, roughness: 0.75 })
        );
        collar.rotation.x = Math.PI / 2;
        collar.position.set(0, 0.19, 0.17);
        bird.add(collar);
      }

      const tail = new THREE.Mesh(
        new THREE.ConeGeometry(0.05, 0.15, 6),
        new THREE.MeshStandardMaterial({ color: isDrake ? 0x252728 : 0x5c4632, roughness: 0.8 })
      );
      tail.rotation.x = -1.25;
      tail.position.set(0, 0.14, -0.25);
      bird.add(tail);

      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.052, 0.16, 8), headMatDuck);
      neck.rotation.x = 0.18;
      neck.position.set(0, 0.21, 0.18);
      bird.add(neck);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.068, 9, 7), headMatDuck);
      head.scale.set(0.9, 0.92, 1.15);
      head.position.set(0, 0.295, 0.21);
      bird.add(head);

      const bill = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.10, 6), billMat);
      bill.rotation.x = Math.PI / 2;
      bill.scale.set(1.2, 1.0, 0.62);
      bill.position.set(0, 0.28, 0.305);
      bird.add(bill);

      return bird;
    };

    const buildSwan = (): {
      group: THREE.Group;
      leftWing: THREE.Object3D;
      rightWing: THREE.Object3D;
      neckGroup: THREE.Object3D;
    } => {
      const bird = new THREE.Group();
      const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf7f8fa, roughness: 0.72 });
      const softWhiteMat = new THREE.MeshStandardMaterial({ color: 0xe8eae6, roughness: 0.76 });
      const orangeBillMat = new THREE.MeshStandardMaterial({ color: 0xe86c1c, roughness: 0.45 });
      const blackKnobMat = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.5 });

      const body = new THREE.Mesh(new THREE.SphereGeometry(0.31, 14, 10), whiteMat);
      body.scale.set(0.96, 0.72, 1.65);
      body.position.set(0, 0.18, 0);
      body.castShadow = true;
      bird.add(body);

      const breast = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 8), whiteMat);
      breast.scale.set(0.96, 0.85, 1.05);
      breast.position.set(0, 0.17, 0.28);
      bird.add(breast);

      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 8), softWhiteMat);
      tail.rotation.x = -1.2;
      tail.position.set(0, 0.25, -0.56);
      bird.add(tail);

      const makeWing = (side: -1 | 1): THREE.Group => {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.2, 0.24, 0.14);
        const wingMain = new THREE.Mesh(new THREE.SphereGeometry(0.22, 11, 8), softWhiteMat);
        wingMain.scale.set(0.42, 0.68, 1.75);
        wingMain.position.set(side * 0.04, 0.02, -0.22);
        wingMain.castShadow = true;
        pivot.add(wingMain);

        const wingPlume = new THREE.Mesh(new THREE.SphereGeometry(0.15, 9, 7), whiteMat);
        wingPlume.scale.set(0.45, 0.6, 1.45);
        wingPlume.position.set(side * 0.05, 0.07, -0.34);
        pivot.add(wingPlume);
        bird.add(pivot);
        return pivot;
      };
      const leftWing = makeWing(-1);
      const rightWing = makeWing(1);

      // Graceful S-curved neck pivoted near the chest for territorial busking tilt
      const neckGroup = new THREE.Group();
      neckGroup.position.set(0, 0.2, 0.28);
      const neckCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.0, 0.0),
        new THREE.Vector3(0, 0.22, 0.12),
        new THREE.Vector3(0, 0.48, 0.06),
        new THREE.Vector3(0, 0.58, 0.16),
      ]);
      const neckGeom = new THREE.TubeGeometry(neckCurve, 14, 0.055, 8, false);
      const neckMesh = new THREE.Mesh(neckGeom, whiteMat);
      neckMesh.castShadow = true;
      neckGroup.add(neckMesh);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.088, 10, 8), whiteMat);
      head.scale.set(0.88, 0.9, 1.18);
      head.position.set(0, 0.59, 0.21);
      neckGroup.add(head);

      const bill = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.15, 7), orangeBillMat);
      bill.rotation.x = Math.PI / 2 + 0.18;
      bill.scale.set(1.05, 1.0, 0.72);
      bill.position.set(0, 0.555, 0.34);
      neckGroup.add(bill);

      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.032, 7, 6), blackKnobMat);
      knob.scale.set(0.95, 1.1, 1.25);
      knob.position.set(0, 0.59, 0.285);
      neckGroup.add(knob);

      bird.add(neckGroup);
      return { group: bird, leftWing, rightWing, neckGroup };
    };

    const birdSpecs: {
      kind: WaterfowlKind;
      isDrake?: boolean;
      cx: number;
      cz: number;
      rx: number;
      rz: number;
      speed: number;
      phase: number;
      dir: 1 | -1;
      initialCooldown?: number;
    }[] = [
      // Pair of Mute Swans between the island (119.5, 113.5) and west bank (~80, 114)
      { kind: 'swan', cx: 99.5, cz: 114.0, rx: 6.2, rz: 6.8, speed: 0.085, phase: 0.2, dir: 1, initialCooldown: 14 },
      { kind: 'swan', cx: 100.5, cz: 115.0, rx: 5.2, rz: 5.8, speed: 0.085, phase: -0.22, dir: 1, initialCooldown: 28 },
      // Pair of Canada Geese gliding across open NW pond
      { kind: 'goose', cx: 98.0, cz: 92.0, rx: 8.5, rz: 6.5, speed: 0.11, phase: 0.0, dir: 1 },
      { kind: 'goose', cx: 98.5, cz: 92.5, rx: 7.4, rz: 5.6, speed: 0.11, phase: -0.32, dir: 1 },
      // Trio of Mallards near the west/NW island channel
      { kind: 'duck', isDrake: true, cx: 105.0, cz: 102.0, rx: 5.2, rz: 4.8, speed: 0.15, phase: 0.4, dir: -1 },
      { kind: 'duck', isDrake: false, cx: 105.0, cz: 102.0, rx: 4.4, rz: 4.1, speed: 0.15, phase: 0.05, dir: -1 },
      { kind: 'duck', isDrake: false, cx: 104.5, cz: 101.5, rx: 5.8, rz: 5.0, speed: 0.145, phase: -0.30, dir: -1 },
      // Pair of Mallards in the foreground south pond arm
      { kind: 'duck', isDrake: true, cx: 131.0, cz: 134.0, rx: 4.3, rz: 6.2, speed: 0.14, phase: 1.2, dir: 1 },
      { kind: 'duck', isDrake: false, cx: 131.0, cz: 134.0, rx: 3.6, rz: 5.4, speed: 0.14, phase: 0.85, dir: 1 },
    ];

    for (const sp of birdSpecs) {
      let birdGroup: THREE.Group;
      let leftWing: THREE.Object3D | undefined;
      let rightWing: THREE.Object3D | undefined;
      let neckGroup: THREE.Object3D | undefined;
      if (sp.kind === 'swan') {
        const built = buildSwan();
        birdGroup = built.group;
        leftWing = built.leftWing;
        rightWing = built.rightWing;
        neckGroup = built.neckGroup;
      } else if (sp.kind === 'goose') {
        birdGroup = buildGoose();
      } else {
        birdGroup = buildDuck(Boolean(sp.isDrake));
      }

      const initX = sp.cx + Math.cos(sp.phase) * sp.rx;
      const initZ = sp.cz + Math.sin(sp.phase) * sp.rz;
      const initVx = -Math.sin(sp.phase) * sp.rx * sp.dir;
      const initVz = Math.cos(sp.phase) * sp.rz * sp.dir;
      const initYaw = Math.atan2(initVx, initVz);

      birdGroup.position.set(initX, waterY + 0.03, initZ);
      birdGroup.rotation.y = initYaw;
      group.add(birdGroup);
      waterfowlList.push({
        kind: sp.kind,
        group: birdGroup,
        leftWing,
        rightWing,
        neckGroup,
        cx: sp.cx,
        cz: sp.cz,
        rx: sp.rx,
        rz: sp.rz,
        speed: sp.speed,
        phase: sp.phase,
        dir: sp.dir,
        baseY: waterY + 0.03,
        x: initX,
        z: initZ,
        yaw: initYaw,
        chaseCooldown: sp.initialCooldown ?? 0,
        chaseTimer: 0,
        fleeTimer: 0,
        wingFlare: 0,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 5d. Grazing Sheep (West A46 Pasture) & Christmas Reindeer
  // -------------------------------------------------------------------------
  interface GrazingAnimal {
    headGroup: THREE.Group;
    phase: number;
    basePitch: number;
    group?: THREE.Group;
    legs?: THREE.Object3D[];
    homeX?: number;
    homeZ?: number;
    x?: number;
    z?: number;
    yaw?: number;
    targetX?: number;
    targetZ?: number;
    walkTimer?: number;
    isWalking?: boolean;
    stridePhase?: number;
    seed?: number;
  }
  const grazingAnimals: GrazingAnimal[] = [];

  const buildSheep = (seedIdx: number, homeX: number, homeZ: number): THREE.Group => {
    const sheep = new THREE.Group();
    const woolMat = new THREE.MeshStandardMaterial({ color: 0xf2efe4, roughness: 0.95 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x2c2824, roughness: 0.85 });

    const body = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), woolMat);
    body.scale.set(0.86, 0.82, 1.38);
    body.position.set(0, 0.56, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    sheep.add(body);

    for (const [px, py, pz, r] of [
      [-0.14, 0.68, 0.16, 0.24],
      [0.15, 0.66, -0.14, 0.24],
      [0.0, 0.72, -0.02, 0.26],
    ] as [number, number, number, number][]) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 7, 6), woolMat);
      puff.position.set(px, py, pz);
      sheep.add(puff);
    }

    const tail = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 6), woolMat);
    tail.position.set(0, 0.56, -0.58);
    sheep.add(tail);

    const legs: THREE.Object3D[] = [];
    const legGeom = new THREE.CylinderGeometry(0.045, 0.04, 0.36, 6);
    for (const lx of [-0.18, 0.18]) {
      for (const lz of [-0.30, 0.30]) {
        const legPivot = new THREE.Group();
        legPivot.position.set(lx, 0.36, lz);
        const leg = new THREE.Mesh(legGeom, darkMat);
        leg.position.set(0, -0.18, 0);
        leg.castShadow = true;
        legPivot.add(leg);
        sheep.add(legPivot);
        legs.push(legPivot);
      }
    }

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.64, 0.52);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 7), darkMat);
    head.scale.set(0.82, 0.9, 1.25);
    head.position.set(0, 0.02, 0.12);
    head.castShadow = true;
    headGroup.add(head);

    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.07), darkMat);
      ear.position.set(side * 0.14, 0.05, 0.05);
      ear.rotation.z = side * -0.4;
      headGroup.add(ear);
    }
    sheep.add(headGroup);

    const sc = 0.88 + seeded(seedIdx * 17) * 0.24;
    sheep.scale.setScalar(sc);
    const isWalking = (seedIdx - 1) % 2 === 0;
    const basePitch = isWalking ? 0.08 : 0.56;
    headGroup.rotation.x = basePitch;
    const initAng = seeded(seedIdx * 41 + 7) * Math.PI * 2;
    const initDist = 2.5 + seeded(seedIdx * 53 + 3) * 4.2;
    const tx = homeX + Math.cos(initAng) * initDist;
    const tz = homeZ + Math.sin(initAng) * initDist;
    sheep.position.set(homeX, sampleY(homeX, homeZ), homeZ);
    sheep.rotation.y = initAng;

    grazingAnimals.push({
      headGroup,
      phase: seeded(seedIdx * 31) * Math.PI * 2,
      basePitch,
      group: sheep,
      legs,
      homeX,
      homeZ,
      x: homeX,
      z: homeZ,
      yaw: initAng,
      targetX: tx,
      targetZ: tz,
      walkTimer: 2 + seeded(seedIdx * 61 + 9) * 10,
      isWalking,
      stridePhase: seeded(seedIdx * 71) * Math.PI * 2,
      seed: seedIdx * 19.7,
    });
    return sheep;
  };

  const sheepSpots: [number, number][] = [
    [-136.0, 12.0],
    [-141.5, 17.5],
    [-131.0, 20.5],
    [-145.5, 25.0],
    [-134.0, 29.0],
    [-126.5, 23.0],
    [-139.0, 34.5],
  ];
  sheepSpots.forEach(([sx, sz], idx) => {
    const sh = buildSheep(idx + 1, sx, sz);
    group.add(sh);
  });

  // Festive Christmas Reindeer (shown when Christmas mode is toggled on)
  const christmasReindeerGroup = new THREE.Group();
  christmasReindeerGroup.name = 'ChristmasReindeerGroup';
  christmasReindeerGroup.visible = false;
  group.add(christmasReindeerGroup);

  const buildReindeer = (isRudolph: boolean): THREE.Group => {
    const deer = new THREE.Group();
    const coatMat = new THREE.MeshStandardMaterial({ color: 0x7a4e32, roughness: 0.82 });
    const creamMat = new THREE.MeshStandardMaterial({ color: 0xdccbb2, roughness: 0.86 });
    const antlerMat = new THREE.MeshStandardMaterial({ color: 0xc8b596, roughness: 0.78 });
    const noseMat = isRudolph
      ? new THREE.MeshStandardMaterial({
          color: 0xff2222,
          emissive: new THREE.Color(0xff1414),
          emissiveIntensity: 1.5,
          toneMapped: false,
        })
      : new THREE.MeshStandardMaterial({ color: 0x261e1a, roughness: 0.6 });

    const body = new THREE.Mesh(new THREE.SphereGeometry(0.40, 10, 8), coatMat);
    body.scale.set(0.76, 0.78, 1.55);
    body.position.set(0, 0.88, 0);
    body.castShadow = true;
    deer.add(body);

    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.27, 8, 7), creamMat);
    chest.scale.set(0.86, 1.0, 0.9);
    chest.position.set(0, 0.90, 0.45);
    deer.add(chest);

    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.22, 6), creamMat);
    tail.rotation.x = -0.9;
    tail.position.set(0, 1.02, -0.62);
    deer.add(tail);

    const legGeom = new THREE.CylinderGeometry(0.048, 0.036, 0.72, 6);
    for (const lx of [-0.17, 0.17]) {
      for (const lz of [-0.36, 0.36]) {
        const leg = new THREE.Mesh(legGeom, coatMat);
        leg.position.set(lx, 0.36, lz);
        leg.castShadow = true;
        deer.add(leg);
      }
    }

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.06, 0.52);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 0.52, 8), coatMat);
    neck.rotation.x = 0.28;
    neck.position.set(0, 0.22, 0.10);
    neck.castShadow = true;
    headGroup.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 9, 7), coatMat);
    head.scale.set(0.82, 0.85, 1.38);
    head.position.set(0, 0.48, 0.24);
    headGroup.add(head);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), noseMat);
    nose.position.set(0, 0.46, 0.46);
    headGroup.add(nose);

    for (const side of [-1, 1]) {
      const mainBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.54, 5), antlerMat);
      mainBeam.position.set(side * 0.14, 0.78, 0.15);
      mainBeam.rotation.z = side * -0.44;
      mainBeam.rotation.x = -0.25;
      headGroup.add(mainBeam);

      const tine = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.02, 0.24, 5), antlerMat);
      tine.position.set(side * 0.21, 0.84, 0.24);
      tine.rotation.z = side * -0.2;
      tine.rotation.x = 0.45;
      headGroup.add(tine);
    }

    deer.add(headGroup);
    grazingAnimals.push({
      headGroup,
      phase: isRudolph ? 0.5 : 2.1,
      basePitch: isRudolph ? -0.05 : 0.22,
    });
    return deer;
  };

  const reindeerSpots: [number, number, number, boolean][] = [
    [-37.5, -31.5, 0.9, true],
    [-42.0, -34.5, 0.5, false],
    [-34.5, -36.5, 1.4, false],
    [-40.5, -28.0, 2.2, false],
  ];
  reindeerSpots.forEach(([rx, rz, rotY, isRudolph]) => {
    const rd = buildReindeer(isRudolph);
    rd.position.set(rx, sampleY(rx, rz), rz);
    rd.rotation.y = rotY;
    christmasReindeerGroup.add(rd);
  });

  // -------------------------------------------------------------------------
  // 6. Subtle Mystical Valley Mist & Sunlit Garden Motes
  // -------------------------------------------------------------------------
  const glowTex = createSoftGlowTexture();

  // Low valley mist wisps hovering gently over stream, pond, and garden hollows
  interface MistWisp {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    baseX: number;
    baseZ: number;
    phase: number;
    speed: number;
    baseOpacity: number;
  }
  const mistWisps: MistWisp[] = [];
  const mistAnchors: [number, number, number, number][] = [
    [-34, -46, 36, 0.09],
    [-26, -62, 32, 0.085],
    [-16, -98, 28, 0.08],
    [16, -86, 38, 0.09],
    [48, -36, 44, 0.095],
    [82, 14, 46, 0.10],
    [102, 86, 54, 0.115],
    [126, 128, 50, 0.115],
    [76, 108, 42, 0.105],
    [-46, -124, 34, 0.085],
    [-64, -95, 36, 0.085],
    [-22, -24, 34, 0.085],
    [54, 78, 38, 0.10],
    [138, 95, 42, 0.10],
  ];
  const mistGeom = new THREE.PlaneGeometry(1, 1);
  mistGeom.rotateX(-Math.PI / 2);

  mistAnchors.forEach(([mx, mz, scale, op], idx) => {
    const mat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: 0xf4efe4,
      transparent: true,
      opacity: op,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(mistGeom, mat);
    const my = sampleY(mx, mz) + 1.4 + (idx % 3) * 0.65;
    mesh.position.set(mx, my, mz);
    mesh.scale.set(scale, 1, scale * 0.72);
    group.add(mesh);
    mistWisps.push({
      mesh,
      mat,
      baseX: mx,
      baseZ: mz,
      phase: idx * 1.37,
      speed: 0.22 + (idx % 4) * 0.07,
      baseOpacity: op,
    });
  });

  // -------------------------------------------------------------------------
  // 7. 3D Falling Rain & Drifting Snow Systems
  // -------------------------------------------------------------------------
  const rainCount = isCastTv ? 800 : 1600;
  const rainPositions = new Float32Array(rainCount * 6); // 2 vertices per streak
  const rainSeeds = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    const rx = -130 + seeded(i * 11 + 1) * 260;
    const ry = seeded(i * 17 + 2) * 80;
    const rz = -175 + seeded(i * 23 + 3) * 280;
    rainSeeds[i * 3] = rx;
    rainSeeds[i * 3 + 1] = ry;
    rainSeeds[i * 3 + 2] = rz;
    rainPositions[i * 6] = rx;
    rainPositions[i * 6 + 1] = ry;
    rainPositions[i * 6 + 2] = rz;
    rainPositions[i * 6 + 3] = rx;
    rainPositions[i * 6 + 4] = ry + 1.65;
    rainPositions[i * 6 + 5] = rz;
  }
  const rainGeom = new THREE.BufferGeometry();
  rainGeom.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xcfdce8,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeom, rainMat);
  rainLines.visible = false;
  rainLines.frustumCulled = false;
  group.add(rainLines);

  const snowCount = isCastTv ? 1600 : 4200;
  const snowPositions = new Float32Array(snowCount * 3);
  const snowSeeds = new Float32Array(snowCount * 3);
  for (let i = 0; i < snowCount; i++) {
    const heroFocus = i < 2000;
    const sx = heroFocus
      ? -115 + seeded(i * 31 + 1) * 160
      : -155 + seeded(i * 31 + 1) * 310;
    const sy = seeded(i * 37 + 2) * (heroFocus ? 68 : 82);
    const sz = heroFocus
      ? -155 + seeded(i * 41 + 3) * 170
      : -185 + seeded(i * 41 + 3) * 330;
    snowSeeds[i * 3] = sx;
    snowSeeds[i * 3 + 1] = sy;
    snowSeeds[i * 3 + 2] = sz;
    snowPositions[i * 3] = sx;
    snowPositions[i * 3 + 1] = sy;
    snowPositions[i * 3 + 2] = sz;
  }
  const snowGeom = new THREE.BufferGeometry();
  snowGeom.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
  const snowMat = new THREE.PointsMaterial({
    map: glowTex,
    color: 0xf4f8fc,
    size: 0.92,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const snowPoints = new THREE.Points(snowGeom, snowMat);
  snowPoints.visible = false;
  snowPoints.frustumCulled = false;
  group.add(snowPoints);

  // -------------------------------------------------------------------------
  // 8. A46 Main Road Tarmac Surface & Occasional Moving Traffic (UK Left-Hand Lanes)
  // -------------------------------------------------------------------------
  const roadTex = createAsphaltRoadTexture();
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex.map,
    roughnessMap: roadTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
    envMapIntensity: 0.35,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const roadPts = extendedRoadPts;
  if (roadPts.length >= 2) {
    const subRoadPts: [number, number][] = [];
    for (let i = 0; i < roadPts.length - 1; i++) {
      const [ax, az] = roadPts[i];
      const [bx, bz] = roadPts[i + 1];
      const segDist = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.ceil(segDist / 2.5));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const rx = ax + (bx - ax) * t;
        const rz = az + (bz - az) * t;
        subRoadPts.push([rx, rz]);
      }
    }
    const [ex, ez] = roadPts[roadPts.length - 1];
    subRoadPts.push([ex, ez]);

    if (subRoadPts.length >= 2) {
      const rVerts: number[] = [];
      const rUvs: number[] = [];
      const rIdx: number[] = [];
      const roadHalfW = 3.6;
      let rDist = 0;

      for (let i = 0; i < subRoadPts.length; i++) {
        const p = subRoadPts[i];
        const prev = subRoadPts[Math.max(0, i - 1)];
        const next = subRoadPts[Math.min(subRoadPts.length - 1, i + 1)];
        const dx = next[0] - prev[0];
        const dz = next[1] - prev[1];
        const l = Math.hypot(dx, dz) || 1;
        const nx = -dz / l;
        const nz = dx / l;
        if (i > 0) rDist += Math.hypot(p[0] - prev[0], p[1] - prev[1]);

        const lx = p[0] + nx * roadHalfW;
        const lz = p[1] + nz * roadHalfW;
        const rx = p[0] - nx * roadHalfW;
        const rz = p[1] - nz * roadHalfW;

        const yMid = sampleY(p[0], p[1]);
        const yLeftSample = sampleY(lx, lz);
        const yRightSample = sampleY(rx, rz);
        const outDistTile = Math.max(Math.abs(p[0]) - 176, Math.abs(p[1]) - 196);
        const outerBlend = THREE.MathUtils.smoothstep(outDistTile, 0, 16);
        const flatY = Math.max(yMid, (yLeftSample + yRightSample) * 0.5) + 0.16;
        const outerYLeft = yLeftSample + 0.24;
        const outerYRight = yRightSample + 0.24;
        const outerYMid = Math.max(yMid + 0.28, (outerYLeft + outerYRight) * 0.5 + 0.04);

        const yL = THREE.MathUtils.lerp(flatY, outerYLeft, outerBlend);
        const yC = THREE.MathUtils.lerp(flatY, outerYMid, outerBlend);
        const yR = THREE.MathUtils.lerp(flatY, outerYRight, outerBlend);

        rVerts.push(lx, yL, lz);
        rVerts.push(p[0], yC, p[1]);
        rVerts.push(rx, yR, rz);
        rUvs.push(0, rDist / 14.0, 0.5, rDist / 14.0, 1, rDist / 14.0);

        if (i < subRoadPts.length - 1) {
          const b = i * 3;
          const n = (i + 1) * 3;
          rIdx.push(b, n, b + 1, b + 1, n, n + 1, b + 1, n + 1, b + 2, b + 2, n + 1, n + 2);
        }
      }

      const roadGeom = new THREE.BufferGeometry();
      roadGeom.setAttribute('position', new THREE.Float32BufferAttribute(rVerts, 3));
      roadGeom.setAttribute('uv', new THREE.Float32BufferAttribute(rUvs, 2));
      roadGeom.setIndex(rIdx);
      roadGeom.computeVertexNormals();
      const roadMesh = new THREE.Mesh(roadGeom, roadMat);
      roadMesh.receiveShadow = true;
      group.add(roadMesh);
    }
  }

  const trafficGroup = new THREE.Group();
  trafficGroup.name = 'A46TrafficGroup';
  group.add(trafficGroup);

  const cumDist: number[] = [0];
  for (let i = 1; i < roadPts.length; i++) {
    const dx = roadPts[i][0] - roadPts[i - 1][0];
    const dz = roadPts[i][1] - roadPts[i - 1][1];
    cumDist.push(cumDist[i - 1] + Math.hypot(dx, dz));
  }
  const roadTotalLen = cumDist[cumDist.length - 1] ?? 0;

  const sampleRoad = (sDist: number) => {
    const s = Math.max(0, Math.min(roadTotalLen, sDist));
    let idx = 0;
    while (idx < cumDist.length - 2 && cumDist[idx + 1] < s) idx++;
    const segLen = Math.max(0.001, cumDist[idx + 1] - cumDist[idx]);
    const t = (s - cumDist[idx]) / segLen;
    const p0 = roadPts[idx];
    const p1 = roadPts[idx + 1];
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const l = Math.hypot(dx, dz) || 1;
    return {
      x: p0[0] + dx * t,
      z: p0[1] + dz * t,
      tx: dx / l,
      tz: dz / l,
    };
  };

  interface TrafficCar {
    mesh: THREE.Group;
    dir: 1 | -1;
    speed: number;
    phase: number;
    cycleLen?: number;
    isBus?: boolean;
  }
  const trafficCars: TrafficCar[] = [];
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xfff5d6,
    emissive: new THREE.Color(0xffefc2),
    emissiveIntensity: 1.0,
    roughness: 0.2,
    toneMapped: false,
  });

  const createHeadlightPoolTexture = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 256, 256);
      // Two overlapping dipped-beam pools expanding from near the front bumper (top y~22) ahead along +Z (bottom)
      for (const cx of [102, 154]) {
        ctx.save();
        ctx.translate(cx, 128);
        ctx.scale(1.0, 2.2);
        const grad = ctx.createRadialGradient(0, -48, 2, 0, -2, 54);
        grad.addColorStop(0.0, 'rgba(255, 246, 214, 0.92)');
        grad.addColorStop(0.28, 'rgba(255, 240, 196, 0.52)');
        grad.addColorStop(0.65, 'rgba(255, 232, 175, 0.18)');
        grad.addColorStop(1.0, 'rgba(255, 230, 170, 0.0)');
        ctx.fillStyle = grad;
        ctx.fillRect(-140, -140, 280, 280);
        ctx.restore();
      }
      // Fade cleanly to 0 before all canvas edges so no rectangular boundary is ever visible
      const img = ctx.getImageData(0, 0, 256, 256);
      for (let py = 0; py < 256; py++) {
        const topFade = Math.min(1, py / 22);
        const botFade = Math.min(1, (255 - py) / 36);
        for (let px = 0; px < 256; px++) {
          const sideFade = Math.min(1, Math.min(px, 255 - px) / 28);
          const idx = (py * 256 + px) * 4 + 3;
          img.data[idx] = Math.round(img.data[idx] * topFade * botFade * sideFade);
        }
      }
      ctx.putImageData(img, 0, 0);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  const createHeadlightConeTexture = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 0, 128);
      grad.addColorStop(0.0, 'rgba(255, 246, 214, 0.95)');
      grad.addColorStop(0.35, 'rgba(255, 240, 195, 0.40)');
      grad.addColorStop(0.78, 'rgba(255, 234, 180, 0.08)');
      grad.addColorStop(1.0, 'rgba(255, 234, 180, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 128);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  const headlightPoolMat = new THREE.MeshBasicMaterial({
    map: createHeadlightPoolTexture(),
    color: 0xfff3d4,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const headlightConeMat = new THREE.MeshBasicMaterial({
    map: createHeadlightConeTexture(),
    color: 0xfff3d4,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const carPoolGeom = new THREE.PlaneGeometry(6.2, 13.0);
  carPoolGeom.rotateX(-Math.PI / 2);
  const busPoolGeom = new THREE.PlaneGeometry(7.2, 15.0);
  busPoolGeom.rotateX(-Math.PI / 2);
  const coneGeom = new THREE.ConeGeometry(1.05, 6.2, 12, 1, true);
  coneGeom.translate(0, -3.1, 0);
  coneGeom.rotateX(-Math.PI / 2 + 0.10);
  const headlightBeams: THREE.Object3D[] = [];
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xb80808,
    emissive: new THREE.Color(0xff0a06),
    emissiveIntensity: 1.0,
    roughness: 0.25,
    toneMapped: false,
  });
  const busInteriorMat = new THREE.MeshStandardMaterial({
    color: 0x222c36,
    emissive: new THREE.Color(0xffdca0),
    emissiveIntensity: 0.0,
    roughness: 0.25,
    metalness: 0.15,
  });

  if (roadTotalLen > 40) {
    const carConfigs: { color: number; dir: 1 | -1; speed: number; phase: number }[] = [
      { color: 0x26354a, dir: 1, speed: 16.5, phase: 40 },
      { color: 0x9ca3ab, dir: 1, speed: 18.2, phase: 350 },
      { color: 0x3b4d63, dir: 1, speed: 17.4, phase: 680 },
      { color: 0x4f5a47, dir: 1, speed: 16.8, phase: 1010 },
      { color: 0x244234, dir: -1, speed: 17.0, phase: 160 },
      { color: 0x5c242b, dir: -1, speed: 15.8, phase: 480 },
      { color: 0x383d44, dir: -1, speed: 18.8, phase: 810 },
      { color: 0x6e737b, dir: -1, speed: 16.2, phase: 1140 },
    ];
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.85 });
    const cabinGlassMat = new THREE.MeshStandardMaterial({ color: 0x1d2730, roughness: 0.15, metalness: 0.4 });
    const wheelGeom = new THREE.CylinderGeometry(0.32, 0.32, 0.22, 10);
    wheelGeom.rotateZ(Math.PI / 2);

    for (const cfg of carConfigs) {
      const car = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({
        color: cfg.color,
        roughness: 0.36,
        metalness: 0.45,
      });

      const body = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.56, 4.1), bodyMat);
      body.position.y = 0.52;
      body.castShadow = true;
      car.add(body);

      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.46, 2.05), bodyMat);
      cabin.position.set(0, 1.01, -0.15);
      cabin.castShadow = true;
      car.add(cabin);

      const glassBand = new THREE.Mesh(new THREE.BoxGeometry(1.51, 0.32, 1.92), cabinGlassMat);
      glassBand.position.set(0, 1.0, -0.15);
      car.add(glassBand);

      for (const wx of [-0.84, 0.84]) {
        for (const wz of [-1.25, 1.25]) {
          const wh = new THREE.Mesh(wheelGeom, wheelMat);
          wh.position.set(wx, 0.32, wz);
          car.add(wh);
        }
      }

      // Headlights (+Z front) & Taillights (-Z rear)
      const carPool = new THREE.Mesh(carPoolGeom, headlightPoolMat);
      carPool.position.set(0, 0.16, 2.05 + 6.3);
      carPool.renderOrder = 3;
      carPool.visible = false;
      headlightBeams.push(carPool);
      car.add(carPool);

      for (const lx of [-0.58, 0.58]) {
        const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.08), headMat);
        hl.position.set(lx, 0.54, 2.05);
        car.add(hl);

        const cone = new THREE.Mesh(coneGeom, headlightConeMat);
        cone.position.set(lx, 0.54, 2.05);
        cone.renderOrder = 3;
        cone.visible = false;
        headlightBeams.push(cone);
        car.add(cone);

        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.08), tailMat);
        tl.position.set(lx, 0.56, -2.05);
        car.add(tl);
      }

      trafficGroup.add(car);
      trafficCars.push({ mesh: car, dir: cfg.dir, speed: cfg.speed, phase: cfg.phase });
    }

    // Occasional Double-Decker Bus (Stagecoach blue/navy/yellow swoosh livery, ~15 min cycle)
    {
      const bus = new THREE.Group();
      const busBlueMat = new THREE.MeshStandardMaterial({
        color: 0x2654c8,
        roughness: 0.36,
        metalness: 0.22,
      });
      const busNavyMat = new THREE.MeshStandardMaterial({
        color: 0x182b6e,
        roughness: 0.42,
        metalness: 0.18,
      });
      const busRoofMat = new THREE.MeshStandardMaterial({
        color: 0x244ec0,
        roughness: 0.44,
        metalness: 0.16,
      });
      const busWhiteLineMat = new THREE.MeshStandardMaterial({
        color: 0xf4f6fa,
        roughness: 0.45,
      });
      const busYellowMat = new THREE.MeshStandardMaterial({
        color: 0xf7cf14,
        roughness: 0.36,
        metalness: 0.1,
        side: THREE.DoubleSide,
      });
      const busFrameMat = new THREE.MeshStandardMaterial({
        color: 0x1b1e24,
        roughness: 0.55,
      });

      // Stagecoach logo decal texture (beachball emblem + white wordmark)
      const logoCanvas = document.createElement('canvas');
      logoCanvas.width = 256;
      logoCanvas.height = 64;
      const lCtx = logoCanvas.getContext('2d');
      if (lCtx) {
        lCtx.clearRect(0, 0, 256, 64);
        // Circle beachball mark
        const cx = 30;
        const cy = 32;
        const r = 17;
        lCtx.fillStyle = '#f5f7fb';
        lCtx.beginPath();
        lCtx.arc(cx, cy, r + 2, 0, Math.PI * 2);
        lCtx.fill();
        const slices: [number, number, string][] = [
          [-Math.PI * 0.65, Math.PI * 0.05, '#e83e2b'],
          [Math.PI * 0.05, Math.PI * 0.72, '#1f53c8'],
          [Math.PI * 0.72, Math.PI * 1.35, '#f5a614'],
        ];
        for (const [a0, a1, col] of slices) {
          lCtx.fillStyle = col;
          lCtx.beginPath();
          lCtx.moveTo(cx, cy);
          lCtx.arc(cx, cy, r, a0, a1);
          lCtx.closePath();
          lCtx.fill();
        }
        lCtx.fillStyle = '#ffffff';
        lCtx.font = 'italic bold 31px sans-serif';
        lCtx.textBaseline = 'middle';
        lCtx.fillText('Stagecoach', 56, 33);
      }
      const stagecoachLogoTex = new THREE.CanvasTexture(logoCanvas);
      stagecoachLogoTex.colorSpace = THREE.SRGBColorSpace;
      const stagecoachLogoMat = new THREE.MeshBasicMaterial({
        map: stagecoachLogoTex,
        transparent: true,
        depthWrite: false,
      });

      // Front LED destination display texture ("Cheltenham 91")
      const destCanvas = document.createElement('canvas');
      destCanvas.width = 256;
      destCanvas.height = 64;
      const dCtx = destCanvas.getContext('2d');
      if (dCtx) {
        dCtx.fillStyle = '#0c0f12';
        dCtx.fillRect(0, 0, 256, 64);
        dCtx.fillStyle = '#c8d94a';
        dCtx.font = 'bold 28px sans-serif';
        dCtx.textAlign = 'center';
        dCtx.textBaseline = 'middle';
        dCtx.fillText('Cheltenham 91', 128, 34);
      }
      const destTex = new THREE.CanvasTexture(destCanvas);
      destTex.colorSpace = THREE.SRGBColorSpace;
      const destMat = new THREE.MeshBasicMaterial({ map: destTex });

      // Front registration plate texture ("W626 RND")
      const plateCanvas = document.createElement('canvas');
      plateCanvas.width = 128;
      plateCanvas.height = 32;
      const pCtx = plateCanvas.getContext('2d');
      if (pCtx) {
        pCtx.fillStyle = '#f2f3f5';
        pCtx.fillRect(0, 0, 128, 32);
        pCtx.fillStyle = '#14171a';
        pCtx.font = 'bold 20px monospace';
        pCtx.textAlign = 'center';
        pCtx.textBaseline = 'middle';
        pCtx.fillText('W626 RND', 64, 17);
      }
      const plateTex = new THREE.CanvasTexture(plateCanvas);
      plateTex.colorSpace = THREE.SRGBColorSpace;
      const plateMat = new THREE.MeshBasicMaterial({ map: plateTex });

      // Main royal blue body, deep navy lower skirt & white pinstripe
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.45, 3.85, 10.2), busBlueMat);
      chassis.position.y = 2.38;
      chassis.castShadow = true;
      bus.add(chassis);

      const lowerSkirt = new THREE.Mesh(new THREE.BoxGeometry(2.465, 0.54, 10.22), busNavyMat);
      lowerSkirt.position.y = 0.72;
      bus.add(lowerSkirt);

      const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.48, 0.22, 0.24), busBlueMat);
      frontBumper.position.set(0, 0.62, 5.04);
      bus.add(frontBumper);

      const skirtStripe = new THREE.Mesh(new THREE.BoxGeometry(2.47, 0.055, 10.23), busWhiteLineMat);
      skirtStripe.position.y = 1.01;
      bus.add(skirtStripe);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.16, 10.0), busRoofMat);
      roof.position.y = 4.35;
      bus.add(roof);

      // Front & rear signature Stagecoach yellow swooshes on both sides
      const frontSwooshShape = new THREE.Shape();
      frontSwooshShape.moveTo(4.65, 2.22);
      frontSwooshShape.quadraticCurveTo(3.75, 2.58, 2.75, 2.86);
      frontSwooshShape.lineTo(3.05, 2.86);
      frontSwooshShape.quadraticCurveTo(3.92, 2.52, 4.65, 2.04);
      frontSwooshShape.closePath();
      const frontSwooshGeom = new THREE.ShapeGeometry(frontSwooshShape, 12);
      frontSwooshGeom.rotateY(-Math.PI / 2);

      const rearSwooshShape = new THREE.Shape();
      rearSwooshShape.moveTo(0.25, 1.03);
      rearSwooshShape.quadraticCurveTo(-2.4, 1.16, -4.35, 1.98);
      rearSwooshShape.quadraticCurveTo(-4.72, 2.24, -4.92, 2.84);
      rearSwooshShape.lineTo(-4.74, 2.84);
      rearSwooshShape.quadraticCurveTo(-4.42, 1.72, -3.15, 1.24);
      rearSwooshShape.quadraticCurveTo(-1.55, 1.03, 0.25, 1.03);
      rearSwooshShape.closePath();
      const rearSwooshGeom = new THREE.ShapeGeometry(rearSwooshShape, 16);
      rearSwooshGeom.rotateY(-Math.PI / 2);

      const cantrailFrontGeom = new THREE.BoxGeometry(0.02, 0.14, 1.45);
      const cantrailRearGeom = new THREE.BoxGeometry(0.02, 0.14, 0.85);
      for (const side of [-1, 1]) {
        const sx = side * 1.236;
        const fSw = new THREE.Mesh(frontSwooshGeom, busYellowMat);
        fSw.position.x = sx;
        bus.add(fSw);

        const rSw = new THREE.Mesh(rearSwooshGeom, busYellowMat);
        rSw.position.x = sx;
        bus.add(rSw);

        const cFront = new THREE.Mesh(cantrailFrontGeom, busYellowMat);
        cFront.position.set(sx, 4.22, 2.55);
        bus.add(cFront);

        const cRear = new THREE.Mesh(cantrailRearGeom, busYellowMat);
        cRear.position.set(sx, 4.22, -4.45);
        bus.add(cRear);

        const sideLogo = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 0.36), stagecoachLogoMat);
        sideLogo.position.set(side * 1.242, 1.32, 0.95);
        sideLogo.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        bus.add(sideLogo);
      }

      // Dark window frame bands behind separate panes for crisp rubber gaskets
      const upperFrameBand = new THREE.Mesh(new THREE.BoxGeometry(2.465, 0.9, 9.05), busFrameMat);
      upperFrameBand.position.set(0, 3.32, 0.0);
      bus.add(upperFrameBand);

      const lowerFrameBand = new THREE.Mesh(new THREE.BoxGeometry(2.465, 0.88, 7.65), busFrameMat);
      lowerFrameBand.position.set(0, 1.66, -0.7);
      bus.add(lowerFrameBand);

      // Separate passenger window panes (with body pillars between) & front windscreens
      const upperPaneGeom = new THREE.BoxGeometry(2.485, 0.78, 1.12);
      for (const pz of [-3.75, -2.25, -0.75, 0.75, 2.25, 3.75]) {
        const pane = new THREE.Mesh(upperPaneGeom, busInteriorMat);
        pane.position.set(0, 3.32, pz);
        bus.add(pane);
      }

      const lowerPaneGeom = new THREE.BoxGeometry(2.485, 0.76, 1.12);
      for (const pz of [-3.75, -2.25, -0.75, 0.75, 2.25]) {
        const pane = new THREE.Mesh(lowerPaneGeom, busInteriorMat);
        pane.position.set(0, 1.66, pz);
        bus.add(pane);
      }
      const cabSideGlass = new THREE.Mesh(new THREE.BoxGeometry(2.485, 0.84, 0.92), busInteriorMat);
      cabSideGlass.position.set(0, 1.68, 3.95);
      bus.add(cabSideGlass);

      // Front windscreens, destination box, nose Stagecoach badge & plate
      const frontPaneGeom = new THREE.BoxGeometry(0.96, 0.82, 0.08);
      for (const fx of [-0.56, 0.56]) {
        const fLower = new THREE.Mesh(frontPaneGeom, busInteriorMat);
        fLower.position.set(fx, 1.68, 5.08);
        bus.add(fLower);
        const fUpper = new THREE.Mesh(frontPaneGeom, busInteriorMat);
        fUpper.position.set(fx, 3.32, 5.08);
        bus.add(fUpper);
      }

      const destBox = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.44, 0.08), busFrameMat);
      destBox.position.set(0, 2.48, 5.08);
      bus.add(destBox);
      const destScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.88, 0.34), destMat);
      destScreen.position.set(0, 2.48, 5.125);
      bus.add(destScreen);

      const frontLogo = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 0.25), stagecoachLogoMat);
      frontLogo.position.set(0, 0.92, 5.115);
      bus.add(frontLogo);

      const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.13), plateMat);
      frontPlate.position.set(0, 0.57, 5.165);
      bus.add(frontPlate);

      const busWheelGeom = new THREE.CylinderGeometry(0.46, 0.46, 0.30, 12);
      busWheelGeom.rotateZ(Math.PI / 2);
      for (const wx of [-1.14, 1.14]) {
        for (const wz of [-3.1, 3.1]) {
          const wh = new THREE.Mesh(busWheelGeom, wheelMat);
          wh.position.set(wx, 0.46, wz);
          bus.add(wh);
        }
      }

      const busPool = new THREE.Mesh(busPoolGeom, headlightPoolMat);
      busPool.position.set(0, 0.18, 5.11 + 7.3);
      busPool.renderOrder = 3;
      busPool.visible = false;
      headlightBeams.push(busPool);
      bus.add(busPool);

      const roundHlGeom = new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12);
      roundHlGeom.rotateX(Math.PI / 2);
      for (const lx of [-0.82, 0.82]) {
        const hl = new THREE.Mesh(roundHlGeom, headMat);
        hl.position.set(lx, 0.82, 5.11);
        bus.add(hl);

        const cone = new THREE.Mesh(coneGeom, headlightConeMat);
        cone.position.set(lx, 0.82, 5.11);
        cone.renderOrder = 3;
        cone.visible = false;
        headlightBeams.push(cone);
        bus.add(cone);

        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.08), tailMat);
        tl.position.set(lx, 0.86, -5.11);
        bus.add(tl);
      }

      trafficGroup.add(bus);
      trafficCars.push({
        mesh: bus,
        dir: 1,
        speed: 13.5,
        phase: 80,
        cycleLen: 12150, // 12150m / 13.5 m/s = 900s (15 mins)
        isBus: true,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 8b. Twinkling Christmas Fairy Lights on Select Garden Trees & Stone Wall
  // -------------------------------------------------------------------------
  const christmasLightsGroup = new THREE.Group();
  christmasLightsGroup.name = 'ChristmasTreeLights';
  christmasLightsGroup.visible = false;
  group.add(christmasLightsGroup);

  const christmasTreeTime = { value: 0 };
  const makeChristmasMat = () =>
    new THREE.ShaderMaterial({
      toneMapped: false,
      uniforms: {
        uTime: christmasTreeTime,
      },
      vertexShader: /* glsl */ `
        attribute vec3 aBulbColor;
        uniform float uTime;
        varying vec3 vCol;
        varying float vTwinkle;
        void main() {
          #ifdef USE_INSTANCING
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vec4 centerWp = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          #else
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vec4 centerWp = wp;
          #endif
          vCol = aBulbColor;
          float phase = centerWp.x * 2.9 + centerWp.y * 5.3 + centerWp.z * 2.7;
          vTwinkle = 0.5 + 0.5 * sin(uTime * 2.6 + phase);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vCol;
        varying float vTwinkle;
        void main() {
          gl_FragColor = vec4(vCol * (0.95 + 0.45 * vTwinkle), 1.0);
        }
      `,
    });

  // Pick 8 prominent trees around Mill Gardens, Courtyard, Georgian Mill & Pond edge
  const candidates = site.trees
    .filter((t) => t.height >= 4.0 && Math.hypot(t.x - (-24), t.z - (-80)) < 75)
    .sort((a, b) => {
      const aScore = (a.species === 'conifer' ? 14 : 0) + (a.zone === 'garden' ? 10 : 0) + a.height;
      const bScore = (b.species === 'conifer' ? 14 : 0) + (b.zone === 'garden' ? 10 : 0) + b.height;
      return bScore - aScore;
    });

  const chosenTrees: TreeData[] = [];
  for (const t of candidates) {
    if (chosenTrees.every((c) => Math.hypot(c.x - t.x, c.z - t.z) >= 9.5)) {
      chosenTrees.push(t);
      if (chosenTrees.length >= 8) break;
    }
  }

  interface ChristmasTreeEntry {
    tree: TreeData;
    mesh: THREE.InstancedMesh;
  }
  const christmasTreeEntries: ChristmasTreeEntry[] = [];
  const treeLightMat = makeChristmasMat();

  const multiPalette: [number, number, number][] = [
    [1.0, 0.05, 0.05], // crimson red
    [0.04, 0.96, 0.16], // emerald green
    [0.08, 0.36, 1.0], // royal blue
    [1.0, 0.68, 0.02], // rich gold
    [0.95, 0.06, 0.88], // vivid magenta
    [0.05, 0.88, 1.0], // ice cyan
  ];

  chosenTrees.forEach((t, tIdx) => {
    const bulbs = 56;
    const geom = new THREE.SphereGeometry(0.22, 7, 7);
    const colFloats = new Float32Array(bulbs * 3);
    for (let b = 0; b < bulbs; b++) {
      const [cr, cg, cb] = multiPalette[(tIdx * 2 + b) % multiPalette.length];
      colFloats[b * 3] = cr;
      colFloats[b * 3 + 1] = cg;
      colFloats[b * 3 + 2] = cb;
    }
    geom.setAttribute('aBulbColor', new THREE.InstancedBufferAttribute(colFloats, 3));

    const im = new THREE.InstancedMesh(geom, treeLightMat, bulbs);
    for (let b = 0; b < bulbs; b++) {
      const frac = b / (bulbs - 1);
      const theta = frac * Math.PI * 2 * 4.8 + tIdx * 1.1;
      const ly = t.y + t.height * TREE_SCALE * (0.32 + frac * 0.62);
      const taper =
        t.species === 'conifer'
          ? 1.0 - frac * 0.78
          : Math.sin((0.15 + frac * 0.8) * Math.PI) * 0.96;
      const r = t.radius * TREE_SCALE * 1.18 * Math.max(0.24, taper);
      dummy.position.set(t.x + Math.cos(theta) * r, ly, t.z + Math.sin(theta) * r);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      im.setMatrixAt(b, dummy.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
    christmasLightsGroup.add(im);
    christmasTreeEntries.push({ tree: t, mesh: im });
  });

  // Multi-coloured festoon lights along the Cotswold garden stone wall
  const wallBulbCoords: [number, number, number][] = [];
  for (const wall of site.walls) {
    for (let i = 0; i < wall.length - 1; i++) {
      const a = wall[i];
      const b = wall[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.floor(segLen / 1.5));
      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const wx = a.x + (b.x - a.x) * u;
        const wz = a.z + (b.z - a.z) * u;
        const sag = -Math.sin(u * Math.PI) * 0.08;
        const wy = sampleY(wx, wz) + 1.38 + sag;
        wallBulbCoords.push([wx, wy, wz]);
      }
    }
  }
  if (wallBulbCoords.length > 0) {
    const wallBulbGeom = new THREE.SphereGeometry(0.16, 6, 6);
    const wColFloats = new Float32Array(wallBulbCoords.length * 3);
    wallBulbCoords.forEach((_, idx) => {
      const [cr, cg, cb] = multiPalette[idx % multiPalette.length];
      wColFloats[idx * 3] = cr;
      wColFloats[idx * 3 + 1] = cg;
      wColFloats[idx * 3 + 2] = cb;
    });
    wallBulbGeom.setAttribute('aBulbColor', new THREE.InstancedBufferAttribute(wColFloats, 3));

    const wallMesh = new THREE.InstancedMesh(wallBulbGeom, treeLightMat, wallBulbCoords.length);
    wallBulbCoords.forEach(([wx, wy, wz], idx) => {
      dummy.position.set(wx, wy, wz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      wallMesh.setMatrixAt(idx, dummy.matrix);
    });
    wallMesh.instanceMatrix.needsUpdate = true;
    christmasLightsGroup.add(wallMesh);
  }

  let windPhase = 0;
  let clearViewEnabled = true;
  let snowVisual = 0;
  let activeSeason: Season = 'summer';
  const MILL_FOCUS_POINTS: [number, number, number][] = [
    [-22, 12, -125],
    [-14, 13, -92],
    [-2, 12, -62],
    [-58, 12, -67],
  ];

  // -------------------------------------------------------------------------
  // 9. Seasonal Foliage & Animation Update
  // -------------------------------------------------------------------------
  const cA = new THREE.Color();
  const cB = new THREE.Color();
  const cOut = new THREE.Color();
  const mistDayCol = new THREE.Color(0xf6f0e4);
  const mistDuskCol = new THREE.Color(0x9fb5d6);

  const updateTreeBatchMatrices = (batch: SpeciesBatch, season: Season) => {
    const isWinterDeciduous = season === 'winter' && batch.species !== 'conifer';
    const crownScale = isWinterDeciduous ? 0.68 : 1.0;
    batch.trees.forEach((t, idx) => {
      const v = batch.vis[idx];
      const sx = t.radius * 1.45 * v;
      const sy = t.height * v;
      dummy.position.set(t.x, t.y - 0.15, t.z);
      dummy.rotation.set(0, batch.rotYs[idx], 0);
      dummy.scale.set(sx, sy, sx);
      dummy.updateMatrix();
      batch.trunkMesh.setMatrixAt(idx, dummy.matrix);

      dummy.scale.set(sx * crownScale, sy * crownScale, sx * crownScale);
      dummy.updateMatrix();
      batch.crownMesh.setMatrixAt(idx, dummy.matrix);
    });
    batch.trunkMesh.instanceMatrix.needsUpdate = true;
    batch.crownMesh.instanceMatrix.needsUpdate = true;
  };

  const setSeason = (season: Season) => {
    activeSeason = season;
    const pal = SEASON_PALETTES[season];
    for (const batch of batches) {
      const stops = pal[batch.species];
      const spSeed = batch.species.charCodeAt(0);
      const isSpring = season === 'spring';

      batch.trees.forEach((_, idx) => {
        const u = seeded(idx * 23 + spSeed);
        const pos = u * (stops.length - 1);
        const i0 = Math.floor(pos);
        const i1 = Math.min(stops.length - 1, i0 + 1);
        cOut.setHex(stops[i0]).lerp(cB.setHex(stops[i1]), pos - i0);

        const dh = (seeded(idx * 71 + 3 + spSeed) - 0.5) * (isSpring ? 0.055 : 0.03);
        const ds = (seeded(idx * 97 + 7 + spSeed) - 0.5) * (isSpring ? 0.16 : 0.10);
        const dl = (seeded(idx * 131 + 11 + spSeed) - 0.5) * (isSpring ? 0.13 : 0.08);
        cOut.offsetHSL(dh, ds, dl);

        if (isSpring && (batch.species === 'birch' || batch.species === 'oak')) {
          const blossomRoll = seeded(idx * 173 + 19 + spSeed);
          if (blossomRoll > 0.95) {
            cA.setHex(blossomRoll > 0.975 ? 0xe2cfd2 : 0xd8dec4);
            cOut.lerp(cA, 0.42);
          }
        }
        batch.crownMesh.setColorAt(idx, cOut);
      });
      if (batch.crownMesh.instanceColor) batch.crownMesh.instanceColor.needsUpdate = true;
      updateTreeBatchMatrices(batch, season);
    }

    if (flowerMesh) {
      const flowerColors: Record<Season, number[]> = {
        spring: [0xe9d44c, 0xf2b5c8, 0x628f44],
        summer: [0x9268b8, 0xd85b7a, 0x457d44],
        autumn: [0xc4672c, 0xd49d35, 0x6c5938],
        winter: [0x3d543c, 0x5c574d, 0x4b5c49],
      };
      const cols = flowerColors[season];
      for (let i = 0; i < flowerTransforms.length; i++) {
        cOut.setHex(cols[i % cols.length]);
        flowerMesh.setColorAt(i, cOut);
      }
      if (flowerMesh.instanceColor) flowerMesh.instanceColor.needsUpdate = true;
    }

    if (bushMesh) {
      const bushPal: Record<Season, Record<BushKind, [number, number]>> = {
        spring: {
          garden: [0x386f33, 0x6da64a],
          hedge: [0x2d5c2b, 0x54853e],
          flowering: [0x48823d, 0x7bb054],
          waterside: [0x3e7840, 0x6ca056],
        },
        summer: {
          garden: [0x356930, 0x4d8442],
          hedge: [0x2a5628, 0x3e6f38],
          flowering: [0x3c7238, 0x558c4b],
          waterside: [0x3a7042, 0x528855],
        },
        autumn: {
          garden: [0x9e6f2c, 0xb85828],
          hedge: [0x4f642c, 0x726e2e],
          flowering: [0xb47932, 0x994524],
          waterside: [0x8c7b34, 0x6f7236],
        },
        winter: {
          garden: [0x3b4d37, 0x4f5646],
          hedge: [0x2f492e, 0x3f5638],
          flowering: [0x424d3d, 0x5c5247],
          waterside: [0x484d40, 0x585346],
        },
      };
      const bPal = bushPal[season];
      bushList.forEach((b, idx) => {
        const [hA, hB] = bPal[b.kind];
        cA.setHex(hA);
        cB.setHex(hB);
        cOut.copy(cA).lerp(cB, seeded(idx * 41));
        bushMesh!.setColorAt(idx, cOut);
      });
      if (bushMesh.instanceColor) bushMesh.instanceColor.needsUpdate = true;
    }

    if (blossomMesh) {
      const blCols: Record<Season, number[]> = {
        spring: [0xf7d84c, 0xf6b8cc, 0xfaf5e6],
        summer: [0x9e72c8, 0xe46284, 0x7ca2dc],
        autumn: [0xd4562a, 0xe39b32, 0xa8382b],
        winter: [0x38573b, 0x9c2e33, 0x4e664b],
      };
      const bc = blCols[season];
      for (let i = 0; i < floweringBushes.length * 3; i++) {
        cOut.setHex(bc[i % bc.length]);
        blossomMesh.setColorAt(i, cOut);
      }
      if (blossomMesh.instanceColor) blossomMesh.instanceColor.needsUpdate = true;
    }

    if (grassMesh) {
      const grassPal: Record<Season, [[number, number], [number, number]]> = {
        spring: [[0x5e9c42, 0x78b552], [0x528c3c, 0x6ea64c]],
        summer: [[0x427b35, 0x5a9445], [0x3b6e32, 0x538440]],
        autumn: [[0x728436, 0x998e3b], [0x6e7334, 0x967c38]],
        winter: [[0x4d6044, 0x627054], [0x4b5842, 0x636952]],
      };
      const gp = grassPal[season];
      grassEntries.forEach((ge, idx) => {
        const [hA, hB] = gp[ge.zone === 0 ? 0 : 1];
        cA.setHex(hA);
        cB.setHex(hB);
        cOut.copy(cA).lerp(cB, seeded(idx * 27));
        grassMesh!.setColorAt(idx, cOut);
      });
      if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    }

    if (pondReedsMesh) {
      const reedPal: Record<Season, [number, number]> = {
        spring: [0x5a8c3f, 0x84ad4f],
        summer: [0x3c6b32, 0x5c8a42],
        autumn: [0xa4843a, 0x7a6830],
        winter: [0x7c7155, 0x5d5642],
      };
      const [hA, hB] = reedPal[season];
      cA.setHex(hA);
      cB.setHex(hB);
      for (let i = 0; i < pondReedsMesh.count; i++) {
        cOut.copy(cA).lerp(cB, seeded(i * 37));
        pondReedsMesh.setColorAt(i, cOut);
      }
      if (pondReedsMesh.instanceColor) pondReedsMesh.instanceColor.needsUpdate = true;
    }

    if (pondMarginMesh) {
      const marginPal: Record<Season, [number, number]> = {
        spring: [0x417a3a, 0x6ba04c],
        summer: [0x2e5e32, 0x4d8045],
        autumn: [0x7b6e32, 0x5a6330],
        winter: [0x464e3d, 0x595745],
      };
      const [hA, hB] = marginPal[season];
      cA.setHex(hA);
      cB.setHex(hB);
      for (let i = 0; i < pondMarginMesh.count; i++) {
        cOut.copy(cA).lerp(cB, seeded(i * 43));
        pondMarginMesh.setColorAt(i, cOut);
      }
      if (pondMarginMesh.instanceColor) pondMarginMesh.instanceColor.needsUpdate = true;
    }

    if (pondIrisMesh) {
      pondIrisMesh.visible = season === 'spring' || season === 'summer';
      if (pondIrisMesh.visible) {
        const irisCols =
          season === 'spring' ? [0xf2c938, 0xe8b52c, 0xf7df68] : [0xe8c43a, 0xd87498, 0xd8a832];
        for (let i = 0; i < pondIrisMesh.count; i++) {
          cOut.setHex(irisCols[i % irisCols.length]);
          pondIrisMesh.setColorAt(i, cOut);
        }
        if (pondIrisMesh.instanceColor) pondIrisMesh.instanceColor.needsUpdate = true;
      }
    }

    if (lilyPadMesh) {
      lilyPadMesh.visible = season !== 'winter';
      if (lilyPadMesh.visible) {
        const lilyPal: [number, number] =
          season === 'spring'
            ? [0x44753a, 0x5d8c4a]
            : season === 'summer'
            ? [0x2a5429, 0x3f6e38]
            : [0x5d6832, 0x7b6e32];
        cA.setHex(lilyPal[0]);
        cB.setHex(lilyPal[1]);
        for (let i = 0; i < lilyPadMesh.count; i++) {
          cOut.copy(cA).lerp(cB, seeded(i * 53));
          lilyPadMesh.setColorAt(i, cOut);
        }
        if (lilyPadMesh.instanceColor) lilyPadMesh.instanceColor.needsUpdate = true;
      }
    }

    if (islandMat) {
      const islandTint: Record<Season, number> = {
        spring: 0xb6cb94,
        summer: 0x9fb886,
        autumn: 0xb7a670,
        winter: 0x859376,
      };
      islandMat.color.setHex(islandTint[season]);
    }
  };

  setSeason('summer');

  let currentNightFactor = 0;
  let currentWetness = 0;
  const applySurfaceConditions = () => {
    wallMat.color
      .setHex(0xffffff)
      .lerp(new THREE.Color(0x8c98ad), currentNightFactor)
      .multiplyScalar(1.0 - currentWetness * 0.22);
    roadMat.color
      .setHex(0xffffff)
      .lerp(new THREE.Color(0x5a6475), currentNightFactor)
      .multiplyScalar(1.0 - currentWetness * 0.52);
    roadMat.roughness = 1.0 - currentWetness * 0.66;
    roadMat.envMapIntensity = 0.35 + currentWetness * 1.10;
    gravelPathMat.color
      .setHex(0x9b9282)
      .lerp(new THREE.Color(0x565d6a), currentNightFactor)
      .multiplyScalar(1.0 - currentWetness * 0.46);
    gravelPathMat.roughness = 0.94 - currentWetness * 0.46;
    gravelPathMat.envMapIntensity = 0.25 + currentWetness * 0.55;
  };

  let clearViewAccum = 0.1;
  let lastCvCamX = NaN;
  let lastCvCamY = NaN;
  let lastCvCamZ = NaN;
  let clearViewDirty = true;
  let lastSuppressCv = false;
  let anyTreesFading = false;

  return {
    group,
    update: (
      elapsed: number,
      dt: number,
      sunDir: THREE.Vector3,
      windowGlow: number,
      weather: WeatherState,
      cameraPos: THREE.Vector3,
      _cameraTarget: THREE.Vector3,
      suppressClearView = false,
      hour = 12
    ) => {
      waterUniforms.uTime.value = elapsed;
      waterUniforms.uSunDir.value.copy(sunDir);

      windPhase += dt * (0.75 + weather.windSpeedKmh / 24);
      windUniform.value = windPhase;
      windAmpUniform.value = 0.7 + Math.min(2.2, weather.windSpeedKmh / 16);

      const snowTarget = weather.isSnow ? 1.0 : 0.0;
      snowVisual += (snowTarget - snowVisual) * Math.min(1, dt * 1.4);
      snowDustUniform.value = snowVisual;

      const stepDt = Math.min(dt, 0.1);
      const nightRoostBlend = THREE.MathUtils.smoothstep(currentNightFactor, 0.35, 0.72);
      // Calm sheltered roosting spots on open water just off the pond island (119.5, 113.5)
      const roostSpots: [number, number][] = [
        [111.8, 113.8], // Swan 1
        [113.0, 115.6], // Swan 2
        [112.4, 105.2], // Goose 1
        [113.8, 106.6], // Goose 2
        [114.2, 118.4], // Duck 1
        [115.5, 119.6], // Duck 2
        [113.2, 120.2], // Duck 3
        [116.8, 121.0], // Duck 4
        [118.0, 122.2], // Duck 5
      ];
      for (let w = 0; w < waterfowlList.length; w++) {
        const wf = waterfowlList[w];
        const ang = elapsed * wf.speed * wf.dir + wf.phase;
        const dayX = wf.cx + Math.cos(ang) * wf.rx;
        const dayZ = wf.cz + Math.sin(ang) * wf.rz;
        const [rx, rz] = roostSpots[w % roostSpots.length];
        const roostX = rx + Math.cos(elapsed * 0.12 + wf.phase) * 0.35;
        const roostZ = rz + Math.sin(elapsed * 0.10 + wf.phase) * 0.35;
        const patrolX = THREE.MathUtils.lerp(dayX, roostX, nightRoostBlend);
        const patrolZ = THREE.MathUtils.lerp(dayZ, roostZ, nightRoostBlend);
        let vx = THREE.MathUtils.lerp(-Math.sin(ang) * wf.rx * wf.dir, -Math.sin(elapsed * 0.12 + wf.phase) * 0.04, nightRoostBlend);
        let vz = THREE.MathUtils.lerp(Math.cos(ang) * wf.rz * wf.dir, Math.cos(elapsed * 0.10 + wf.phase) * 0.04, nightRoostBlend);

        if (wf.kind === 'swan') {
          let chasing = false;
          if (nightRoostBlend > 0.35) {
            wf.chaseTimer = 0;
            wf.chaseTargetIdx = undefined;
          } else if (wf.chaseTimer !== undefined && wf.chaseTimer > 0 && wf.chaseTargetIdx !== undefined) {
            const target = waterfowlList[wf.chaseTargetIdx];
            const tdx = target.x - wf.x;
            const tdz = target.z - wf.z;
            const tDist = Math.hypot(tdx, tdz);
            wf.chaseTimer -= stepDt;
            if (wf.chaseTimer > 0 && tDist > 0.6 && tDist <= 16.0) {
              chasing = true;
              const inv = 1 / tDist;
              const speed = 2.5;
              vx = tdx * inv * speed;
              vz = tdz * inv * speed;
              const nx = wf.x + vx * stepDt;
              const nz = wf.z + vz * stepDt;
              if (isValidPondWater(nx, nz)) {
                wf.x = nx;
                wf.z = nz;
              } else {
                const cdx = 100.0 - wf.x;
                const cdz = 112.0 - wf.z;
                const cLen = Math.hypot(cdx, cdz) || 1;
                wf.x += (cdx / cLen) * 0.9 * stepDt;
                wf.z += (cdz / cLen) * 0.9 * stepDt;
              }
            } else {
              wf.chaseTimer = 0;
              wf.chaseTargetIdx = undefined;
              wf.chaseCooldown = 22 + ((w * 7 + elapsed * 3) % 14);
            }
          } else {
            wf.chaseCooldown = (wf.chaseCooldown ?? 0) - stepDt;
            if (wf.chaseCooldown <= 0) {
              let bestIdx = -1;
              let bestDist = 18.0;
              for (let j = 0; j < waterfowlList.length; j++) {
                const cand = waterfowlList[j];
                if (cand.kind !== 'duck') continue;
                const d = Math.hypot(cand.x - wf.x, cand.z - wf.z);
                if (d < bestDist) {
                  bestDist = d;
                  bestIdx = j;
                }
              }
              if (bestIdx >= 0) {
                wf.chaseTargetIdx = bestIdx;
                wf.chaseTimer = 5.5;
                chasing = true;
              } else {
                wf.chaseCooldown = 6.0;
              }
            }
          }

          if (!chasing) {
            const pdx = patrolX - wf.x;
            const pdz = patrolZ - wf.z;
            const pDist = Math.hypot(pdx, pdz);
            if (pDist > 0.25) {
              const spd = Math.min(0.85, pDist * 1.4);
              vx = (pdx / pDist) * spd;
              vz = (pdz / pDist) * spd;
              const nx = wf.x + vx * stepDt;
              const nz = wf.z + vz * stepDt;
              if (isValidPondWater(nx, nz)) {
                wf.x = nx;
                wf.z = nz;
              } else {
                wf.x = patrolX;
                wf.z = patrolZ;
              }
            } else {
              wf.x = patrolX;
              wf.z = patrolZ;
            }
          }

          const flareTarget = chasing ? 1.0 : 0.0;
          wf.wingFlare = (wf.wingFlare ?? 0) + (flareTarget - (wf.wingFlare ?? 0)) * Math.min(1, stepDt * 4.5);
          if (wf.leftWing && wf.rightWing) {
            wf.leftWing.rotation.z = -wf.wingFlare * 0.55;
            wf.leftWing.rotation.x = wf.wingFlare * 0.28;
            wf.rightWing.rotation.z = wf.wingFlare * 0.55;
            wf.rightWing.rotation.x = wf.wingFlare * 0.28;
          }
          if (wf.neckGroup) {
            wf.neckGroup.rotation.x = wf.wingFlare * 0.22;
          }
        } else if (wf.kind === 'duck') {
          for (let j = 0; j < waterfowlList.length; j++) {
            const sw = waterfowlList[j];
            if (sw.kind !== 'swan' || (sw.chaseTimer ?? 0) <= 0) continue;
            const ddx = wf.x - sw.x;
            const ddz = wf.z - sw.z;
            const sDist = Math.hypot(ddx, ddz);
            const triggerDist = sw.chaseTargetIdx === w ? 13.5 : 10.5;
            if (sDist < triggerDist && sDist > 0.05) {
              wf.fleeTimer = 3.5;
              wf.fleeDirX = ddx / sDist;
              wf.fleeDirZ = ddz / sDist;
              break;
            }
          }

          if ((wf.fleeTimer ?? 0) > 0) {
            wf.fleeTimer = (wf.fleeTimer ?? 0) - stepDt;
            const fleeSpeed = 3.2;
            const fdx = wf.fleeDirX ?? 0;
            const fdz = wf.fleeDirZ ?? 1;
            let stepVx = fdx * fleeSpeed;
            let stepVz = fdz * fleeSpeed;
            const nx = wf.x + stepVx * stepDt;
            const nz = wf.z + stepVz * stepDt;
            if (isValidPondWater(nx, nz)) {
              wf.x = nx;
              wf.z = nz;
            } else {
              // Deflect tangentially or back toward open pond center (108, 108)
              const t1x = -fdz;
              const t1z = fdx;
              const p1x = wf.x + t1x * fleeSpeed * stepDt;
              const p1z = wf.z + t1z * fleeSpeed * stepDt;
              const p2x = wf.x - t1x * fleeSpeed * stepDt;
              const p2z = wf.z - t1z * fleeSpeed * stepDt;
              if (isValidPondWater(p1x, p1z)) {
                wf.x = p1x;
                wf.z = p1z;
                stepVx = t1x * fleeSpeed;
                stepVz = t1z * fleeSpeed;
              } else if (isValidPondWater(p2x, p2z)) {
                wf.x = p2x;
                wf.z = p2z;
                stepVx = -t1x * fleeSpeed;
                stepVz = -t1z * fleeSpeed;
              } else {
                const cdx = 108.0 - wf.x;
                const cdz = 108.0 - wf.z;
                const cLen = Math.hypot(cdx, cdz) || 1;
                stepVx = (cdx / cLen) * fleeSpeed;
                stepVz = (cdz / cLen) * fleeSpeed;
                wf.fleeDirX = cdx / cLen;
                wf.fleeDirZ = cdz / cLen;
                wf.x += stepVx * stepDt;
                wf.z += stepVz * stepDt;
              }
            }
            vx = stepVx;
            vz = stepVz;
          } else {
            const pdx = patrolX - wf.x;
            const pdz = patrolZ - wf.z;
            const pDist = Math.hypot(pdx, pdz);
            if (pDist > 0.25) {
              const spd = Math.min(1.1, pDist * 1.5);
              vx = (pdx / pDist) * spd;
              vz = (pdz / pDist) * spd;
              wf.x += vx * stepDt;
              wf.z += vz * stepDt;
            } else {
              wf.x = patrolX;
              wf.z = patrolZ;
            }
          }
        } else {
          const pdx = patrolX - wf.x;
          const pdz = patrolZ - wf.z;
          const pDist = Math.hypot(pdx, pdz);
          if (pDist > 0.25) {
            const spd = Math.min(0.9, pDist * 1.4);
            vx = (pdx / pDist) * spd;
            vz = (pdz / pDist) * spd;
            wf.x += vx * stepDt;
            wf.z += vz * stepDt;
          } else {
            wf.x = patrolX;
            wf.z = patrolZ;
          }
        }

        const targetYaw = Math.atan2(vx, vz);
        let dYaw = targetYaw - wf.yaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        wf.yaw += dYaw * Math.min(1, stepDt * 6.0);

        const isActive = (wf.chaseTimer ?? 0) > 0 || (wf.fleeTimer ?? 0) > 0;
        const bobFreq = isActive ? 7.5 : THREE.MathUtils.lerp(2.5, 1.3, nightRoostBlend);
        const bobAmp = isActive ? 0.032 : THREE.MathUtils.lerp(0.018, 0.008, nightRoostBlend);
        wf.group.position.set(wf.x, wf.baseY + Math.sin(elapsed * bobFreq + wf.phase) * bobAmp, wf.z);
        wf.group.rotation.y = wf.yaw;
        wf.group.rotation.x = Math.sin(elapsed * (isActive ? 6.5 : 2.1) + wf.phase) * (isActive ? 0.08 : 0.04 * (1 - 0.6 * nightRoostBlend));
        if (wf.neckGroup) {
          wf.neckGroup.rotation.x = THREE.MathUtils.lerp(0, 0.42, nightRoostBlend);
        }
      }

      if (christmasLightsGroup.visible) {
        christmasTreeTime.value = elapsed;
      }

      // Dynamic Sightline Tree Auto-Removal (Clear View — only trees directly blocking the mill, skipped in Pan)
      if (suppressClearView !== lastSuppressCv) {
        lastSuppressCv = suppressClearView;
        clearViewDirty = true;
      }
      const effectiveClearView = clearViewEnabled && !suppressClearView;

      clearViewAccum += dt;
      const camMoved =
        Math.abs(cameraPos.x - lastCvCamX) > 0.15 ||
        Math.abs(cameraPos.y - lastCvCamY) > 0.15 ||
        Math.abs(cameraPos.z - lastCvCamZ) > 0.15;
      const recheckClearView = clearViewDirty || (camMoved && clearViewAccum >= 0.065);
      if (recheckClearView) {
        clearViewAccum = 0;
        clearViewDirty = false;
        lastCvCamX = cameraPos.x;
        lastCvCamY = cameraPos.y;
        lastCvCamZ = cameraPos.z;
      }

      if (recheckClearView || anyTreesFading) {
        const fadeStep = Math.min(1, dt * 1.15);
        anyTreesFading = false;

        for (const batch of batches) {
          let changed = false;
          const isWinterDeciduous = activeSeason === 'winter' && batch.species !== 'conifer';
          const crownScale = isWinterDeciduous ? 0.68 : 1.0;

          for (let i = 0; i < batch.trees.length; i++) {
            const t = batch.trees[i];
            if (recheckClearView) {
              let blocked = false;
              const ix = t.x - ISLAND_X;
              const iz = t.z - ISLAND_Z;
              const onPondIsland = ix * ix + iz * iz < 144.0;
              if (effectiveClearView && !onPondIsland) {
                const cdx = t.x - cameraPos.x;
                const cdz = t.z - cameraPos.z;
                // Only shrink trees directly obstructing the sightline corridor to the mill buildings
                for (let f = 0; f < MILL_FOCUS_POINTS.length; f++) {
                  const [fx, fy, fz] = MILL_FOCUS_POINTS[f];
                  const dx = fx - cameraPos.x;
                  const dz = fz - cameraPos.z;
                  const len2 = dx * dx + dz * dz;
                  if (len2 < 25) continue;
                  const proj = (cdx * dx + cdz * dz) / len2;
                  if (proj <= 0.05 || proj >= 0.92) continue;
                  const px = cameraPos.x + proj * dx;
                  const pz = cameraPos.z + proj * dz;
                  const pdx = t.x - px;
                  const pdz = t.z - pz;
                  const perpThresh = t.radius * 0.75 + 2.2;
                  const rayY = cameraPos.y + proj * (fy - cameraPos.y);
                  if (pdx * pdx + pdz * pdz < perpThresh * perpThresh && t.y + t.height > rayY - 1.0) {
                    blocked = true;
                    break;
                  }
                }
              }
              batch.targetVis[i] = blocked ? 0.0 : 1.0;
            }

            const targetVis = batch.targetVis[i];
            const prevVis = batch.vis[i];
            if (Math.abs(targetVis - prevVis) > 0.002) {
              const nextVis = prevVis + (targetVis - prevVis) * fadeStep;
              batch.vis[i] = Math.abs(targetVis - nextVis) < 0.005 ? targetVis : nextVis;
              if (Math.abs(targetVis - batch.vis[i]) > 0.002) anyTreesFading = true;
              const v = batch.vis[i];
              const sx = t.radius * 1.45 * v;
              const sy = t.height * v;
              dummy.position.set(t.x, t.y - 0.15, t.z);
              dummy.rotation.set(0, batch.rotYs[i], 0);
              dummy.scale.set(sx, sy, sx);
              dummy.updateMatrix();
              batch.trunkMesh.setMatrixAt(i, dummy.matrix);

              dummy.scale.set(sx * crownScale, sy * crownScale, sx * crownScale);
              dummy.updateMatrix();
              batch.crownMesh.setMatrixAt(i, dummy.matrix);
              changed = true;
            }
            if (christmasLightsGroup.visible) {
              for (const entry of christmasTreeEntries) {
                if (entry.tree === t) {
                  entry.mesh.visible = batch.vis[i] > 0.35;
                }
              }
            }
          }
          if (changed) {
            batch.trunkMesh.instanceMatrix.needsUpdate = true;
            batch.crownMesh.instanceMatrix.needsUpdate = true;
          }
        }
      }

      // Gentle roaming & grazing for pasture sheep + head nod for Christmas reindeer
      const sDt = Math.min(dt, 0.1);
      const sheepHash = (n: number) => {
        const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
        return s - Math.floor(s);
      };
      for (let g = 0; g < grazingAnimals.length; g++) {
        const ga = grazingAnimals[g];
        if (!ga.group || !ga.legs || ga.homeX === undefined || ga.homeZ === undefined) {
          ga.headGroup.rotation.x = ga.basePitch + Math.sin(elapsed * 1.15 + ga.phase) * 0.14;
          continue;
        }

        if (nightRoostBlend > 0.35) {
          ga.isWalking = false;
        } else {
          ga.walkTimer = (ga.walkTimer ?? 0) - sDt;
          if (ga.walkTimer <= 0) {
            ga.isWalking = !ga.isWalking;
            const h1 = sheepHash((ga.seed ?? g) + elapsed * 0.73);
            const h2 = sheepHash((ga.seed ?? g) * 2.1 + elapsed * 1.37);
            if (ga.isWalking) {
              const ang = h1 * Math.PI * 2;
              const dist = 2.5 + h2 * 4.5;
              ga.targetX = ga.homeX + Math.cos(ang) * dist;
              ga.targetZ = ga.homeZ + Math.sin(ang) * dist;
              ga.walkTimer = 6.0 + h1 * 7.0;
            } else {
              ga.walkTimer = 7.0 + h2 * 10.0;
            }
          }
        }

        if (ga.isWalking && ga.x !== undefined && ga.z !== undefined && ga.targetX !== undefined && ga.targetZ !== undefined) {
          let tdx = ga.targetX - ga.x;
          let tdz = ga.targetZ - ga.z;
          const tDist = Math.hypot(tdx, tdz);
          if (tDist < 0.45) {
            ga.isWalking = false;
            ga.walkTimer = 7.0 + sheepHash((ga.seed ?? g) + elapsed) * 9.0;
          } else {
            let vx = tdx / tDist;
            let vz = tdz / tDist;
            for (let k = 0; k < grazingAnimals.length; k++) {
              if (k === g) continue;
              const other = grazingAnimals[k];
              if (other.x === undefined || other.z === undefined) continue;
              const sdx = ga.x - other.x;
              const sdz = ga.z - other.z;
              const sDist = Math.hypot(sdx, sdz);
              if (sDist > 0.05 && sDist < 1.8) {
                const push = (1.8 - sDist) / 1.8;
                vx += (sdx / sDist) * push * 1.4;
                vz += (sdz / sDist) * push * 1.4;
              }
            }
            const vLen = Math.hypot(vx, vz) || 1;
            const speed = 0.62;
            vx = (vx / vLen) * speed;
            vz = (vz / vLen) * speed;

            const nx = ga.x + vx * sDt;
            const nz = ga.z + vz * sDt;
            if (Math.hypot(nx - ga.homeX, nz - ga.homeZ) <= 7.5) {
              ga.x = nx;
              ga.z = nz;
            }
            const targetYaw = Math.atan2(vx, vz);
            let dYaw = targetYaw - (ga.yaw ?? 0);
            while (dYaw > Math.PI) dYaw -= Math.PI * 2;
            while (dYaw < -Math.PI) dYaw += Math.PI * 2;
            ga.yaw = (ga.yaw ?? 0) + dYaw * Math.min(1, sDt * 4.5);

            ga.group.position.set(ga.x, sampleY(ga.x, ga.z), ga.z);
            ga.group.rotation.y = ga.yaw;

            ga.stridePhase = (ga.stridePhase ?? 0) + sDt * 5.2;
            const swing = Math.sin(ga.stridePhase) * 0.38;
            ga.legs[0].rotation.x = swing;
            ga.legs[3].rotation.x = swing;
            ga.legs[1].rotation.x = -swing;
            ga.legs[2].rotation.x = -swing;

            const walkHead = 0.08 + Math.sin(ga.stridePhase) * 0.05;
            ga.headGroup.rotation.x += (walkHead - ga.headGroup.rotation.x) * Math.min(1, sDt * 5.0);
          }
        }

        if (!ga.isWalking) {
          const sx = ga.x ?? ga.homeX;
          const sz = ga.z ?? ga.homeZ;
          const targetY = sampleY(sx, sz) - 0.24 * nightRoostBlend;
          ga.group.position.y += (targetY - ga.group.position.y) * Math.min(1, sDt * 3.5);
          for (let l = 0; l < ga.legs.length; l++) {
            const restLegRot = (l < 2 ? 1.05 : -1.05) * nightRoostBlend;
            ga.legs[l].rotation.x += (restLegRot - ga.legs[l].rotation.x) * Math.min(1, sDt * 4.5);
          }
          const grazeHead = 0.56 + Math.sin(elapsed * 1.15 + ga.phase) * 0.14;
          const restHead = 0.20 + Math.sin(elapsed * 0.7 + ga.phase) * 0.04;
          const desiredHead = THREE.MathUtils.lerp(grazeHead, restHead, nightRoostBlend);
          ga.headGroup.rotation.x += (desiredHead - ga.headGroup.rotation.x) * Math.min(1, sDt * 4.0);
        }
      }

      // Occasional Moving Traffic on A46 Main Road (plus 15-min Double-Decker Bus)
      if (trafficGroup.visible && roadTotalLen > 40) {
        const beamStrength = THREE.MathUtils.smoothstep(currentNightFactor, 0.72, 0.94);
        headMat.emissiveIntensity = 0.05 + beamStrength * 1.2;
        tailMat.emissiveIntensity = Math.min(1.6, Math.max(0.3, windowGlow * 1.15));
        busInteriorMat.emissiveIntensity = Math.min(0.36, Math.max(0.0, (windowGlow - 0.30) * 0.28));

        headlightPoolMat.opacity = beamStrength * 0.36;
        headlightConeMat.opacity = beamStrength * 0.075;
        const showBeams = beamStrength > 0.01;
        for (const b of headlightBeams) b.visible = showBeams;

        const defaultCycleLen = roadTotalLen + 140; // ~140m gap off-map so traffic is occasional
        const afterMidnight = hour >= 0 && hour < 5.5;

        for (let ci = 0; ci < trafficCars.length; ci++) {
          const car = trafficCars[ci];
          if (car.isBus && (hour < 7 || hour >= 21)) {
            car.mesh.visible = false;
            continue;
          }
          if (afterMidnight && ci > 0) {
            car.mesh.visible = false;
            continue;
          }
          const carCycleLen = (car.cycleLen ?? defaultCycleLen) * (afterMidnight ? 2.4 : 1);
          const rawPos = (car.phase + elapsed * car.speed) % carCycleLen;
          if (rawPos > roadTotalLen - 32) {
            car.mesh.visible = false;
            continue;
          }
          car.mesh.visible = true;
          const s = car.dir > 0 ? 16 + rawPos : roadTotalLen - 16 - rawPos;
          const pt = sampleRoad(s);
          const dirX = pt.tx * car.dir;
          const dirZ = pt.tz * car.dir;
          // UK left-hand lane offset relative to direction of travel
          const leftX = dirZ;
          const leftZ = -dirX;
          const cx = pt.x + leftX * 1.75;
          const cz = pt.z + leftZ * 1.75;
          const yFront = sampleY(cx + dirX * 1.6, cz + dirZ * 1.6);
          const yBack = sampleY(cx - dirX * 1.6, cz - dirZ * 1.6);
          const cy = (yFront + yBack) * 0.5 + (Math.abs(cx) > 180 || Math.abs(cz) > 200 ? 0.26 : 0.16);
          car.mesh.position.set(cx, cy, cz);
          car.mesh.rotation.set(0, Math.atan2(dirX, dirZ), 0);
          car.mesh.rotateX(-Math.atan2(yFront - yBack, 3.2));
        }
      }

      const duskBlend = THREE.MathUtils.clamp(windowGlow * 1.1, 0, 1);
      const mistVis = THREE.MathUtils.smoothstep(weather.fogBoost, 0.04, 0.35);
      if (mistVis < 0.005) {
        for (const wisp of mistWisps) wisp.mesh.visible = false;
      } else {
        const mistBoost = mistVis * (1.0 + weather.fogBoost * 3.0);
        for (const wisp of mistWisps) {
          wisp.mesh.visible = true;
          wisp.mesh.position.x = wisp.baseX + Math.sin(elapsed * wisp.speed + wisp.phase) * 5.5;
          wisp.mesh.position.z = wisp.baseZ + Math.cos(elapsed * wisp.speed * 0.75 + wisp.phase) * 3.5;
          wisp.mat.color.copy(mistDayCol).lerp(mistDuskCol, duskBlend * 0.75);
          wisp.mat.opacity = Math.min(0.52, wisp.baseOpacity * (0.9 + duskBlend * 0.35) * mistBoost);
        }
      }

      // 3D Rain & Snow precipitation
      const hasPrecip = weather.precipIntensity > 0.02;
      rainLines.visible = hasPrecip && !weather.isSnow;
      snowPoints.visible = hasPrecip && weather.isSnow;

      if (rainLines.visible) {
        const activeCount = Math.max(200, Math.round(rainCount * weather.precipIntensity));
        rainGeom.setDrawRange(0, activeCount * 2);
        rainMat.opacity = 0.25 + weather.precipIntensity * 0.32;
        const fallSpeed = 36.0 + weather.precipIntensity * 14.0;
        const slantX = (weather.windSpeedKmh / 45) * 1.1;
        const rAttr = rainGeom.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < activeCount; i++) {
          let y = rainSeeds[i * 3 + 1] - fallSpeed * dt;
          let x = rainSeeds[i * 3] + slantX * fallSpeed * dt * 0.22;
          if (y < 0) {
            y += 80;
            x = -130 + seeded(i * 11 + Math.floor(elapsed * 10)) * 260;
          }
          if (x > 130) x -= 260;
          rainSeeds[i * 3] = x;
          rainSeeds[i * 3 + 1] = y;
          const z = rainSeeds[i * 3 + 2];
          rAttr.setXYZ(i * 2, x, y, z);
          rAttr.setXYZ(i * 2 + 1, x - slantX * 0.55, y + 1.85, z);
        }
        rAttr.needsUpdate = true;
      }

      if (snowPoints.visible) {
        const activeCount = Math.max(500, Math.round(snowCount * weather.precipIntensity));
        snowGeom.setDrawRange(0, activeCount);
        snowMat.size = 0.88 + weather.precipIntensity * 0.50;
        snowMat.opacity = 0.62 + weather.precipIntensity * 0.34;
        const fallSpeed = 3.6 + weather.precipIntensity * 3.0;
        const driftX = (weather.windSpeedKmh / 32) * 1.8;
        const sAttr = snowGeom.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < activeCount; i++) {
          let y = snowSeeds[i * 3 + 1] - fallSpeed * dt;
          let x = snowSeeds[i * 3] + (driftX + Math.sin(elapsed * 1.45 + i) * 0.95) * dt;
          const z = snowSeeds[i * 3 + 2] + Math.cos(elapsed * 1.15 + i * 0.7) * 0.65 * dt;
          if (y < 0) y += i < 2000 ? 68 : 82;
          if (x > 155) x -= 310;
          snowSeeds[i * 3] = x;
          snowSeeds[i * 3 + 1] = y;
          snowSeeds[i * 3 + 2] = z;
          sAttr.setXYZ(i, x, y, z);
        }
        sAttr.needsUpdate = true;
      }
    },
    setSeason,
    setTreesVisible: (visible: boolean) => {
      treesGroup.visible = visible;
    },
    setClearViewEnabled: (enabled: boolean) => {
      clearViewEnabled = enabled;
      clearViewDirty = true;
    },
    setTrafficVisible: (visible: boolean) => {
      trafficGroup.visible = visible;
    },
    setFastMode: (fast: boolean) => {
      if (grassMesh) grassMesh.visible = !fast;
    },
    setChristmasMode: (enabled: boolean) => {
      christmasLightsGroup.visible = enabled;
      christmasReindeerGroup.visible = enabled;
    },
    setWetness: (amount: number) => {
      currentWetness = THREE.MathUtils.clamp(amount, 0, 1);
      applySurfaceConditions();
    },
    setAtmosphere: (
      nightFactor: number,
      fogColor: THREE.Color,
      fogDensity: number,
      cloudCover: number,
      fogBoost: number
    ) => {
      currentNightFactor = THREE.MathUtils.clamp(nightFactor, 0, 1);
      waterUniforms.uNightFactor.value = currentNightFactor;
      waterUniforms.uFogColor.value.copy(fogColor);
      waterUniforms.uFogDensity.value = fogDensity;
      waterUniforms.uMuteFactor.value = THREE.MathUtils.clamp(cloudCover * 0.55 + fogBoost * 0.65, 0, 1);
      applySurfaceConditions();
    },
  };
}
