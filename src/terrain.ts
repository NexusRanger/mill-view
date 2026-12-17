import * as THREE from 'three';
import { createGroundDetailMaps } from './textures';
import type { Metadata, Season } from './types';

export interface TerrainRig {
  group: THREE.Group;
  terrainMesh: THREE.Mesh;
  sampleY: (x: number, z: number) => number;
  setAerialVisible: (visible: boolean) => void;
  setSnowCover: (amount: number) => void;
  setWetness: (amount: number) => void;
  setNightFactor: (nightFactor: number) => void;
  setSeason: (season: Season) => void;
}

export function buildTerrain(
  metadata: Metadata,
  dtmData: Float32Array,
  aerialTex: THREE.Texture,
  maxAnisotropy = 16
): TerrainRig {
  const { widthM, depthM, gridCols, gridRows } = metadata;
  const halfW = widthM * 0.5;
  const halfD = depthM * 0.5;
  const group = new THREE.Group();
  group.name = 'TerrainGroup';

  // Carve a level terrace for the narrow East footpath and shallow mill leat beside Dunkirk Mill
  const carvedDtm = new Float32Array(dtmData);
  {
    const ss = (a: number, b: number, x: number) => {
      const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
      return t * t * (3 - 2 * t);
    };
    const angLong = 1.0773;
    const angCross = angLong - Math.PI / 2;
    const cu = Math.cos(angLong);
    const su = Math.sin(angLong);
    const cv = Math.cos(angCross);
    const sv = Math.sin(angCross);
    const ox = -12.0;
    const oz = -90.6;

    for (let r = 0; r < gridRows; r++) {
      const wz = -halfD + r;
      for (let c = 0; c < gridCols; c++) {
        const idx = r * gridCols + c;
        if (idx >= carvedDtm.length) continue;
        const wx = -halfW + c;
        const dx = wx - ox;
        const dz = wz - oz;
        const u = dx * cu + dz * su;
        const v = dx * cv + dz * sv;

        // Middlemoor west gravel forecourt level (~3.16 m) & sunken corner water pit (~1.60 m, strictly inside railing)
        if (u >= -1.5 && u <= 15.5 && v >= -16.0 && v <= -5.8) {
          const curY = carvedDtm[idx];
          if (u >= 4.7 || v < -11.9) {
            const wCourt =
              ss(-1.5, -0.8, u) *
              (1.0 - ss(12.5, 15.5, u)) *
              ss(-16.0, -13.2, v) *
              (1.0 - ss(-6.3, -5.8, v));
            carvedDtm[idx] = curY * (1 - wCourt) + 3.16 * wCourt;
          } else if (u >= -0.9 && u <= 4.7 && v >= -11.9 && v <= -6.2) {
            const wPit =
              ss(-0.9, -0.4, u) *
              (1.0 - ss(4.2, 4.7, u)) *
              ss(-11.9, -11.2, v) *
              (1.0 - ss(-6.7, -6.2, v));
            carvedDtm[idx] = curY * (1 - wPit) + 1.60 * wPit;
          }
          continue;
        }

        if (u < -33.0 || u > 49.0 || v < 4.2 || v > 19.0) continue;
        const wallV = 5.3 + 4.05 * ss(32.5, 35.0, u) * (1.0 - ss(42.0, 44.5, u));
        const dEast = v - wallV;
        if (dEast < -0.6 || dEast > 9.2) continue;

        const curY = carvedDtm[idx];
        const uFade = ss(-33.0, -29.0, u) * (1.0 - ss(42.5, 49.0, u));
        const innerFade = ss(-0.6, 0.25, dEast);

        let targetY = curY;
        if (dEast <= 2.2) {
          targetY = 3.68;
        } else if (dEast <= 4.5) {
          const tTrough = Math.sin(((dEast - 2.2) / 2.3) * Math.PI);
          targetY = 3.68 - 0.72 * tTrough;
        } else {
          const bankFade = ss(4.5, 9.2, dEast);
          targetY = 3.68 * (1 - bankFade) + curY * bankFade;
        }

        // Smooth culvert trough where the leat turns inward under the East wall
        if (u >= -29.5 && u <= -24.0 && v >= 4.4 && v <= 8.6) {
          const cFade =
            ss(-29.5, -27.5, u) *
            (1.0 - ss(-25.8, -24.0, u)) *
            ss(4.4, 5.2, v) *
            (1.0 - ss(7.4, 8.6, v));
          targetY = targetY * (1 - cFade) + 2.95 * cFade;
        }

        const w = uFade * innerFade;
        carvedDtm[idx] = curY * (1 - w) + targetY * w;
      }
    }
  }

  const geom = new THREE.PlaneGeometry(widthM, depthM, widthM, depthM);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  if (count !== carvedDtm.length) {
    console.warn(`DTM size mismatch: vertices=${count}, dtm=${carvedDtm.length}`);
  }

  for (let i = 0; i < Math.min(count, carvedDtm.length); i++) {
    pos.setY(i, carvedDtm[i]);
  }
  geom.computeVertexNormals();

  aerialTex.colorSpace = THREE.SRGBColorSpace;
  aerialTex.anisotropy = Math.min(16, maxAnisotropy);
  aerialTex.minFilter = THREE.LinearMipmapLinearFilter;
  aerialTex.magFilter = THREE.LinearFilter;
  aerialTex.needsUpdate = true;

  const detailMaps = createGroundDetailMaps();
  const snowUniform = { value: 0.0 };
  const wetUniform = { value: 0.0 };
  const nightUniform = { value: 0.0 };
  const seasonTintUniform = { value: new THREE.Color(0x96ad88) };

  const OUTER_COUNTRYSIDE_GLSL = /* glsl */ `
  vec3 evalOuterCountryside(vec2 xz, sampler2D detailMap, vec3 seasonTint) {
    float ca = cos(0.48);
    float sa = sin(0.48);
    vec2 rv = vec2(xz.x * ca - xz.y * sa, xz.x * sa + xz.y * ca);
    vec2 warp = vec2(
      sin(rv.y * 0.017 + 0.4) * 14.0,
      cos(rv.x * 0.015 - 0.8) * 14.0
    );
    vec2 wv = rv + warp;
    float f1 = sin(wv.x * 0.016 + 0.5) * cos(wv.y * 0.014 - 0.3);
    float f2 = sin(wv.x * 0.044 - wv.y * 0.037 + 1.1);
    float f3 = cos(wv.x * 0.088 + wv.y * 0.073);
    float woods = smoothstep(-0.08, 0.48, f1 * 0.62 + f2 * 0.28 + f3 * 0.10);
    vec3 meadowCol = vec3(0.26, 0.40, 0.18);
    vec3 woodCol = vec3(0.14, 0.26, 0.11);
    vec3 sunlitField = vec3(0.35, 0.46, 0.21);
    vec3 greenBase = mix(meadowCol, woodCol, woods);
    greenBase = mix(greenBase, sunlitField, smoothstep(0.22, 0.85, f2) * 0.38);
    float hedgeA = smoothstep(0.94, 1.0, abs(sin(wv.x * 0.019 + f1 * 0.35)));
    float hedgeB = smoothstep(0.94, 1.0, abs(cos(wv.y * 0.018 - f2 * 0.32)));
    greenBase = mix(greenBase, woodCol * 0.80, max(hedgeA, hedgeB) * 0.58);
    vec3 g1 = texture2D(detailMap, xz * 0.048).rgb;
    vec3 g2 = texture2D(detailMap, xz * 0.15).rgb;
    vec3 grain = 0.74 + (g1 * 0.55 + g2 * 0.45) * 0.52;
    return greenBase * grain * seasonTint;
  }
  `;

  const aerialMat = new THREE.MeshStandardMaterial({
    map: aerialTex,
    normalMap: detailMaps.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.90,
    metalness: 0.02,
    envMapIntensity: 0.42,
  });

  aerialMat.onBeforeCompile = (shader) => {
    shader.uniforms.uDetailMap = { value: detailMaps.colorMap };
    shader.uniforms.uSnowCover = snowUniform;
    shader.uniforms.uWetness = wetUniform;
    shader.uniforms.uNightFactor = nightUniform;
    shader.uniforms.uSeasonTint = seasonTintUniform;
    shader.vertexShader =
      'varying vec3 vTerrainWorldPos;\nvarying vec3 vTerrainWorldNormal;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
    );
    shader.fragmentShader =
      'uniform sampler2D uDetailMap;\nuniform float uSnowCover;\nuniform float uWetness;\nuniform float uNightFactor;\nuniform vec3 uSeasonTint;\nvarying vec3 vTerrainWorldPos;\nvarying vec3 vTerrainWorldNormal;\n' +
      OUTER_COUNTRYSIDE_GLSL +
      shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      {
        vec2 dMill = vTerrainWorldPos.xz - vec2(-12.0, -90.6);
        float uMill = dot(dMill, vec2(0.47373, 0.88067));
        float vMill = dot(dMill, vec2(0.88067, -0.47373));
        float forecourtMask =
          smoothstep(4.45, 4.85, uMill) * (1.0 - smoothstep(12.6, 13.4, uMill)) *
          smoothstep(-12.8, -12.0, vMill) * (1.0 - smoothstep(-6.4, -6.1, vMill));
        if (forecourtMask > 0.001) {
          float vRoad = -15.0 + (vMill + 12.0) * 0.22;
          vec2 roadXZ = vTerrainWorldPos.xz + (vRoad - vMill) * vec2(0.88067, -0.47373);
          vec2 roadUv = vec2(
            (roadXZ.x + ${halfW.toFixed(1)}) / ${widthM.toFixed(1)},
            (${halfD.toFixed(1)} - roadXZ.y) / ${depthM.toFixed(1)}
          );
          vec3 roadCol = texture2D(map, roadUv).rgb;
          float pathMask =
            smoothstep(4.55, 4.90, uMill) * (1.0 - smoothstep(6.65, 7.05, uMill)) *
            smoothstep(-12.1, -11.6, vMill) * (1.0 - smoothstep(-6.4, -6.1, vMill));
          vec3 pathCol = mix(roadCol, vec3(0.185, 0.180, 0.172), 0.78);
          vec3 cleanCol = mix(roadCol, pathCol, pathMask);
          diffuseColor.rgb = mix(diffuseColor.rgb, cleanCol, forecourtMask);
        }
      }
      vec3 d1 = texture2D(uDetailMap, vTerrainWorldPos.xz * 0.22).rgb;
      vec3 d2 = texture2D(uDetailMap, vTerrainWorldPos.xz * 0.68).rgb;
      vec3 detailBlend = 0.68 + (d1 * 0.55 + d2 * 0.45) * 0.56;
      float camDist = length(cameraPosition - vTerrainWorldPos);
      float closeFade = 1.0 - smoothstep(45.0, 210.0, camDist);
      diffuseColor.rgb *= mix(vec3(1.0), detailBlend, 0.62 * closeFade);

      float dEdge = max(0.0, min(${halfW.toFixed(1)} - abs(vTerrainWorldPos.x), ${halfD.toFixed(1)} - abs(vTerrainWorldPos.z)));
      float edgeWobble = (sin(vTerrainWorldPos.x * 0.052 + vTerrainWorldPos.z * 0.037) * 0.6 + cos(vTerrainWorldPos.x * 0.095 - vTerrainWorldPos.z * 0.071) * 0.4) * 5.5;
      float carParkKeep = (1.0 - smoothstep(14.0, 24.0, abs(vTerrainWorldPos.x + 76.0)))
                        * (1.0 - smoothstep(14.0, 22.0, abs(vTerrainWorldPos.z + 182.0)));
      float fadeWidth = mix(17.0 + edgeWobble, 3.5, carParkKeep);
      float borderBlend = 1.0 - smoothstep(0.0, fadeWidth, dEdge);
      diffuseColor.rgb = mix(diffuseColor.rgb, evalOuterCountryside(vTerrainWorldPos.xz, uDetailMap, uSeasonTint), borderBlend);

      if (uWetness > 0.001) {
        float greenExcess = diffuseColor.g - max(diffuseColor.r, diffuseColor.b);
        float isPavedOrPath = (1.0 - smoothstep(0.005, 0.065, greenExcess)) * (1.0 - borderBlend);
        float wetDark = mix(0.84, 0.46, isPavedOrPath);
        diffuseColor.rgb *= mix(1.0, wetDark, uWetness);
      }

      vec3 snowNightGlow = vec3(0.0);
      if (uSnowCover > 0.001) {
        float slopeKeep = smoothstep(0.52, 0.88, vTerrainWorldNormal.y);
        float drift = 0.78 + d1.r * 0.32;
        float roadReduce = smoothstep(0.14, 0.30, dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)));
        float snowAmt = clamp(uSnowCover * slopeKeep * drift * (0.55 + 0.45 * roadReduce), 0.0, 0.96);
        vec3 snowCol = vec3(0.90, 0.94, 0.98) * (0.90 + d2.r * 0.14);
        diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, snowAmt);
        snowNightGlow = snowCol * (snowAmt * uNightFactor * 0.13);
      }
      if (uNightFactor > 0.001) {
        float nightMult = mix(0.52, 0.98, uSnowCover);
        diffuseColor.rgb *= mix(1.0, nightMult, uNightFactor);
      }`
    ).replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += snowNightGlow;`
    );
  };

  const matteMat = new THREE.MeshStandardMaterial({
    color: 0x6f8459,
    normalMap: detailMaps.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.92,
    metalness: 0.02,
  });
  matteMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowCover = snowUniform;
    shader.uniforms.uNightFactor = nightUniform;
    shader.vertexShader =
      'varying vec3 vMattePos;\nvarying vec3 vMatteNormal;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vMattePos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vMatteNormal = normalize(mat3(modelMatrix) * objectNormal);`
    );
    shader.fragmentShader =
      'uniform float uSnowCover;\nuniform float uNightFactor;\nvarying vec3 vMattePos;\nvarying vec3 vMatteNormal;\n' +
      shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      vec3 matteSnowGlow = vec3(0.0);
      if (uSnowCover > 0.001) {
        float slopeKeep = smoothstep(0.52, 0.88, vMatteNormal.y);
        float drift = 0.86 + 0.14 * sin(vMattePos.x * 0.25) * cos(vMattePos.z * 0.25);
        float matteSnowAmt = clamp(uSnowCover * slopeKeep * drift, 0.0, 0.94);
        vec3 matteSnowCol = vec3(0.91, 0.94, 0.98);
        diffuseColor.rgb = mix(diffuseColor.rgb, matteSnowCol, matteSnowAmt);
        matteSnowGlow = matteSnowCol * (matteSnowAmt * uNightFactor * 0.13);
      }
      if (uNightFactor > 0.001) {
        float nightMult = mix(0.52, 0.98, uSnowCover);
        diffuseColor.rgb *= mix(1.0, nightMult, uNightFactor);
      }`
    ).replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += matteSnowGlow;`
    );
  };

  const terrainMesh = new THREE.Mesh(geom, aerialMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  group.add(terrainMesh);

  // -------------------------------------------------------------------------
  // Seamless Outer Rolling Green Cotswold Hills (watertight 1m perimeter stitch)
  // -------------------------------------------------------------------------
  const perim: { x: number; y: number; z: number }[] = [];

  // North edge (row = 0, col = 0 .. widthM-1)
  for (let c = 0; c < gridCols - 1; c++) {
    perim.push({ x: -halfW + c, y: carvedDtm[c], z: -halfD });
  }
  // East edge (col = gridCols-1, row = 0 .. depthM-1)
  for (let r = 0; r < gridRows - 1; r++) {
    perim.push({ x: halfW, y: carvedDtm[r * gridCols + (gridCols - 1)], z: -halfD + r });
  }
  // South edge (row = gridRows-1, col = widthM .. 1)
  for (let c = gridCols - 1; c > 0; c--) {
    perim.push({ x: -halfW + c, y: carvedDtm[(gridRows - 1) * gridCols + c], z: halfD });
  }
  // West edge (col = 0, row = depthM .. 1)
  for (let r = gridRows - 1; r > 0; r--) {
    perim.push({ x: -halfW, y: carvedDtm[r * gridCols], z: -halfD + r });
  }

  const rings = 14;
  const ringDists = Array.from({ length: rings + 1 }, (_, k) => Math.pow(k / rings, 1.35) * 900.0);
  const evalOuterRingY = (
    px: number,
    pz: number,
    py: number,
    ux: number,
    uz: number,
    k: number
  ): number => {
    if (k <= 0) return py;
    const rNorm = k / rings;
    const smooth = rNorm * rNorm * (3.0 - 2.0 * rNorm);
    const outDist = ringDists[k];
    const wx = px + ux * outDist;
    const wz = pz + uz * outDist;
    // Keep Nailsworth valley trough low NNW-SSE while rising gently to Cotswold hills E & W
    const valleyCross = Math.abs(wx + wz * 0.32);
    const valleySlope = Math.min(48.0, Math.max(0.0, (valleyCross - 110.0) * 0.085));
    const undulation =
      16.0 * Math.sin(wx * 0.0054 + 0.7) * Math.cos(wz * 0.0048) +
      10.0 * Math.cos(wx * 0.011 - wz * 0.009) +
      6.0 * Math.sin((wx + wz) * 0.018);
    const targetY = Math.max(2.0, py * 0.65 + valleySlope + undulation + rNorm * 14.0);
    return py * (1.0 - smooth) + targetY * smooth;
  };

  const pLen = perim.length;
  const hillVerts: number[] = [];
  const hillIndices: number[] = [];

  for (let k = 0; k <= rings; k++) {
    const outDist = ringDists[k];
    for (let i = 0; i < pLen; i++) {
      const p = perim[i];
      if (k === 0) {
        hillVerts.push(p.x, p.y, p.z);
        continue;
      }
      const len = Math.hypot(p.x, p.z) || 1;
      const ux = p.x / len;
      const uz = p.z / len;
      const wx = p.x + ux * outDist;
      const wz = p.z + uz * outDist;
      const wy = evalOuterRingY(p.x, p.z, p.y, ux, uz, k);
      hillVerts.push(wx, wy, wz);
    }
  }

  for (let k = 0; k < rings; k++) {
    const row0 = k * pLen;
    const row1 = (k + 1) * pLen;
    for (let i = 0; i < pLen; i++) {
      const nextI = (i + 1) % pLen;
      const a = row0 + i;
      const b = row0 + nextI;
      const c = row1 + nextI;
      const d = row1 + i;
      hillIndices.push(a, b, c, a, c, d);
    }
  }

  const hillGeom = new THREE.BufferGeometry();
  hillGeom.setAttribute('position', new THREE.Float32BufferAttribute(hillVerts, 3));
  hillGeom.setIndex(hillIndices);
  hillGeom.computeVertexNormals();

  const outerHillsMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.91,
    metalness: 0.02,
    envMapIntensity: 0.40,
    side: THREE.DoubleSide,
  });

  outerHillsMat.onBeforeCompile = (shader) => {
    shader.uniforms.uDetailMap = { value: detailMaps.colorMap };
    shader.uniforms.uWetness = wetUniform;
    shader.uniforms.uSnowCover = snowUniform;
    shader.uniforms.uSeasonTint = seasonTintUniform;
    shader.uniforms.uNightFactor = nightUniform;
    shader.vertexShader =
      'varying vec3 vHillPos;\nvarying vec3 vHillNormal;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vHillPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vHillNormal = normalize(mat3(modelMatrix) * objectNormal);`
    );
    shader.fragmentShader =
      'uniform sampler2D uDetailMap;\nuniform float uWetness;\nuniform float uSnowCover;\nuniform vec3 uSeasonTint;\nuniform float uNightFactor;\nvarying vec3 vHillPos;\nvarying vec3 vHillNormal;\n' +
      OUTER_COUNTRYSIDE_GLSL +
      shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      diffuseColor.rgb *= evalOuterCountryside(vHillPos.xz, uDetailMap, uSeasonTint);

      if (uWetness > 0.001) {
        diffuseColor.rgb *= mix(1.0, 0.84, uWetness);
      }
      vec3 hillSnowGlow = vec3(0.0);
      if (uSnowCover > 0.001) {
        float slopeKeep = smoothstep(0.52, 0.88, vHillNormal.y);
        float drift = 0.82 + 0.18 * sin(vHillPos.x * 0.044 - vHillPos.z * 0.037);
        float hillSnowAmt = clamp(uSnowCover * slopeKeep * drift, 0.0, 0.94);
        vec3 hillSnowCol = vec3(0.90, 0.94, 0.98);
        diffuseColor.rgb = mix(diffuseColor.rgb, hillSnowCol, hillSnowAmt);
        hillSnowGlow = hillSnowCol * (hillSnowAmt * uNightFactor * 0.13);
      }
      if (uNightFactor > 0.001) {
        float nightMult = mix(0.52, 0.98, uSnowCover);
        diffuseColor.rgb *= mix(1.0, nightMult, uNightFactor);
      }`
    ).replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += hillSnowGlow;`
    );
  };

  const outerHillsMesh = new THREE.Mesh(hillGeom, outerHillsMat);
  outerHillsMesh.receiveShadow = false;
  outerHillsMesh.castShadow = false;
  group.add(outerHillsMesh);

  const sampleDtmY = (x: number, z: number): number => {
    const col = Math.max(0, Math.min(gridCols - 1.0001, x + halfW));
    const row = Math.max(0, Math.min(gridRows - 1.0001, z + halfD));
    const c0 = Math.floor(col);
    const r0 = Math.floor(row);
    const c1 = Math.min(c0 + 1, gridCols - 1);
    const r1 = Math.min(r0 + 1, gridRows - 1);
    const fc = col - c0;
    const fr = row - r0;
    const y00 = carvedDtm[r0 * gridCols + c0];
    const y10 = carvedDtm[r0 * gridCols + c1];
    const y01 = carvedDtm[r1 * gridCols + c0];
    const y11 = carvedDtm[r1 * gridCols + c1];
    return (
      y00 * (1 - fc) * (1 - fr) +
      y10 * fc * (1 - fr) +
      y01 * (1 - fc) * fr +
      y11 * fc * fr
    );
  };

  const sampleY = (x: number, z: number): number => {
    if (Math.abs(x) <= halfW && Math.abs(z) <= halfD) {
      return sampleDtmY(x, z);
    }
    const scale = 1 / Math.max(Math.abs(x) / halfW, Math.abs(z) / halfD);
    const px = x * scale;
    const pz = z * scale;
    const py = sampleDtmY(px, pz);
    const pLen = Math.hypot(px, pz) || 1;
    const ux = px / pLen;
    const uz = pz / pLen;
    const outDist = Math.hypot(x - px, z - pz);
    if (outDist >= ringDists[rings]) {
      return evalOuterRingY(px, pz, py, ux, uz, rings);
    }
    let k = 0;
    while (k < rings - 1 && ringDists[k + 1] < outDist) k++;
    const t = (outDist - ringDists[k]) / (ringDists[k + 1] - ringDists[k]);
    return (
      evalOuterRingY(px, pz, py, ux, uz, k) * (1 - t) +
      evalOuterRingY(px, pz, py, ux, uz, k + 1) * t
    );
  };

  const setSeason = (season: Season) => {
    if (season === 'spring') seasonTintUniform.value.setHex(0xcbe0aa);
    else if (season === 'summer') seasonTintUniform.value.setHex(0xb8d49c);
    else if (season === 'autumn') seasonTintUniform.value.setHex(0xc4ba7a);
    else seasonTintUniform.value.setHex(0x88a278); // winter: lush deep mossy Cotswold green
  };

  return {
    group,
    terrainMesh,
    sampleY,
    setAerialVisible: (visible: boolean) => {
      terrainMesh.material = visible ? aerialMat : matteMat;
    },
    setSnowCover: (amount: number) => {
      snowUniform.value = THREE.MathUtils.clamp(amount, 0, 1);
      aerialMat.roughness = Math.max(0.36, 0.90 - 0.16 * snowUniform.value - 0.36 * wetUniform.value);
    },
    setWetness: (amount: number) => {
      wetUniform.value = THREE.MathUtils.clamp(amount, 0, 1);
      aerialMat.roughness = Math.max(0.36, 0.90 - 0.16 * snowUniform.value - 0.36 * wetUniform.value);
      aerialMat.envMapIntensity = 0.42 + 0.58 * wetUniform.value;
    },
    setNightFactor: (nightFactor: number) => {
      nightUniform.value = THREE.MathUtils.clamp(nightFactor, 0, 1);
    },
    setSeason,
  };
}
