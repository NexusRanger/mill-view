import * as THREE from 'three';
import {
  createCotswoldStoneTexture,
  createMillFacadeTextures,
  createRedBrickTexture,
  createSlateRoofTexture,
  createSoftGlowTexture,
  type FacadeStyle,
} from './textures';
import type { BuildingData, SiteData, WingData } from './types';

export interface BuildingsRig {
  group: THREE.Group;
  setWindowGlow: (intensity: number) => void;
  setWindowOccupancy: (occupancy: number) => void;
  setNightFactor: (nightFactor: number) => void;
  setSnowCover: (amount: number) => void;
  setChristmasMode: (enabled: boolean) => void;
  updateChristmas: (elapsed: number) => void;
  updateWaterwheel: (dt: number) => void;
}

function createGableRoofGeometry(length: number, width: number, roofH: number, overhang = 0.36): {
  roofGeom: THREE.BufferGeometry;
  gableGeom: THREE.BufferGeometry;
} {
  const hl = length * 0.5 + overhang;
  const hw = width * 0.5 + overhang;
  const slopeDrop = (overhang / (width * 0.5)) * roofH;
  const eaveY = -slopeDrop;

  const positions = new Float32Array([
    -hl, eaveY, hw,
     hl, eaveY, hw,
     hl, roofH, 0,
    -hl, roofH, 0,
     hl, eaveY, -hw,
    -hl, eaveY, -hw,
    -hl, roofH, 0,
     hl, roofH, 0,
  ]);

  const slopeLen = Math.hypot(hw, roofH - eaveY);
  const uRep = Math.max(1, length / 7);
  const vRep = Math.max(1, slopeLen / 5);
  const uvs = new Float32Array([
    0, 0, uRep, 0, uRep, vRep, 0, vRep,
    0, 0, uRep, 0, uRep, vRep, 0, vRep,
  ]);
  const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];

  const roofGeom = new THREE.BufferGeometry();
  roofGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  roofGeom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  roofGeom.setIndex(indices);
  roofGeom.computeVertexNormals();

  const wHl = length * 0.5;
  const wHw = width * 0.5;
  const gPos = new Float32Array([
    wHl, 0, -wHw,
    wHl, 0, wHw,
    wHl, roofH, 0,
    -wHl, 0, wHw,
    -wHl, 0, -wHw,
    -wHl, roofH, 0,
  ]);
  const gUvs = new Float32Array([
    0, 0, 1, 0, 0.5, 0.5,
    0, 0, 1, 0, 0.5, 0.5,
  ]);
  const gableGeom = new THREE.BufferGeometry();
  gableGeom.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
  gableGeom.setAttribute('uv', new THREE.BufferAttribute(gUvs, 2));
  gableGeom.computeVertexNormals();

  return { roofGeom, gableGeom };
}

function createHippedRoofGeometry(
  length: number,
  width: number,
  roofH: number,
  ridgeHalfLen: number,
  overhang = 0.28
): THREE.BufferGeometry {
  const hl = length * 0.5 + overhang;
  const hw = width * 0.5 + overhang;
  const rh = Math.min(hl - 0.35, Math.max(0.25, ridgeHalfLen));
  const slopeDrop = (overhang / (width * 0.5)) * roofH;
  const eaveY = -slopeDrop;

  const slopeLen = Math.hypot(hw, roofH - eaveY);
  const hipLen = Math.hypot(hl - rh, roofH - eaveY);
  const uRep = Math.max(1, (hl * 2) / 7);
  const vRep = Math.max(1, slopeLen / 5);
  const wRep = Math.max(1, (hw * 2) / 7);
  const hVRep = Math.max(1, hipLen / 5);
  const uRL = ((hl - rh) / (hl * 2)) * uRep;
  const uRR = ((hl + rh) / (hl * 2)) * uRep;

  const positions = new Float32Array([
    // Front (+Z) slope
    -hl, eaveY, hw,
     hl, eaveY, hw,
     rh, roofH, 0,
    -rh, roofH, 0,
    // Back (-Z) slope
     hl, eaveY, -hw,
    -hl, eaveY, -hw,
    -rh, roofH, 0,
     rh, roofH, 0,
    // Right (+X) hip
     hl, eaveY, hw,
     hl, eaveY, -hw,
     rh, roofH, 0,
    // Left (-X) hip
    -hl, eaveY, -hw,
    -hl, eaveY, hw,
    -rh, roofH, 0,
  ]);

  const uvs = new Float32Array([
    0, 0, uRep, 0, uRR, vRep, uRL, vRep,
    0, 0, uRep, 0, uRR, vRep, uRL, vRep,
    0, 0, wRep, 0, wRep * 0.5, hVRep,
    0, 0, wRep, 0, wRep * 0.5, hVRep,
  ]);

  const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 11, 12, 13];

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export function buildBuildings(
  site: SiteData,
  sampleY: (x: number, z: number) => number
): BuildingsRig {
  const group = new THREE.Group();
  group.name = 'BuildingsGroup';

  const stoneTex = createCotswoldStoneTexture();
  const slateTex = createSlateRoofTexture();
  const brickTex = createRedBrickTexture();

  const roofSnowUniform = { value: 0.0 };
  const applyRoofSnowShader = (mat: THREE.MeshStandardMaterial) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uRoofSnow = roofSnowUniform;
      shader.vertexShader =
        'varying vec3 vRoofWorldPos;\nvarying vec3 vRoofNormal;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vRoofWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vRoofNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );
      shader.fragmentShader =
        'uniform float uRoofSnow;\nvarying vec3 vRoofWorldPos;\nvarying vec3 vRoofNormal;\n' +
        shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        if (uRoofSnow > 0.001) {
          float upMask = smoothstep(0.25, 0.65, vRoofNormal.y);
          float drift = 0.84 + 0.16 * sin(vRoofWorldPos.x * 1.1) * cos(vRoofWorldPos.z * 1.1);
          vec3 snowCol = vec3(0.92, 0.95, 0.99) * drift;
          diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, clamp(uRoofSnow * upMask * 0.94, 0.0, 0.95));
        }`
      );
    };
  };

  const stoneMat = new THREE.MeshStandardMaterial({
    map: stoneTex.map,
    bumpMap: stoneTex.bumpMap,
    bumpScale: 0.08,
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  applyRoofSnowShader(stoneMat);

  const redBrickMat = new THREE.MeshStandardMaterial({
    map: brickTex.map,
    bumpMap: brickTex.bumpMap,
    bumpScale: 0.07,
    roughnessMap: brickTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const roofMat = new THREE.MeshStandardMaterial({
    map: slateTex.map,
    bumpMap: slateTex.bumpMap,
    bumpScale: 0.06,
    roughnessMap: slateTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 0.85,
    side: THREE.DoubleSide,
  });
  applyRoofSnowShader(roofMat);

  const ridgeMat = new THREE.MeshStandardMaterial({
    color: 0x3b3a36,
    roughness: 0.85,
  });
  applyRoofSnowShader(ridgeMat);

  const potMat = new THREE.MeshStandardMaterial({
    color: 0x9b5a42,
    roughness: 0.82,
  });

  const skylightMat = new THREE.MeshStandardMaterial({
    color: 0x263440,
    roughness: 0.52,
    metalness: 0.08,
    envMapIntensity: 0.45,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });

  const dormerFrameMat = new THREE.MeshStandardMaterial({
    color: 0xe6e0d2,
    roughness: 0.65,
  });

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x24282c,
    roughness: 0.5,
    metalness: 0.78,
  });

  const softGlowTex = createSoftGlowTexture();
  const doorLanternGlassMat = new THREE.MeshStandardMaterial({
    color: 0xffe4ad,
    emissive: new THREE.Color(0xffbe64),
    emissiveIntensity: 0.12,
    roughness: 0.3,
    toneMapped: false,
  });
  const doorLanternHaloMat = new THREE.SpriteMaterial({
    map: softGlowTex,
    color: 0xffc668,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const archFlowItems: {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    phase: number;
    speed: number;
    lane: number;
    baseY: number;
    maxOpacity: number;
  }[] = [];
  const doorLanternGroundGlowMat = new THREE.MeshBasicMaterial({
    map: softGlowTex,
    color: 0xffb44c,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const addDoorLanternGlow = (
    parent: THREE.Group,
    lx: number,
    ly: number,
    lz: number,
    groundY = 0.14
  ) => {
    const halo = new THREE.Sprite(doorLanternHaloMat);
    halo.position.set(lx, ly, lz);
    halo.scale.set(1.85, 1.85, 1);
    parent.add(halo);

    const groundGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 5.6),
      doorLanternGroundGlowMat
    );
    groundGlow.rotation.x = -Math.PI / 2;
    groundGlow.position.set(lx, groundY, lz + 1.35);
    groundGlow.renderOrder = 3;
    parent.add(groundGlow);
  };
  const tallWinGlassMat = new THREE.MeshStandardMaterial({
    color: 0x263440,
    emissive: new THREE.Color(0xff8c24),
    emissiveIntensity: 0.04,
    roughness: 0.14,
    metalness: 0.05,
    envMapIntensity: 1.15,
  });
  const tallWinTiers = [0.18, 0.34, 0.56, 0.78].map((threshold) => ({
    threshold,
    mat: tallWinGlassMat.clone(),
  }));
  const featureWaterMat = new THREE.MeshStandardMaterial({
    color: 0x163854,
    roughness: 0.14,
    metalness: 0.2,
    envMapIntensity: 1.15,
  });
  const makeGravelPatchTex = (
    r: number,
    g: number,
    b: number,
    featherRight: boolean,
    featherBottom: boolean
  ) => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      const img = ctx.createImageData(128, 128);
      for (let py = 0; py < 128; py++) {
        for (let px = 0; px < 128; px++) {
          const i = (py * 128 + px) * 4;
          const n = Math.sin(px * 12.9898 + py * 78.233) * 43758.5453;
          const rnd = n - Math.floor(n);
          const v = (rnd - 0.5) * 24;
          img.data[i] = Math.max(0, Math.min(255, Math.round(r + v)));
          img.data[i + 1] = Math.max(0, Math.min(255, Math.round(g + v * 0.92)));
          img.data[i + 2] = Math.max(0, Math.min(255, Math.round(b + v * 0.85)));
          const fx = featherRight && px > 112 ? Math.max(0, (127 - px) / 15) : 1;
          const fy = featherBottom && py > 112 ? Math.max(0, (127 - py) / 15) : 1;
          const a = fx * fx * (3 - 2 * fx) * (fy * fy * (3 - 2 * fy));
          img.data[i + 3] = Math.round(a * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const courtyardGravelMat = new THREE.MeshStandardMaterial({
    map: makeGravelPatchTex(131, 124, 117, false, true),
    transparent: true,
    roughness: 0.94,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  applyRoofSnowShader(courtyardGravelMat);
  const playnesPavingMat = new THREE.MeshStandardMaterial({
    color: 0x6b6762,
    roughness: 0.95,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  applyRoofSnowShader(playnesPavingMat);
  const porchWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xf0eee8,
    roughness: 0.45,
    metalness: 0.22,
  });
  const terracottaMat = new THREE.MeshStandardMaterial({
    color: 0xb56846,
    roughness: 0.85,
  });
  const streetLampGlassMat = new THREE.MeshStandardMaterial({
    color: 0xffe4ad,
    emissive: new THREE.Color(0xffc66d),
    emissiveIntensity: 0.08,
    roughness: 0.25,
    toneMapped: false,
  });
  const streetLampHaloMat = new THREE.SpriteMaterial({
    map: softGlowTex,
    color: 0xffc86e,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const streetLampGroundGlowMat = new THREE.MeshBasicMaterial({
    map: softGlowTex,
    color: 0xffba58,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const addHeritageStreetLamp = (parent: THREE.Group, x: number, y: number, z: number) => {
    const lampGroup = new THREE.Group();
    lampGroup.position.set(x, y, z);

    const basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.45, 8), ironMat);
    basePlinth.position.y = 0.225;
    basePlinth.castShadow = true;
    lampGroup.add(basePlinth);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.095, 3.1, 8), ironMat);
    post.position.y = 0.45 + 1.55;
    post.castShadow = true;
    lampGroup.add(post);

    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.045, 0.045), ironMat);
    crossbar.position.y = 2.95;
    lampGroup.add(crossbar);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.08, 0.1, 6), ironMat);
    collar.position.y = 3.34;
    lampGroup.add(collar);

    const lanternCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.11, 0.38, 6),
      streetLampGlassMat
    );
    lanternCore.position.y = 3.55;
    lampGroup.add(lanternCore);

    const lanternRoof = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.18, 6), ironMat);
    lanternRoof.position.y = 3.82;
    lampGroup.add(lanternRoof);

    const finial = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.12, 6), ironMat);
    finial.position.y = 3.96;
    lampGroup.add(finial);

    parent.add(lampGroup);

    const haloSprite = new THREE.Sprite(streetLampHaloMat);
    haloSprite.position.set(x, y + 3.58, z);
    haloSprite.scale.set(2.2, 2.2, 1);
    parent.add(haloSprite);

    const groundGlow = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 8.5), streetLampGroundGlowMat);
    groundGlow.rotation.x = -Math.PI / 2;
    groundGlow.position.set(x, y + 0.08, z);
    groundGlow.renderOrder = 3;
    parent.add(groundGlow);
  };

  interface FacadeEntry {
    mat: THREE.MeshStandardMaterial;
    normalEmissiveMap: THREE.CanvasTexture;
    christmasEmissiveMap: THREE.CanvasTexture;
  }
  const windowOccupancyUniform = { value: 0.85 };
  const facadeEntries: FacadeEntry[] = [];
  const getFacadeMat = (
    storeys: number,
    bays: number,
    style: FacadeStyle,
    skipWindows?: [number, number][]
  ): THREE.MeshStandardMaterial => {
    const tex = createMillFacadeTextures(storeys, bays, style, skipWindows);
    const existing = facadeEntries.find((e) => e.mat.map === tex.map);
    if (existing) return existing.mat;

    const mat = new THREE.MeshStandardMaterial({
      map: tex.map,
      bumpMap: tex.bumpMap,
      bumpScale: 0.075,
      roughnessMap: tex.roughnessMap,
      roughness: 1.0,
      envMapIntensity: 1.15,
      emissive: new THREE.Color(0xffb866),
      emissiveMap: tex.emissiveMap,
      emissiveIntensity: 0.08,
      metalness: 0.05,
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uOccupancyMap = { value: tex.occupancyMap };
      shader.uniforms.uWindowOccupancy = windowOccupancyUniform;
      shader.fragmentShader =
        'uniform sampler2D uOccupancyMap;\nuniform float uWindowOccupancy;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float occThresh = texture2D(uOccupancyMap, vEmissiveMapUv).r;
        float winOn = step(0.02, occThresh) * smoothstep(occThresh - 0.04, occThresh + 0.04, uWindowOccupancy);
        totalEmissiveRadiance *= winOn;`
      );
    };
    facadeEntries.push({
      mat,
      normalEmissiveMap: tex.emissiveMap,
      christmasEmissiveMap: tex.christmasEmissiveMap,
    });
    return mat;
  };

  const addGabledDormer = (
    parent: THREE.Group,
    lx: number,
    eaveY: number,
    roofH: number,
    wingW: number,
    side: -1 | 1
  ) => {
    const dg = new THREE.Group();
    const dy = eaveY + Math.min(0.65, roofH * 0.2);
    const dz = side * (wingW * 0.42);
    dg.position.set(lx, dy, dz);
    if (side < 0) dg.rotation.y = Math.PI;

    const box = new THREE.Mesh(new THREE.BoxGeometry(1.22, 1.02, 0.9), dormerFrameMat);
    box.castShadow = true;
    dg.add(box);

    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.72, 0.1), skylightMat);
    glass.position.set(0, -0.02, 0.43);
    dg.add(glass);

    // Compact low-profile slate gablet tucked flush into the eaves slope
    const dRoof = new THREE.Mesh(new THREE.ConeGeometry(0.82, 0.42, 4), roofMat);
    dRoof.rotation.y = Math.PI / 4;
    dRoof.scale.set(1.05, 1.0, 1.05);
    dRoof.position.set(0, 0.68, -0.05);
    dRoof.castShadow = true;
    dg.add(dRoof);

    parent.add(dg);
  };

  const addFirewallGable = (
    parent: THREE.Group,
    lx: number,
    eaveY: number,
    roofH: number,
    wingW: number
  ) => {
    const hw = wingW * 0.5 + 0.24;
    const topY = roofH + 0.18;
    const ht = 0.24;
    const shape = new THREE.Shape();
    shape.moveTo(-hw, 0);
    shape.lineTo(hw, 0);
    shape.lineTo(0, topY);
    shape.closePath();

    const geom = new THREE.ExtrudeGeometry(shape, { depth: ht * 2, bevelEnabled: false });
    // ExtrudeGeometry extrudes in +Z from 0..2*ht; rotate so triangle sits in YZ plane and extrudes along X
    geom.rotateY(Math.PI / 2);
    geom.translate(-ht, 0, 0);

    const wall = new THREE.Mesh(geom, stoneMat);
    wall.position.set(lx, eaveY, 0);
    wall.castShadow = true;
    wall.receiveShadow = true;
    parent.add(wall);
  };

  const addRooflightStrip = (
    parent: THREE.Group,
    lxStart: number,
    lxEnd: number,
    eaveY: number,
    roofH: number,
    wingW: number,
    side: -1 | 1,
    includeEavesDormers = true
  ) => {
    const span = lxEnd - lxStart;
    if (span <= 1) return;
    const cx = (lxStart + lxEnd) * 0.5;
    const slopeAngle = Math.atan2(roofH, wingW * 0.5);

    const strip = new THREE.Mesh(new THREE.BoxGeometry(span, 0.10, 1.55), skylightMat);
    strip.position.set(cx, eaveY + roofH * 0.68, side * wingW * 0.165);
    strip.rotation.x = side * slopeAngle;
    parent.add(strip);

    const frameTop = new THREE.Mesh(new THREE.BoxGeometry(span + 0.12, 0.15, 0.12), dormerFrameMat);
    frameTop.position.set(cx, eaveY + roofH * 0.68 + Math.cos(slopeAngle) * 0.04 + Math.sin(slopeAngle) * 0.76, side * (wingW * 0.165 - Math.cos(slopeAngle) * 0.76));
    frameTop.rotation.x = side * slopeAngle;
    parent.add(frameTop);

    const barCount = Math.max(3, Math.round(span / 1.4));
    for (let i = 0; i <= barCount; i++) {
      const bx = lxStart + (i / barCount) * span;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 1.62), dormerFrameMat);
      bar.position.set(bx, eaveY + roofH * 0.68, side * wingW * 0.165);
      bar.rotation.x = side * slopeAngle;
      parent.add(bar);
    }

    if (includeEavesDormers) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(span * 0.94, 0.92, 1.35), roofMat);
      box.position.set(cx, eaveY + roofH * 0.30, side * wingW * 0.35);
      box.castShadow = true;
      parent.add(box);

      const dCount = Math.max(3, Math.round(span / 2.3));
      for (let i = 0; i < dCount; i++) {
        const dx = lxStart + (i + 0.5) * (span / dCount);
        const winFrame = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.68, 0.12), dormerFrameMat);
        winFrame.position.set(dx, eaveY + roofH * 0.28, side * (wingW * 0.35 + 0.66));
        parent.add(winFrame);

        const winGlass = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.5, 0.14), skylightMat);
        winGlass.position.set(dx, eaveY + roofH * 0.28, side * (wingW * 0.35 + 0.67));
        parent.add(winGlass);
      }
    }
  };

  const addMansardDormerStrip = (
    parent: THREE.Group,
    lxStart: number,
    lxEnd: number,
    eaveY: number,
    roofH: number,
    wingW: number,
    side: -1 | 1,
    windowCount: number
  ) => {
    const span = lxEnd - lxStart;
    const cx = (lxStart + lxEnd) * 0.5;
    const dz = side * wingW * 0.31;
    const dy = eaveY + roofH * 0.36;

    const stripBox = new THREE.Mesh(new THREE.BoxGeometry(span, 1.25, 1.55), roofMat);
    stripBox.position.set(cx, dy, dz);
    stripBox.castShadow = true;
    stripBox.receiveShadow = true;
    parent.add(stripBox);

    const roofCap = new THREE.Mesh(new THREE.BoxGeometry(span + 0.2, 0.14, 1.72), roofMat);
    roofCap.position.set(cx, dy + 0.68, dz);
    roofCap.castShadow = true;
    parent.add(roofCap);

    for (let i = 0; i < windowCount; i++) {
      const wx = lxStart + ((i + 0.5) * span) / windowCount;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.92, 0.12), dormerFrameMat);
      frame.position.set(wx, dy, dz + side * 0.76);
      parent.add(frame);

      const glass = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.72, 0.14), skylightMat);
      glass.position.set(wx, dy, dz + side * 0.77);
      parent.add(glass);

      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.76, 0.16), dormerFrameMat);
      mullion.position.set(wx, dy, dz + side * 0.77);
      parent.add(mullion);
    }
  };

  const addWing = (
    bldg: BuildingData,
    wing: WingData,
    isPrimaryWing: boolean,
    opts?: {
      styleOverride?: FacadeStyle;
      shortStyleOverride?: FacadeStyle;
      isBrickGable?: boolean;
      skipDormers?: boolean;
      roofType?: 'gable' | 'hip';
      hipRidgeHalfLen?: number;
      skipChimneys?: boolean;
      skipCornice?: boolean;
      frontSkipWindows?: [number, number][];
      facadeBaseY?: number;
    }
  ): THREE.Group => {
    const wg = new THREE.Group();
    wg.position.set(wing.cx, wing.baseY, wing.cz);
    wg.rotation.y = -wing.angle;

    const foundationDepth = 4.2;
    const totalWallH = wing.eaveH + foundationDepth;
    const defaultStyle: FacadeStyle =
      bldg.role === 'mill_main' || bldg.role === 'mill_georgian'
        ? 'mill'
        : bldg.role === 'outbuilding'
        ? 'outbuilding'
        : 'house';
    const style = opts?.styleOverride ?? defaultStyle;
    const shortStyle =
      opts?.shortStyleOverride ?? (style === 'mill' ? 'house' : style === 'mill_brick' ? 'brick_cottage' : style);

    const baySpacing = style === 'mill' || style === 'mill_brick' ? 2.85 : 3.2;
    const baysLong = Math.max(1, Math.round(wing.length / baySpacing));
    const baysShort = Math.max(1, Math.round(wing.width / baySpacing));

    const longMat = getFacadeMat(wing.storeys, baysLong, style);
    const frontLongMat = opts?.frontSkipWindows
      ? getFacadeMat(wing.storeys, baysLong, style, opts.frontSkipWindows)
      : longMat;
    const shortMat = getFacadeMat(wing.storeys, baysShort, shortStyle);
    const useBrickGable = opts?.isBrickGable ?? (style === 'mill_brick');

    const facadeBaseY = opts?.facadeBaseY;
    const facadeH = facadeBaseY !== undefined ? wing.eaveH - facadeBaseY : totalWallH;

    const wallBox = new THREE.Mesh(
      new THREE.BoxGeometry(wing.length, facadeH, wing.width),
      [shortMat, shortMat, stoneMat, stoneMat, frontLongMat, longMat]
    );
    wallBox.position.y = facadeBaseY !== undefined ? facadeBaseY + facadeH * 0.5 : wing.eaveH - totalWallH * 0.5;
    wallBox.castShadow = true;
    wallBox.receiveShadow = true;
    wg.add(wallBox);

    if (facadeBaseY !== undefined) {
      const plinthBox = new THREE.Mesh(
        new THREE.BoxGeometry(wing.length, foundationDepth, wing.width),
        stoneMat
      );
      plinthBox.position.y = facadeBaseY - foundationDepth * 0.5;
      plinthBox.castShadow = true;
      plinthBox.receiveShadow = true;
      wg.add(plinthBox);
    }

    const roofH = Math.max(1.2, wing.ridgeH - wing.eaveH);
    const overhang = bldg.role === 'outbuilding' ? 0.2 : 0.36;

    if (!opts?.skipCornice && (bldg.role === 'mill_main' || bldg.role === 'mill_georgian' || bldg.role === 'historic_house')) {
      const cornice = new THREE.Mesh(
        new THREE.BoxGeometry(wing.length + 0.22, 0.22, wing.width + 0.22),
        stoneMat
      );
      cornice.position.y = wing.eaveH - 0.11;
      cornice.castShadow = true;
      cornice.receiveShadow = true;
      wg.add(cornice);
    }

    if (opts?.roofType === 'hip') {
      const ridgeHalfLen = opts.hipRidgeHalfLen ?? Math.max(0.4, wing.length * 0.25);
      const hipGeom = createHippedRoofGeometry(wing.length, wing.width, roofH, ridgeHalfLen, overhang);
      const roofMesh = new THREE.Mesh(hipGeom, roofMat);
      roofMesh.position.y = wing.eaveH;
      roofMesh.castShadow = true;
      roofMesh.receiveShadow = true;
      wg.add(roofMesh);

      const ridgeMesh = new THREE.Mesh(
        new THREE.BoxGeometry(ridgeHalfLen * 2 + 0.25, 0.22, 0.32),
        ridgeMat
      );
      ridgeMesh.position.y = wing.eaveH + roofH + 0.03;
      ridgeMesh.castShadow = true;
      wg.add(ridgeMesh);
    } else {
      const { roofGeom, gableGeom } = createGableRoofGeometry(wing.length, wing.width, roofH, overhang);

      const roofMesh = new THREE.Mesh(roofGeom, roofMat);
      roofMesh.position.y = wing.eaveH;
      roofMesh.castShadow = true;
      roofMesh.receiveShadow = true;
      wg.add(roofMesh);

      const gableMesh = new THREE.Mesh(gableGeom, useBrickGable ? redBrickMat : stoneMat);
      gableMesh.position.y = wing.eaveH;
      gableMesh.castShadow = true;
      gableMesh.receiveShadow = true;
      wg.add(gableMesh);

      const ridgeMesh = new THREE.Mesh(
        new THREE.BoxGeometry(wing.length + overhang * 2, 0.24, 0.34),
        ridgeMat
      );
      ridgeMesh.position.y = wing.eaveH + roofH + 0.04;
      ridgeMesh.castShadow = true;
      wg.add(ridgeMesh);
    }

    // Domestic chimneys on primary wings
    if (!opts?.skipChimneys && bldg.role !== 'outbuilding' && (isPrimaryWing || wing.length > 10)) {
      const chimneyPositions =
        wing.length > 20 ? [-wing.length * 0.32, wing.length * 0.3] : [wing.length * 0.28];
      for (const cxOff of chimneyPositions) {
        const stack = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.9, 0.95), stoneMat);
        stack.position.set(cxOff, wing.eaveH + roofH + 0.5, 0);
        stack.castShadow = true;
        wg.add(stack);

        const pot1 = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.45, 8), potMat);
        pot1.position.set(cxOff - 0.24, wing.eaveH + roofH + 1.62, 0);
        wg.add(pot1);
        const pot2 = pot1.clone();
        pot2.position.x = cxOff + 0.24;
        wg.add(pot2);
      }
    }

    // Conservation roof lights for Georgian Mill & non-Dunkirk wings (Dunkirk Mill uses curated roof detail below)
    if (
      !opts?.skipDormers &&
      (bldg.role === 'mill_main' || bldg.role === 'mill_georgian') &&
      wing.length > 11 &&
      wing.width > 6
    ) {
      const count = Math.min(4, Math.floor(wing.length / 7));
      const slopeAngle = Math.atan2(roofH, wing.width * 0.5);
      for (let i = 0; i < count; i++) {
        const lx = -wing.length * 0.35 + (i + 0.5) * ((wing.length * 0.7) / count);
        for (const side of [-1, 1]) {
          const light = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 1.35), skylightMat);
          light.position.set(lx, wing.eaveH + roofH * 0.52, side * wing.width * 0.24);
          light.rotation.x = side * slopeAngle;
          wg.add(light);
        }
      }
    }

    // Round stone oculus window on gable ends of The Old Counting House (wiki_1.jpg & wiki_4.jpg)
    if (bldg.id === 1123738153) {
      for (const side of [-1, 1]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.1, 8, 20), stoneMat);
        ring.rotation.y = Math.PI / 2;
        ring.position.set(side * (wing.length * 0.5 + 0.04), wing.eaveH + roofH * 0.45, 0);
        wg.add(ring);
        const glass = new THREE.Mesh(new THREE.CircleGeometry(0.38, 16), skylightMat);
        glass.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        glass.position.set(side * (wing.length * 0.5 + 0.06), wing.eaveH + roofH * 0.45, 0);
        wg.add(glass);
      }
    }

    group.add(wg);
    return wg;
  };

  // Curated Dunkirk Mill (1105163846) valley-aligned coordinate helper
  const angLong = 1.0773; // SSE main axis
  const angCross = angLong - Math.PI / 2; // ENE cross axis (-0.4935)
  const ox = -12.0;
  const oz = -90.6;
  const uvToXZ = (u: number, v: number): [number, number] => [
    ox + u * Math.cos(angLong) + v * Math.cos(angCross),
    oz + u * Math.sin(angLong) + v * Math.sin(angCross),
  ];

  const mainBaseY = sampleY(-14.0, -94.0);
  const dunkirkMainWings: WingData[] = [];

  for (const bldg of site.buildings) {
    if (bldg.id === 1105163846) {
      const makeWing = (
        u: number,
        v: number,
        length: number,
        width: number,
        angle: number,
        baseY: number,
        eaveH: number,
        ridgeH: number,
        storeys: number
      ): WingData => {
        const [cx, cz] = uvToXZ(u, v);
        return { cx, cz, length, width, angle, baseY, eaveH, ridgeH, storeys };
      };

      // 0: North-Central Main Range (Playnes Mill — 4 above-ground levels of windows)
      const wNorthMain = makeWing(-21.5, 0.2, 31.0, 10.2, angLong, mainBaseY, 13.9, 17.6, 4);
      dunkirkMainWings.push(wNorthMain);
      const wgNorthMain = addWing(bldg, wNorthMain, true, {
        skipDormers: true,
        skipChimneys: true,
        facadeBaseY: -0.45,
        frontSkipWindows: [[0, 4]],
      });
      addRooflightStrip(wgNorthMain, -13.6, -1.0, 13.9, 3.7, 10.2, 1, true);
      addRooflightStrip(wgNorthMain, 1.0, 13.8, 13.9, 3.7, 10.2, 1, true);
      addRooflightStrip(wgNorthMain, -13.6, 13.8, 13.9, 3.7, 10.2, -1, false);
      addFirewallGable(wgNorthMain, 0.0, 13.9, 3.7, 10.2);
      addFirewallGable(wgNorthMain, 15.1, 13.9, 3.7, 10.2);

      // Playnes Mill deep recessed archway front entrance (bay 4) & sunken tailrace water feature in front
      {
        const playnesBays = Math.round(wNorthMain.length / 2.85);
        const playnesBayW = wNorthMain.length / playnesBays;
        const lx = -wNorthMain.length * 0.5 + (4 + 0.5) * playnesBayW;
        const relY = -0.45;

        const archGroup = new THREE.Group();
        archGroup.position.set(lx, relY, 5.10);

        // 3D extruded Cotswold stone surround with deep arched tunnel reveal
        const archOuter = new THREE.Shape();
        archOuter.moveTo(-1.08, 0);
        archOuter.lineTo(1.08, 0);
        archOuter.lineTo(1.08, 2.72);
        archOuter.lineTo(-1.08, 2.72);
        archOuter.closePath();

        const archHole = new THREE.Path();
        archHole.moveTo(-0.72, 0);
        archHole.lineTo(-0.72, 1.65);
        archHole.absarc(0, 1.65, 0.72, Math.PI, 0, true);
        archHole.lineTo(0.72, 0);
        archHole.closePath();
        archOuter.holes.push(archHole);

        const archGeom = new THREE.ExtrudeGeometry(archOuter, {
          depth: 0.62,
          bevelEnabled: false,
          curveSegments: 20,
        });
        const archMesh = new THREE.Mesh(archGeom, stoneMat);
        archMesh.castShadow = true;
        archMesh.receiveShadow = true;
        archGroup.add(archMesh);

        // Shaded recessed pale-plaster alcove backing & dark inner doorway tucked on the right
        const alcoveMat = new THREE.MeshStandardMaterial({ color: 0x9e9a92, roughness: 0.88 });
        const alcoveLower = new THREE.Mesh(new THREE.BoxGeometry(1.48, 1.68, 0.04), alcoveMat);
        alcoveLower.position.set(0, 0.84, 0.04);
        alcoveLower.receiveShadow = true;
        archGroup.add(alcoveLower);

        const alcoveTop = new THREE.Mesh(new THREE.CircleGeometry(0.74, 20, 0, Math.PI), alcoveMat);
        alcoveTop.position.set(0, 1.65, 0.04);
        archGroup.add(alcoveTop);

        const innerDoorMat = new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.68 });
        const innerDoor = new THREE.Mesh(new THREE.BoxGeometry(0.76, 2.02, 0.05), innerDoorMat);
        innerDoor.position.set(0.26, 1.01, 0.06);
        archGroup.add(innerDoor);

        const floorMat = new THREE.MeshStandardMaterial({ color: 0x5c5852, roughness: 0.9 });
        const archFloor = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.04, 0.64), floorMat);
        archFloor.position.set(0, 0.02, 0.31);
        archFloor.receiveShadow = true;
        archGroup.add(archFloor);

        // Dark Playnes plaque & black wall coach lantern mounted on the front face of the arch
        const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.24, 0.04), ironMat);
        plaque.position.set(0.96, 1.50, 0.64);
        archGroup.add(plaque);

        const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.2), ironMat);
        bracket.position.set(0.96, 2.12, 0.70);
        archGroup.add(bracket);
        const lanternBody = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.12, 0.34, 6),
          doorLanternGlassMat
        );
        lanternBody.position.set(0.96, 2.10, 0.78);
        archGroup.add(lanternBody);
        const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.16, 6), ironMat);
        lanternCap.position.set(0.96, 2.33, 0.78);
        archGroup.add(lanternCap);
        addDoorLanternGlow(archGroup, 0.96, 2.10, 0.78, 0.14);

        wgNorthMain.add(archGroup);

        // Playnes L-shaped stone walkway hugging the building to the right, turning around wCourtyard to the front roadway
        const walkY = relY;
        const playnesWalkGroup = new THREE.Group();

        // Leg 1: paved deck & retaining wall along wgNorthMain (lx = -4.2..+14.53, z = 5.10..7.50)
        const leg1Deck = new THREE.Mesh(new THREE.BoxGeometry(18.73, 0.20, 2.4), playnesPavingMat);
        leg1Deck.position.set(5.165, walkY - 0.08, 6.3);
        leg1Deck.receiveShadow = true;
        playnesWalkGroup.add(leg1Deck);

        const leg1Wall = new THREE.Mesh(new THREE.BoxGeometry(16.35, 2.02, 0.34), stoneMat);
        leg1Wall.position.set(3.975, walkY - 1.19, 7.36);
        leg1Wall.castShadow = true;
        leg1Wall.receiveShadow = true;
        playnesWalkGroup.add(leg1Wall);

        const leftEndWall = new THREE.Mesh(new THREE.BoxGeometry(0.34, 2.02, 2.4), stoneMat);
        leftEndWall.position.set(-4.2, walkY - 1.19, 6.3);
        leftEndWall.castShadow = true;
        leftEndWall.receiveShadow = true;
        playnesWalkGroup.add(leftEndWall);

        // Mill-wheel culvert arch in Leg 1's retaining wall
        const culvertHoleMat = new THREE.MeshStandardMaterial({ color: 0x111315, roughness: 0.95 });
        const culvertOpening = new THREE.Mesh(
          new THREE.CircleGeometry(0.68, 16, 0, Math.PI),
          culvertHoleMat
        );
        culvertOpening.position.set(-1.0, walkY - 0.95, 7.54);
        playnesWalkGroup.add(culvertOpening);
        const culvertLower = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.35), culvertHoleMat);
        culvertLower.position.set(-1.0, walkY - 1.12, 7.54);
        playnesWalkGroup.add(culvertLower);
        const culvertRing = new THREE.Mesh(
          new THREE.TorusGeometry(0.68, 0.11, 7, 16, Math.PI),
          stoneMat
        );
        culvertRing.position.set(-1.0, walkY - 0.95, 7.54);
        playnesWalkGroup.add(culvertRing);

        // Leg 2: paved deck & retaining wall turning right along wCourtyard's north wall out to the front roadway
        const leg2Deck = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.20, 6.91), playnesPavingMat);
        leg2Deck.position.set(13.33, walkY - 0.08, 10.955);
        leg2Deck.receiveShadow = true;
        playnesWalkGroup.add(leg2Deck);

        const leg2Wall = new THREE.Mesh(new THREE.BoxGeometry(0.34, 2.02, 6.91), stoneMat);
        leg2Wall.position.set(12.15, walkY - 1.19, 10.955);
        leg2Wall.castShadow = true;
        leg2Wall.receiveShadow = true;
        playnesWalkGroup.add(leg2Wall);

        // Raised stone patio in the NW inner corner (lx = -14.6..-11.5, z = 5.10..12.6)
        const patioDeck = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.30, 7.5), playnesPavingMat);
        patioDeck.position.set(-13.05, walkY - 0.07, 8.85);
        patioDeck.receiveShadow = true;
        playnesWalkGroup.add(patioDeck);

        const patioSouthWall = new THREE.Mesh(new THREE.BoxGeometry(0.36, 2.0, 7.5), stoneMat);
        patioSouthWall.position.set(-11.5, walkY - 1.22, 8.85);
        patioSouthWall.castShadow = true;
        patioSouthWall.receiveShadow = true;
        playnesWalkGroup.add(patioSouthWall);

        const patioWestWall = new THREE.Mesh(new THREE.BoxGeometry(3.1, 2.0, 0.36), stoneMat);
        patioWestWall.position.set(-13.05, walkY - 1.22, 12.6);
        patioWestWall.castShadow = true;
        patioWestWall.receiveShadow = true;
        playnesWalkGroup.add(patioWestWall);

        // Back-stream emergence arch under Playnes Mill between the patio and the front doorway (lx = -6.3)
        const streamArchOpen = new THREE.Mesh(
          new THREE.CircleGeometry(0.85, 18, 0, Math.PI),
          culvertHoleMat
        );
        streamArchOpen.position.set(-6.3, walkY - 1.05, 5.14);
        playnesWalkGroup.add(streamArchOpen);
        const streamArchLower = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.35), culvertHoleMat);
        streamArchLower.position.set(-6.3, walkY - 1.22, 5.14);
        playnesWalkGroup.add(streamArchLower);
        const streamArchRing = new THREE.Mesh(
          new THREE.TorusGeometry(0.85, 0.14, 8, 18, Math.PI),
          stoneMat
        );
        streamArchRing.position.set(-6.3, walkY - 1.05, 5.15);
        playnesWalkGroup.add(streamArchRing);

        // Curved outer pool contour from patio SE corner (-11.5, 12.6) around to Leg 1/2 corner (12.0, 7.6)
        const poolCurve = new THREE.SplineCurve([
          new THREE.Vector2(-11.5, 12.6),
          new THREE.Vector2(-7.2, 13.7),
          new THREE.Vector2(-1.5, 14.35),
          new THREE.Vector2(4.5, 13.7),
          new THREE.Vector2(8.8, 12.1),
          new THREE.Vector2(11.2, 9.8),
          new THREE.Vector2(12.0, 7.6),
        ]);
        const poolCurvePts = poolCurve.getPoints(24);
        const getOutwardNormal = (u: number): { x: number; z: number } => {
          const tan = poolCurve.getTangent(u);
          const len = Math.hypot(tan.x, tan.y) || 1;
          return { x: -tan.y / len, z: tan.x / len };
        };

        // Sunken tailrace water contained inside the curved pool contour (main basin + back-stream inlet)
        const tailShape = new THREE.Shape();
        tailShape.moveTo(-11.5, -7.42);
        tailShape.lineTo(12.0, -7.42);
        for (let i = poolCurvePts.length - 1; i >= 0; i--) {
          tailShape.lineTo(poolCurvePts[i].x, -poolCurvePts[i].y);
        }
        tailShape.closePath();

        const tailWater = new THREE.Mesh(new THREE.ShapeGeometry(tailShape), featureWaterMat);
        tailWater.rotation.x = -Math.PI / 2;
        tailWater.position.set(0, walkY - 1.15, 0);
        tailWater.receiveShadow = true;
        playnesWalkGroup.add(tailWater);

        const inletWater = new THREE.Mesh(new THREE.PlaneGeometry(7.3, 2.45), featureWaterMat);
        inletWater.rotation.x = -Math.PI / 2;
        inletWater.position.set(-7.85, walkY - 1.15, 6.325);
        inletWater.receiveShadow = true;
        playnesWalkGroup.add(inletWater);

        // Animated water & foam streaks flowing out of the culvert arch (lx = -6.3) into the tailrace pool
        {
          const foamMouth = new THREE.Mesh(
            new THREE.PlaneGeometry(1.45, 1.35),
            new THREE.MeshBasicMaterial({
              map: softGlowTex,
              color: 0xd8eef6,
              transparent: true,
              opacity: 0.48,
              depthWrite: false,
            })
          );
          foamMouth.rotation.x = -Math.PI / 2;
          foamMouth.position.set(-6.3, walkY - 1.12, 5.55);
          foamMouth.renderOrder = 2;
          playnesWalkGroup.add(foamMouth);

          const streakGeom = new THREE.PlaneGeometry(0.32, 1.45);
          const streakSpecs: [number, number, number, number][] = [
            [-0.42, 0.0, 0.38, 0.62],
            [0.0, 0.14, 0.44, 0.72],
            [0.42, 0.28, 0.38, 0.62],
            [-0.22, 0.42, 0.41, 0.58],
            [0.24, 0.56, 0.42, 0.58],
            [-0.50, 0.68, 0.35, 0.48],
            [0.02, 0.78, 0.46, 0.68],
            [0.48, 0.88, 0.35, 0.48],
            [-0.14, 0.22, 0.39, 0.52],
            [0.16, 0.64, 0.40, 0.52],
          ];
          for (const [lane, phase, speed, maxOpacity] of streakSpecs) {
            const mat = new THREE.MeshBasicMaterial({
              map: softGlowTex,
              color: 0xe6f5fa,
              transparent: true,
              opacity: maxOpacity,
              depthWrite: false,
            });
            const mesh = new THREE.Mesh(streakGeom, mat);
            mesh.rotation.x = -Math.PI / 2;
            mesh.renderOrder = 2;
            playnesWalkGroup.add(mesh);
            archFlowItems.push({
              mesh,
              mat,
              phase,
              speed,
              lane,
              baseY: walkY - 1.115,
              maxOpacity,
            });
          }
        }

        // Dense brown & green weed bed covering the east/right half of the pool (lx = -3.8..12.0)
        {
          const rightCurvePts = poolCurvePts.filter((p) => p.x >= -3.8);
          if (rightCurvePts.length >= 2) {
            const weedShape = new THREE.Shape();
            weedShape.moveTo(-3.8, -7.42);
            weedShape.lineTo(12.0, -7.42);
            for (let i = rightCurvePts.length - 1; i >= 0; i--) {
              weedShape.lineTo(rightCurvePts[i].x, -rightCurvePts[i].y);
            }
            // Organic wavy western margin between clear water and weeds
            weedShape.lineTo(-3.2, -12.6);
            weedShape.lineTo(-4.1, -11.2);
            weedShape.lineTo(-3.3, -9.8);
            weedShape.lineTo(-4.0, -8.5);
            weedShape.closePath();

            const weedBaseMat = new THREE.MeshStandardMaterial({
              color: 0x454a28,
              roughness: 0.94,
              metalness: 0.02,
            });
            const weedBase = new THREE.Mesh(new THREE.ShapeGeometry(weedShape), weedBaseMat);
            weedBase.rotation.x = -Math.PI / 2;
            weedBase.position.set(0, walkY - 1.12, 0);
            weedBase.receiveShadow = true;
            playnesWalkGroup.add(weedBase);

            const weedDummy = new THREE.Object3D();
            const moundGeom = new THREE.DodecahedronGeometry(0.42, 0);
            const moundMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
            const weedColors = [
              new THREE.Color(0x5a462c), // Brown sedge
              new THREE.Color(0x6e5534), // Dry russet reed
              new THREE.Color(0x3b5328), // Olive green weed
              new THREE.Color(0x283d1e), // Dark moss green
            ];
            const moundCount = 90;
            const moundMesh = new THREE.InstancedMesh(moundGeom, moundMat, moundCount);
            moundMesh.receiveShadow = true;

            const reedGeom = new THREE.ConeGeometry(0.05, 0.55, 5);
            const reedMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
            const reedCount = 55;
            const reedMesh = new THREE.InstancedMesh(reedGeom, reedMat, reedCount);

            const maxZAtX = (x: number): number => {
              for (let k = 0; k < rightCurvePts.length - 1; k++) {
                const a = rightCurvePts[k];
                const b = rightCurvePts[k + 1];
                if (x >= a.x && x <= b.x) {
                  const f = (x - a.x) / Math.max(0.001, b.x - a.x);
                  return a.y + (b.y - a.y) * f;
                }
              }
              return 10.5;
            };

            for (let i = 0; i < moundCount; i++) {
              const r1 = (Math.sin(i * 12.9898 + 4.14) * 43758.5453) % 1;
              const r2 = (Math.sin(i * 78.233 + 9.21) * 24634.6345) % 1;
              const u = Math.abs(r1);
              const v = Math.abs(r2);
              const wx = -3.7 + u * 15.2;
              const zLim = Math.max(7.8, maxZAtX(wx) - 0.35);
              const wz = 7.6 + v * (zLim - 7.6);
              weedDummy.position.set(wx, walkY - 1.06, wz);
              weedDummy.rotation.set(0, u * Math.PI * 2, 0);
              weedDummy.scale.set(0.75 + v * 0.9, 0.25 + u * 0.35, 0.75 + (1 - v) * 0.8);
              weedDummy.updateMatrix();
              moundMesh.setMatrixAt(i, weedDummy.matrix);
              moundMesh.setColorAt(i, weedColors[i % weedColors.length]);
            }
            moundMesh.instanceMatrix.needsUpdate = true;
            if (moundMesh.instanceColor) moundMesh.instanceColor.needsUpdate = true;
            playnesWalkGroup.add(moundMesh);

            for (let i = 0; i < reedCount; i++) {
              const r1 = (Math.sin(i * 19.31 + 2.7) * 31415.926) % 1;
              const r2 = (Math.sin(i * 43.17 + 7.3) * 27182.818) % 1;
              const u = Math.abs(r1);
              const v = Math.abs(r2);
              const wx = -3.6 + u * 15.0;
              const zLim = Math.max(7.8, maxZAtX(wx) - 0.3);
              const wz = 7.6 + v * (zLim - 7.6);
              weedDummy.position.set(wx, walkY - 0.86, wz);
              weedDummy.rotation.set((u - 0.5) * 0.28, v * Math.PI * 2, (v - 0.5) * 0.28);
              weedDummy.scale.set(1.0, 0.7 + u * 0.8, 1.0);
              weedDummy.updateMatrix();
              reedMesh.setMatrixAt(i, weedDummy.matrix);
              reedMesh.setColorAt(i, weedColors[(i * 3 + 1) % weedColors.length]);
            }
            reedMesh.instanceMatrix.needsUpdate = true;
            if (reedMesh.instanceColor) reedMesh.instanceColor.needsUpdate = true;
            playnesWalkGroup.add(reedMesh);
          }
        }

        // Black iron railings along the left doorway return, Leg 1, patio front edge, and curved pool perimeter
        const railPostGeom = new THREE.BoxGeometry(0.045, 0.98, 0.045);
        const addRailingSegment = (
          x0: number,
          z0: number,
          x1: number,
          z1: number,
          stepM: number,
          skipStartPost = false
        ) => {
          const dx = x1 - x0;
          const dz = z1 - z0;
          const len = Math.hypot(dx, dz);
          const cx = (x0 + x1) * 0.5;
          const cz = (z0 + z1) * 0.5;
          const yaw = Math.atan2(dx, dz);

          const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, len), ironMat);
          topBar.position.set(cx, walkY + 0.95, cz);
          topBar.rotation.y = yaw;
          playnesWalkGroup.add(topBar);

          const midBar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, len), ironMat);
          midBar.position.set(cx, walkY + 0.55, cz);
          midBar.rotation.y = yaw;
          playnesWalkGroup.add(midBar);

          const count = Math.max(1, Math.round(len / stepM));
          for (let i = skipStartPost ? 1 : 0; i <= count; i++) {
            const t = i / count;
            const post = new THREE.Mesh(railPostGeom, ironMat);
            post.position.set(x0 + dx * t, walkY + 0.49, z0 + dz * t);
            playnesWalkGroup.add(post);
          }
        };

        addRailingSegment(-4.2, 5.1, -4.2, 7.45, 1.2); // Left-end return beside doorway
        addRailingSegment(-4.2, 7.42, 12.0, 7.42, 1.8); // Leg 1 outer walkway railing
        addRailingSegment(-14.5, 12.58, -11.5, 12.6, 1.5); // Patio south edge railing
        for (let i = 0; i < poolCurvePts.length - 1; i++) {
          const a = poolCurvePts[i];
          const b = poolCurvePts[i + 1];
          addRailingSegment(a.x, a.y, b.x, b.y, 1.8, i > 0);
        }

        // Kerbed flowerbed, shrubs, and heritage street lamp (at blue X) following the curved pool contour
        {
          const bedSamples = 20;
          const bedSoilMat = new THREE.MeshStandardMaterial({ color: 0x342a21, roughness: 0.96 });
          const innerPts: { x: number; z: number }[] = [];
          const outerPts: { x: number; z: number }[] = [];
          const midPts: { x: number; z: number }[] = [];
          for (let i = 0; i <= bedSamples; i++) {
            const u = i / bedSamples;
            const pt = poolCurve.getPoint(u);
            const n = getOutwardNormal(u);
            innerPts.push({ x: pt.x + n.x * 0.14, z: pt.y + n.z * 0.14 });
            midPts.push({ x: pt.x + n.x * 0.78, z: pt.y + n.z * 0.78 });
            outerPts.push({ x: pt.x + n.x * 1.44, z: pt.y + n.z * 1.44 });
          }

          const addBedSegment = (
            a: { x: number; z: number },
            b: { x: number; z: number },
            width: number,
            height: number,
            yCenter: number,
            mat: THREE.Material
          ) => {
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const len = Math.hypot(dx, dz) + 0.08;
            const seg = new THREE.Mesh(new THREE.BoxGeometry(width, height, len), mat);
            seg.position.set((a.x + b.x) * 0.5, yCenter, (a.z + b.z) * 0.5);
            seg.rotation.y = Math.atan2(dx, dz);
            seg.receiveShadow = true;
            playnesWalkGroup.add(seg);
          };

          for (let i = 0; i < bedSamples; i++) {
            addBedSegment(outerPts[i], outerPts[i + 1], 0.20, 0.22, walkY - 0.01, playnesPavingMat);
            addBedSegment(midPts[i], midPts[i + 1], 1.24, 0.14, walkY - 0.02, bedSoilMat);
          }
          // Short return kerbs at the patio end and courtyard end of the curved bed
          addBedSegment(innerPts[0], outerPts[0], 0.20, 0.22, walkY - 0.01, playnesPavingMat);
          addBedSegment(innerPts[bedSamples], outerPts[bedSamples], 0.20, 0.22, walkY - 0.01, playnesPavingMat);

          const bedShrubGeom = new THREE.DodecahedronGeometry(1, 0);
          const bedShrubMats = [
            new THREE.MeshStandardMaterial({ color: 0x284028, roughness: 0.9 }), // Dark evergreen
            new THREE.MeshStandardMaterial({ color: 0x445a3a, roughness: 0.9 }), // Sage herb green
            new THREE.MeshStandardMaterial({ color: 0x7a4b2d, roughness: 0.88 }), // Warm russet twigs
          ];
          for (let idx = 0; idx < 14; idx++) {
            const u = 0.05 + (idx / 13) * 0.90;
            const pt = poolCurve.getPoint(u);
            const n = getOutwardNormal(u);
            const off = 0.78 + ((idx % 3) - 1) * 0.12;
            const sx = pt.x + n.x * off;
            const sz = pt.y + n.z * off;
            const rad = 0.36 + ((idx * 37) % 10) * 0.022;
            const hScale = 0.38 + ((idx * 53) % 10) * 0.028;
            const mIdx = idx % 3;
            for (const [ox, oz, sMul] of [
              [0, 0, 1.0],
              [-rad * 0.40, rad * 0.15, 0.68],
              [rad * 0.36, -rad * 0.14, 0.64],
            ]) {
              const shrub = new THREE.Mesh(bedShrubGeom, bedShrubMats[mIdx]);
              shrub.position.set(sx + ox, walkY + 0.05 + hScale * 0.42 * sMul, sz + oz);
              shrub.scale.set(rad * sMul, hScale * sMul, rad * sMul);
              shrub.rotation.y = (idx + 1) * 1.1;
              shrub.receiveShadow = true;
              playnesWalkGroup.add(shrub);
            }
          }

          const bedFlowerGeom = new THREE.SphereGeometry(0.10, 6, 5);
          const bedFlowerMats = [
            new THREE.MeshStandardMaterial({ color: 0xd96b88, roughness: 0.75 }),
            new THREE.MeshStandardMaterial({ color: 0xe6c24a, roughness: 0.75 }),
            new THREE.MeshStandardMaterial({ color: 0x9c7ec4, roughness: 0.75 }),
            new THREE.MeshStandardMaterial({ color: 0xc43c44, roughness: 0.75 }),
          ];
          for (let idx = 0; idx < 12; idx++) {
            const u = 0.08 + (idx / 11) * 0.84;
            const pt = poolCurve.getPoint(u);
            const n = getOutwardNormal(u);
            const off = 0.78 + (idx % 2 === 0 ? 0.14 : -0.14);
            const bloom = new THREE.Mesh(bedFlowerGeom, bedFlowerMats[idx % bedFlowerMats.length]);
            bloom.position.set(pt.x + n.x * off, walkY + 0.18, pt.y + n.z * off);
            playnesWalkGroup.add(bloom);
          }

          // Heritage black cast-iron street lamp at the blue X position along the curved flowerbed
          const lampU = 0.62;
          const lampBasePt = poolCurve.getPoint(lampU);
          const lampNorm = getOutwardNormal(lampU);
          addHeritageStreetLamp(
            playnesWalkGroup,
            lampBasePt.x + lampNorm.x * 0.78,
            walkY + 0.05,
            lampBasePt.y + lampNorm.z * 0.78
          );
        }

        wgNorthMain.add(playnesWalkGroup);
      }

      // Heritage black cast-iron street lamps by the bridge & courtyard driveway verge (light up at night)
      for (const [lu, lv] of [
        [-42.5, -15.5],
        [-25.5, -27.5],
      ]) {
        const [slx, slz] = uvToXZ(lu, lv);
        const sly = sampleY(slx, slz);
        addHeritageStreetLamp(group, slx, sly, slz);
      }

      // 1a: Middlemoor Mill (4 above-ground storeys, stepped 1.6m forward relative to Coopers Mill)
      const wMiddlemoor = makeWing(3.2, -0.65, 19.6, 11.7, angLong, mainBaseY, 13.9, 17.6, 4);
      dunkirkMainWings.push(wMiddlemoor);
      const wgMiddlemoor = addWing(bldg, wMiddlemoor, true, {
        skipDormers: true,
        skipChimneys: true,
        facadeBaseY: -0.45,
        frontSkipWindows: [
          [0, 2],
          [0, 3],
          [0, 4],
        ],
      });
      for (const lx of [-4.2, 0.6, 5.4]) {
        addGabledDormer(wgMiddlemoor, lx, 13.9, 3.7, 11.7, 1);
      }

      // Middlemoor corner water feature + 2 tall glowing windows + Middlemoor front door
      {
        const midBays = Math.round(wMiddlemoor.length / 2.85);
        const midBayW = wMiddlemoor.length / midBays;
        const midFrontZ = wMiddlemoor.width * 0.5 + 0.02;
        const midGroundY = -0.45;

        // Two tall ground-floor multi-pane windows (bays 2 & 3) beside the corner water feature
        for (const bayIdx of [2, 3]) {
          const lx = -wMiddlemoor.length * 0.5 + (bayIdx + 0.5) * midBayW;
          const relY = midGroundY;
          const winW = 1.24;
          const winH = 2.34;

          const winGroup = new THREE.Group();
          winGroup.position.set(lx, relY, midFrontZ);

          const frameOuter = new THREE.Mesh(
            new THREE.BoxGeometry(winW + 0.14, winH + 0.12, 0.10),
            dormerFrameMat
          );
          frameOuter.position.set(0, 0.06 + winH * 0.5, 0);
          winGroup.add(frameOuter);

          const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.14, 0.14), stoneMat);
          lintel.position.set(0, 0.06 + winH + 0.09, 0.02);
          lintel.castShadow = true;
          winGroup.add(lintel);

          const glass = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), tallWinGlassMat);
          glass.position.set(0, 0.06 + winH * 0.5, 0.056);
          winGroup.add(glass);

          // Vertical center mullion + 2 horizontal transoms
          const vMul = new THREE.Mesh(new THREE.BoxGeometry(0.045, winH, 0.03), dormerFrameMat);
          vMul.position.set(0, 0.06 + winH * 0.5, 0.062);
          winGroup.add(vMul);
          for (const hFrac of [0.34, 0.68]) {
            const hMul = new THREE.Mesh(new THREE.BoxGeometry(winW, 0.04, 0.03), dormerFrameMat);
            hMul.position.set(0, 0.06 + winH * hFrac, 0.062);
            winGroup.add(hMul);
          }

          wgMiddlemoor.add(winGroup);
        }

        // Middlemoor front door (bay 4, right of both tall windows): vision pane, 3-pane fanlight, plaque & lantern
        {
          const lx = -wMiddlemoor.length * 0.5 + (4 + 0.5) * midBayW;
          const relY = midGroundY;
          const creamDoorMat = new THREE.MeshStandardMaterial({ color: 0xe8e3d5, roughness: 0.62 });
          const doorFrameMat = new THREE.MeshStandardMaterial({ color: 0xc9c2b2, roughness: 0.78 });

          const doorGroup = new THREE.Group();
          doorGroup.position.set(lx, relY, midFrontZ);

          const surround = new THREE.Mesh(new THREE.BoxGeometry(1.36, 2.52, 0.12), doorFrameMat);
          surround.position.set(0, 1.26, 0);
          surround.castShadow = true;
          doorGroup.add(surround);

          const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.14, 0.14), stoneMat);
          lintel.position.set(0, 2.56, 0.02);
          lintel.castShadow = true;
          doorGroup.add(lintel);

          const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.08, 2.02, 0.14), creamDoorMat);
          leaf.position.set(0, 1.01, 0.02);
          doorGroup.add(leaf);

          const visionPane = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26), tallWinGlassMat);
          visionPane.position.set(0, 1.56, 0.095);
          doorGroup.add(visionPane);

          const letterbox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.04), ironMat);
          letterbox.position.set(0, 0.94, 0.10);
          doorGroup.add(letterbox);

          // 3-pane glazed fanlight transom above door leaf
          const transom = new THREE.Mesh(new THREE.PlaneGeometry(1.08, 0.34), tallWinGlassMat);
          transom.position.set(0, 2.26, 0.092);
          doorGroup.add(transom);
          for (const mx of [-0.18, 0.18]) {
            const tm = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.34, 0.03), dormerFrameMat);
            tm.position.set(mx, 2.26, 0.098);
            doorGroup.add(tm);
          }

          // Black "MIDDLEMOOR MILL 14-23 / AVENING MILL 1-9" plaque & coach lantern on right, twin intercoms on left
          const midSignCanvas = document.createElement('canvas');
          midSignCanvas.width = 256;
          midSignCanvas.height = 128;
          const mCtx = midSignCanvas.getContext('2d');
          if (mCtx) {
            mCtx.fillStyle = '#15181c';
            mCtx.fillRect(0, 0, 256, 128);
            mCtx.strokeStyle = '#60666e';
            mCtx.lineWidth = 4;
            mCtx.strokeRect(4, 4, 248, 120);
            mCtx.fillStyle = '#f4f1ea';
            mCtx.font = 'bold 19px Georgia, serif';
            mCtx.textAlign = 'center';
            mCtx.fillText('MIDDLEMOOR', 128, 34);
            mCtx.fillText('MILL  14\u201323', 128, 56);
            mCtx.fillText('AVENING', 128, 86);
            mCtx.fillText('MILL  1\u20139', 128, 108);
          }
          const midSignTex = new THREE.CanvasTexture(midSignCanvas);
          midSignTex.colorSpace = THREE.SRGBColorSpace;
          const plaque = new THREE.Mesh(
            new THREE.BoxGeometry(0.46, 0.24, 0.03),
            [
              ironMat,
              ironMat,
              ironMat,
              ironMat,
              new THREE.MeshStandardMaterial({ map: midSignTex, roughness: 0.45 }),
              ironMat,
            ]
          );
          plaque.position.set(1.02, 1.55, 0.04);
          doorGroup.add(plaque);

          const intercomFrameMat = new THREE.MeshStandardMaterial({
            color: 0x4b5058,
            roughness: 0.45,
            metalness: 0.55,
          });
          const intercomFaceMat = new THREE.MeshStandardMaterial({
            color: 0xc8ccd2,
            emissive: new THREE.Color(0xffe4aa),
            emissiveIntensity: 0.16,
            roughness: 0.35,
            metalness: 0.3,
          });
          for (const ix of [-0.92, -1.14]) {
            const box = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.44, 0.05), intercomFrameMat);
            box.position.set(ix, 1.48, 0.03);
            doorGroup.add(box);
            const face = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.34, 0.02), intercomFaceMat);
            face.position.set(ix, 1.47, 0.055);
            doorGroup.add(face);
          }

          const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.2), ironMat);
          bracket.position.set(0.86, 2.1, 0.09);
          doorGroup.add(bracket);
          const lanternBody = new THREE.Mesh(
            new THREE.CylinderGeometry(0.16, 0.12, 0.34, 6),
            doorLanternGlassMat
          );
          lanternBody.position.set(0.86, 2.08, 0.18);
          doorGroup.add(lanternBody);
          const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.16, 6), ironMat);
          lanternCap.position.set(0.86, 2.31, 0.18);
          doorGroup.add(lanternCap);
          addDoorLanternGlow(doorGroup, 0.86, 2.08, 0.18, 0.14);

          wgMiddlemoor.add(doorGroup);
        }

        // Corner sunken water feature & black iron railings aligned forward with the courtyard wing stonework
        {
          const basinDepth = 5.45;
          const basinGroup = new THREE.Group();
          basinGroup.position.set(-1.2, midGroundY, midFrontZ - 0.02);

          // Curved yellow contour of the Middlemoor pool from top-right near door path to bottom-left wing
          const midPoolCurve = new THREE.SplineCurve([
            new THREE.Vector2(1.65, 0.15),
            new THREE.Vector2(2.35, 1.15),
            new THREE.Vector2(2.45, 2.35),
            new THREE.Vector2(2.50, 3.45),
            new THREE.Vector2(1.90, 4.15),
            new THREE.Vector2(0.70, 4.75),
            new THREE.Vector2(-0.70, 5.10),
            new THREE.Vector2(-1.85, 5.20),
            new THREE.Vector2(-2.85, 5.20),
          ]);
          const midPoolPts = midPoolCurve.getPoints(22);

          const poolShape = new THREE.Shape();
          poolShape.moveTo(-2.85, -0.15);
          poolShape.lineTo(1.65, -0.15);
          for (const p of midPoolPts) {
            poolShape.lineTo(p.x, -p.y);
          }
          poolShape.closePath();

          const poolWater = new THREE.Mesh(new THREE.ShapeGeometry(poolShape), featureWaterMat);
          poolWater.rotation.x = -Math.PI / 2;
          poolWater.position.set(0, -1.35, 0);
          poolWater.receiveShadow = true;
          basinGroup.add(poolWater);

          // Dark submerged silt bed below the sunken water
          const siltBedMat = new THREE.MeshStandardMaterial({ color: 0x161b18, roughness: 0.95 });
          const siltBed = new THREE.Mesh(new THREE.ShapeGeometry(poolShape), siltBedMat);
          siltBed.rotation.x = -Math.PI / 2;
          siltBed.position.set(0, -1.48, 0);
          basinGroup.add(siltBed);

          // Solid terrace/gravel deck inside the 45-degree chamfered railing corner
          const terraceShape = new THREE.Shape();
          terraceShape.moveTo(1.65, -0.15);
          terraceShape.lineTo(2.85, -0.15);
          terraceShape.lineTo(2.85, -3.55);
          terraceShape.lineTo(0.95, -basinDepth);
          terraceShape.lineTo(-2.85, -basinDepth);
          terraceShape.lineTo(-2.85, -5.20);
          for (let i = midPoolPts.length - 1; i >= 0; i--) {
            terraceShape.lineTo(midPoolPts[i].x, -midPoolPts[i].y);
          }
          terraceShape.closePath();
          const terraceDeck = new THREE.Mesh(new THREE.ShapeGeometry(terraceShape), courtyardGravelMat);
          terraceDeck.rotation.x = -Math.PI / 2;
          terraceDeck.position.set(0, 0.02, 0);
          terraceDeck.receiveShadow = true;
          basinGroup.add(terraceDeck);

          // Helper to test whether (px, pz) lies inside the curved pool contour
          const inPoolContour = (px: number, pz: number) => {
            if (px < -2.7 || pz < 0.25 || pz > 5.15) return false;
            let bestMaxX = -99;
            for (let i = 0; i < midPoolPts.length - 1; i++) {
              const a = midPoolPts[i];
              const b = midPoolPts[i + 1];
              if ((a.y <= pz && b.y >= pz) || (b.y <= pz && a.y >= pz)) {
                const f = Math.abs(b.y - a.y) < 0.001 ? 0 : (pz - a.y) / (b.y - a.y);
                const maxX = a.x + (b.x - a.x) * f;
                if (maxX > bestMaxX) bestMaxX = maxX;
              }
            }
            return px < bestMaxX - 0.22;
          };

          // Dense marsh weeds, rushes & low sedge tussocks (kept inside the curved pool contour)
          const weedRand = (seed: number) => {
            const v = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
            return v - Math.floor(v);
          };
          const inOpenPocket = (px: number, pz: number) =>
            Math.hypot(px - -0.35, pz - 2.1) < 0.85 ||
            Math.hypot(px - 0.85, pz - 4.3) < 0.90 ||
            Math.hypot(px - -0.95, pz - 5.6) < 0.80;

          const weedPadMat = new THREE.MeshStandardMaterial({ color: 0x2f3e24, roughness: 0.92 });
          const padGeom = new THREE.SphereGeometry(0.42, 8, 6);
          const padCount = 34;
          const padMesh = new THREE.InstancedMesh(padGeom, weedPadMat, padCount);
          const weedDummy = new THREE.Object3D();
          let placedPads = 0;
          for (let s = 1; s < 400 && placedPads < padCount; s++) {
            const px = -2.55 + weedRand(s * 3.1) * 4.8;
            const pz = 0.45 + weedRand(s * 5.7) * (basinDepth - 0.9);
            if (!inPoolContour(px, pz) || inOpenPocket(px, pz)) continue;
            const sc = 0.8 + weedRand(s * 7.3) * 0.65;
            weedDummy.position.set(px, -1.32, pz);
            weedDummy.rotation.set(0, weedRand(s * 9.1) * Math.PI, 0);
            weedDummy.scale.set(sc, 0.28 * sc, sc * (0.85 + weedRand(s * 11.3) * 0.3));
            weedDummy.updateMatrix();
            padMesh.setMatrixAt(placedPads++, weedDummy.matrix);
          }
          padMesh.count = placedPads;
          padMesh.instanceMatrix.needsUpdate = true;
          basinGroup.add(padMesh);

          const weedGreenMat = new THREE.MeshStandardMaterial({ color: 0x3a4d2c, roughness: 0.88 });
          const weedRussetMat = new THREE.MeshStandardMaterial({ color: 0x5c4c30, roughness: 0.9 });
          const reedGeom = new THREE.ConeGeometry(0.036, 1.0, 5);
          const addReedBatch = (mat: THREE.MeshStandardMaterial, count: number, seedBase: number) => {
            const mesh = new THREE.InstancedMesh(reedGeom, mat, count);
            let placed = 0;
            for (let s = 1; s < count * 6 && placed < count; s++) {
              const idx = seedBase + s;
              const px = -2.65 + weedRand(idx * 2.3) * 5.0;
              const pz = 0.35 + weedRand(idx * 4.1) * (basinDepth - 0.7);
              if (!inPoolContour(px, pz) || inOpenPocket(px, pz)) continue;
              const h = 0.45 + weedRand(idx * 6.7) * 0.85;
              const leanA = weedRand(idx * 8.9) * Math.PI * 2;
              const leanT = 0.08 + weedRand(idx * 10.3) * 0.28;
              weedDummy.position.set(px, -1.35 + h * 0.42, pz);
              weedDummy.rotation.set(Math.sin(leanA) * leanT, 0, Math.cos(leanA) * leanT);
              weedDummy.scale.set(1, h, 1);
              weedDummy.updateMatrix();
              mesh.setMatrixAt(placed++, weedDummy.matrix);
            }
            mesh.count = placed;
            mesh.instanceMatrix.needsUpdate = true;
            basinGroup.add(mesh);
          };
          addReedBatch(weedGreenMat, 220, 100);
          addReedBatch(weedRussetMat, 140, 1000);

          // Vertical retaining wall + low roadway-grey kerb & shrubs following the yellow pool contour
          for (let i = 0; i < midPoolPts.length - 1; i++) {
            const a = midPoolPts[i];
            const b = midPoolPts[i + 1];
            const dx = b.x - a.x;
            const dz = b.y - a.y;
            const len = Math.hypot(dx, dz) + 0.06;
            const yaw = Math.atan2(dx, dz);

            const innerWall = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.52, len), stoneMat);
            innerWall.position.set((a.x + b.x) * 0.5, -0.74, (a.y + b.y) * 0.5);
            innerWall.rotation.y = yaw;
            innerWall.receiveShadow = true;
            basinGroup.add(innerWall);

            const kerb = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, len), playnesPavingMat);
            kerb.position.set((a.x + b.x) * 0.5, 0.07, (a.y + b.y) * 0.5);
            kerb.rotation.y = yaw;
            kerb.receiveShadow = true;
            basinGroup.add(kerb);
          }

          const borderShrubGeom = new THREE.DodecahedronGeometry(1, 0);
          const borderShrubMats = [
            new THREE.MeshStandardMaterial({ color: 0x284028, roughness: 0.9 }),
            new THREE.MeshStandardMaterial({ color: 0x445a3a, roughness: 0.9 }),
            new THREE.MeshStandardMaterial({ color: 0x6f482b, roughness: 0.88 }),
          ];
          for (let idx = 0; idx < 11; idx++) {
            const u = 0.05 + (idx / 10) * 0.90;
            const pt = midPoolCurve.getPoint(u);
            const tan = midPoolCurve.getTangent(u);
            const tLen = Math.hypot(tan.x, tan.y) || 1;
            // Outward normal (toward +X / +Z terrace)
            const nx = tan.y / tLen;
            const nz = -tan.x / tLen;
            const sx = pt.x + nx * 0.22;
            const sz = pt.y + nz * 0.22;
            const rad = 0.24 + ((idx * 37) % 10) * 0.015;
            const hScale = 0.26 + ((idx * 43) % 10) * 0.018;
            const shrub = new THREE.Mesh(borderShrubGeom, borderShrubMats[idx % 3]);
            shrub.position.set(sx, 0.12 + hScale * 0.42, sz);
            shrub.scale.set(rad, hScale, rad);
            shrub.rotation.y = idx * 1.1;
            shrub.receiveShadow = true;
            basinGroup.add(shrub);
          }

          // Wooden bench backed against the outside of the 45-degree corner railing, facing SW into the sun
          {
            const benchGroup = new THREE.Group();
            benchGroup.position.set(2.16, 0.02, 4.76);
            benchGroup.rotation.y = -Math.PI * 0.75;

            const benchWoodMat = new THREE.MeshStandardMaterial({ color: 0x9c6e42, roughness: 0.80 });
            // Two dark end leg frames
            for (const lx of [-0.72, 0.72]) {
              const legFrame = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.44, 0.50), ironMat);
              legFrame.position.set(lx, 0.22, 0);
              legFrame.castShadow = true;
              benchGroup.add(legFrame);

              const backPost = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.48, 0.06), ironMat);
              backPost.position.set(lx, 0.64, 0.22);
              backPost.rotation.x = 0.12;
              benchGroup.add(backPost);
            }
            // Seat & backrest timber slats
            for (const sz of [-0.14, 0.0, 0.14]) {
              const slat = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.045, 0.11), benchWoodMat);
              slat.position.set(0, 0.45, sz);
              slat.castShadow = true;
              benchGroup.add(slat);
            }
            for (const [sy, sz] of [
              [0.62, 0.21],
              [0.74, 0.23],
              [0.86, 0.25],
            ]) {
              const backSlat = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.08, 0.04), benchWoodMat);
              backSlat.position.set(0, sy, sz);
              backSlat.rotation.x = 0.12;
              backSlat.castShadow = true;
              benchGroup.add(backSlat);
            }
            basinGroup.add(benchGroup);
          }

          // Very short stone kerb (0.24m above gravel/roadway) with black 3-rail iron fence on top
          const chamferLen = Math.hypot(1.90, 1.90);
          const chamferYaw = Math.atan2(1.90, -1.90);
          const kerbH = 0.56;
          const kerbY = -0.04; // top at +0.24m above gravel/roadway, bottom -0.32m

          const basinFrontWall = new THREE.Mesh(new THREE.BoxGeometry(3.85, kerbH, 0.28), stoneMat);
          basinFrontWall.position.set(-0.95, kerbY, basinDepth);
          basinFrontWall.castShadow = true;
          basinFrontWall.receiveShadow = true;
          basinGroup.add(basinFrontWall);

          const basinSideWall = new THREE.Mesh(new THREE.BoxGeometry(0.28, kerbH, 3.55), stoneMat);
          basinSideWall.position.set(2.85, kerbY, 1.775);
          basinSideWall.castShadow = true;
          basinSideWall.receiveShadow = true;
          basinGroup.add(basinSideWall);

          const basinChamferWall = new THREE.Mesh(new THREE.BoxGeometry(0.28, kerbH, chamferLen + 0.14), stoneMat);
          basinChamferWall.position.set(1.90, kerbY, 4.50);
          basinChamferWall.rotation.y = chamferYaw;
          basinChamferWall.castShadow = true;
          basinChamferWall.receiveShadow = true;
          basinGroup.add(basinChamferWall);

          // Black 3-rail iron railings mounted on top of the short stone kerb (+0.24m)
          const railTopFront = new THREE.Mesh(new THREE.BoxGeometry(3.80, 0.04, 0.04), ironMat);
          railTopFront.position.set(-0.95, 1.18, basinDepth);
          basinGroup.add(railTopFront);
          const railMidFront = new THREE.Mesh(new THREE.BoxGeometry(3.80, 0.03, 0.03), ironMat);
          railMidFront.position.set(-0.95, 0.72, basinDepth);
          basinGroup.add(railMidFront);
          const railLowFront = new THREE.Mesh(new THREE.BoxGeometry(3.80, 0.03, 0.03), ironMat);
          railLowFront.position.set(-0.95, 0.44, basinDepth);
          basinGroup.add(railLowFront);
          const postGeom = new THREE.BoxGeometry(0.045, 0.96, 0.045);
          for (const px of [-2.85, -1.58, -0.32, 0.95]) {
            const post = new THREE.Mesh(postGeom, ironMat);
            post.position.set(px, 0.72, basinDepth);
            basinGroup.add(post);
          }

          const railTopChamfer = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, chamferLen), ironMat);
          railTopChamfer.position.set(1.90, 1.18, 4.50);
          railTopChamfer.rotation.y = chamferYaw;
          basinGroup.add(railTopChamfer);
          const railMidChamfer = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, chamferLen), ironMat);
          railMidChamfer.position.set(1.90, 0.72, 4.50);
          railMidChamfer.rotation.y = chamferYaw;
          basinGroup.add(railMidChamfer);
          const railLowChamfer = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, chamferLen), ironMat);
          railLowChamfer.position.set(1.90, 0.44, 4.50);
          railLowChamfer.rotation.y = chamferYaw;
          basinGroup.add(railLowChamfer);
          const chamferPost = new THREE.Mesh(postGeom, ironMat);
          chamferPost.position.set(1.90, 0.72, 4.50);
          basinGroup.add(chamferPost);

          const railTopSide = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 3.55), ironMat);
          railTopSide.position.set(2.85, 1.18, 1.775);
          basinGroup.add(railTopSide);
          const railMidSide = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 3.55), ironMat);
          railMidSide.position.set(2.85, 0.72, 1.775);
          basinGroup.add(railMidSide);
          const railLowSide = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 3.55), ironMat);
          railLowSide.position.set(2.85, 0.44, 1.775);
          basinGroup.add(railLowSide);
          for (const pz of [1.18, 2.36, 3.55]) {
            const sidePost = new THREE.Mesh(postGeom, ironMat);
            sidePost.position.set(2.85, 0.72, pz);
            basinGroup.add(sidePost);
          }

          wgMiddlemoor.add(basinGroup);
        }
      }

      // 1b: Coopers Mill (5 above-ground levels of windows, ridge continuing straight to south end u = 46.8)
      const wCoopers = makeWing(29.9, 0.2, 33.8, 10.2, angLong, mainBaseY, 13.9, 17.6, 5);
      dunkirkMainWings.push(wCoopers);
      const wgCoopers = addWing(bldg, wCoopers, true, {
        skipDormers: true,
        skipChimneys: true,
        facadeBaseY: -0.45,
        frontSkipWindows: [
          [0, 6],
          [0, 4],
          [0, 1],
        ],
      });
      for (const lx of [-13.6, -8.5, -3.4, 1.5, 14.0]) {
        addGabledDormer(wgCoopers, lx, 13.9, 3.7, 10.2, 1);
      }

      // Three Coopers west-facade front doors aligned cleanly to bays 6 (corner), 4 (Door 11) & 1 (Door 12)
      {
        const creamDoorMat = new THREE.MeshStandardMaterial({ color: 0xe8e3d5, roughness: 0.62 });
        const doorFrameMat = new THREE.MeshStandardMaterial({ color: 0xc9c2b2, roughness: 0.78 });

        const coopersBays = Math.round(wCoopers.length / 2.85);
        const bayWidth = wCoopers.length / coopersBays;

        for (const [bayIdx, isCorner] of [
          [6, true],
          [4, false],
          [1, false],
        ] as [number, boolean][]) {
          const lx = -wCoopers.length * 0.5 + (bayIdx + 0.5) * bayWidth;
          const uDoor = 29.9 + lx;
          const [dx, dz] = uvToXZ(uDoor, -5.2);
          const relY = sampleY(dx, dz) - mainBaseY;
          const doorH = 2.12;

          const doorGroup = new THREE.Group();
          doorGroup.position.set(lx, relY, 5.12);

          // Cream/stone surround
          const surround = new THREE.Mesh(
            new THREE.BoxGeometry(1.32, doorH + 0.14, 0.12),
            doorFrameMat
          );
          surround.position.set(0, (doorH + 0.14) * 0.5, 0);
          surround.castShadow = true;
          doorGroup.add(surround);

          // Dressed Cotswold stone header lintel matching neighbouring windows
          const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.14, 0.14), stoneMat);
          lintel.position.set(0, doorH + 0.16, 0.02);
          lintel.castShadow = true;
          doorGroup.add(lintel);

          // Cream painted timber door leaf
          const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.06, doorH, 0.14), creamDoorMat);
          leaf.position.set(0, doorH * 0.5, 0.02);
          doorGroup.add(leaf);

          // Dark letterbox & handle
          const letterbox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.04), ironMat);
          letterbox.position.set(0, 1.02, 0.10);
          doorGroup.add(letterbox);

          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.05), ironMat);
          handle.position.set(0.36, 1.0, 0.10);
          doorGroup.add(handle);

          // Black wall lantern above the door
          const lanternBody = new THREE.Mesh(
            new THREE.CylinderGeometry(0.16, 0.12, 0.34, 6),
            doorLanternGlassMat
          );
          lanternBody.position.set(0, doorH + 0.30, 0.16);
          doorGroup.add(lanternBody);

          const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.16, 6), ironMat);
          lanternCap.position.set(0, doorH + 0.53, 0.16);
          doorGroup.add(lanternCap);
          addDoorLanternGlow(doorGroup, 0, doorH + 0.30, 0.16, 0.14);

          if (isCorner) {
            const stepPad = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.10, 0.65), doorFrameMat);
            stepPad.position.set(0, 0.05, 0.32);
            stepPad.receiveShadow = true;
            doorGroup.add(stepPad);

            // Black "COOPERS MILL / FLATS 1-10" wall sign to the left of the door
            const signCanvas = document.createElement('canvas');
            signCanvas.width = 256;
            signCanvas.height = 112;
            const sCtx = signCanvas.getContext('2d');
            if (sCtx) {
              sCtx.fillStyle = '#15181c';
              sCtx.fillRect(0, 0, 256, 112);
              sCtx.strokeStyle = '#60666e';
              sCtx.lineWidth = 5;
              sCtx.strokeRect(4, 4, 248, 104);
              sCtx.fillStyle = '#f4f1ea';
              sCtx.font = 'bold 24px Georgia, serif';
              sCtx.textAlign = 'center';
              sCtx.fillText('COOPERS MILL', 128, 48);
              sCtx.font = 'bold 20px Georgia, serif';
              sCtx.fillText('FLATS 1\u201310', 128, 82);
            }
            const signTex = new THREE.CanvasTexture(signCanvas);
            signTex.colorSpace = THREE.SRGBColorSpace;
            const signMesh = new THREE.Mesh(
              new THREE.BoxGeometry(0.48, 0.21, 0.03),
              [
                ironMat,
                ironMat,
                ironMat,
                ironMat,
                new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45 }),
                ironMat,
              ]
            );
            signMesh.position.set(-1.08, 1.50, 0.03);
            doorGroup.add(signMesh);

            // Tall bell push / intercom panel on the stone wall to the right of the door
            const bellBox = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.56, 0.05), ironMat);
            bellBox.position.set(0.92, 1.48, 0.03);
            doorGroup.add(bellBox);

            const bellFaceMat = new THREE.MeshStandardMaterial({
              color: 0xd9d1b8,
              emissive: new THREE.Color(0xffe0a0),
              emissiveIntensity: 0.22,
              roughness: 0.4,
            });
            const bellFace = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.36, 0.02), bellFaceMat);
            bellFace.position.set(0.92, 1.41, 0.055);
            doorGroup.add(bellFace);

            const bellSpeaker = new THREE.Mesh(
              new THREE.BoxGeometry(0.14, 0.11, 0.02),
              new THREE.MeshStandardMaterial({ color: 0x3a3e44, roughness: 0.6, metalness: 0.4 })
            );
            bellSpeaker.position.set(0.92, 1.67, 0.055);
            doorGroup.add(bellSpeaker);

            // Black cast-iron downpipe tucked into the right-hand corner
            const downpipe = new THREE.Mesh(
              new THREE.CylinderGeometry(0.055, 0.055, 6.2, 8),
              ironMat
            );
            downpipe.position.set(1.36, 3.1, 0.08);
            doorGroup.add(downpipe);
          }

          wgCoopers.add(doorGroup);
        }
      }

      // Coopers Mill front walkway, double-walled raised flowerbed & single-width entrance wall
      {
        const [cx, cz] = uvToXZ(31.3, -5.2);
        const walkY = sampleY(cx, cz) - mainBaseY;
        const coopersGardenGroup = new THREE.Group();

        // Narrow paved stone walkway from Coopers door turning 90 deg right around South Cross wing to roadway
        const enterPath = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.14, 7.65), playnesPavingMat);
        enterPath.position.set(2.575, walkY - 0.03, 8.925);
        enterPath.receiveShadow = true;
        coopersGardenGroup.add(enterPath);

        const cornerPath = new THREE.Mesh(new THREE.BoxGeometry(2.70, 0.14, 1.65), playnesPavingMat);
        cornerPath.position.set(4.85, walkY - 0.03, 11.925);
        cornerPath.receiveShadow = true;
        coopersGardenGroup.add(cornerPath);

        // Sloped paving ramp from lx = 6.20 down to roadway level at lx = 10.90
        const rampDrop = 0.56;
        const rampLenX = 4.70;
        const rampHyp = Math.hypot(rampLenX, rampDrop);
        const rampSlopeAngle = -Math.atan2(rampDrop, rampLenX);
        const cornerRamp = new THREE.Mesh(new THREE.BoxGeometry(rampHyp, 0.14, 1.65), playnesPavingMat);
        cornerRamp.position.set(6.20 + rampLenX * 0.5, walkY - 0.03 - rampDrop * 0.5, 11.925);
        cornerRamp.rotation.z = rampSlopeAngle;
        cornerRamp.receiveShadow = true;
        coopersGardenGroup.add(cornerRamp);

        const leftPath = new THREE.Mesh(new THREE.BoxGeometry(18.55, 0.14, 1.85), playnesPavingMat);
        leftPath.position.set(-7.625, walkY - 0.03, 6.025);
        leftPath.receiveShadow = true;
        coopersGardenGroup.add(leftPath);

        const addCopedWall = (x: number, z: number, lenX: number, lenZ: number) => {
          const wall = new THREE.Mesh(new THREE.BoxGeometry(lenX, 1.22, lenZ), stoneMat);
          wall.position.set(x, walkY + 0.01, z);
          wall.castShadow = true;
          wall.receiveShadow = true;
          coopersGardenGroup.add(wall);

          const coping = new THREE.Mesh(
            new THREE.BoxGeometry(lenX + 0.06, 0.08, lenZ + 0.06),
            stoneMat
          );
          coping.position.set(x, walkY + 0.65, z);
          coping.receiveShadow = true;
          coopersGardenGroup.add(coping);
        };

        // Double-walled raised Cotswold stone flowerbed (lx = -16.90..+1.48, z = 6.95..8.65)
        addCopedWall(-7.71, 7.09, 18.38, 0.28); // Inner wall facing walkway
        addCopedWall(-7.71, 8.51, 18.38, 0.28); // Outer wall facing parking/roadway
        addCopedWall(-16.76, 7.80, 0.28, 1.70); // North end wall against Middlemoor
        addCopedWall(1.48, 7.80, 0.28, 1.70);   // South end wall beside entrance path

        const soilMat = new THREE.MeshStandardMaterial({ color: 0x342a21, roughness: 0.96 });
        const soilBed = new THREE.Mesh(new THREE.BoxGeometry(17.9, 0.56, 1.16), soilMat);
        soilBed.position.set(-7.71, walkY + 0.28, 7.80);
        soilBed.receiveShadow = true;
        coopersGardenGroup.add(soilBed);

        // Shrubs and flowers inside the raised flowerbed
        const shrubGeom = new THREE.DodecahedronGeometry(1, 0);
        const shrubMats = [
          new THREE.MeshStandardMaterial({ color: 0x284028, roughness: 0.9 }), // Dark evergreen
          new THREE.MeshStandardMaterial({ color: 0x445a3a, roughness: 0.9 }), // Sage green
          new THREE.MeshStandardMaterial({ color: 0x7d4c2c, roughness: 0.88 }), // Warm russet foliage
        ];

        // Large rounded dark-evergreen bush at the north/Middlemoor end (matching Photo 3)
        for (const [ox, oy, oz, rx, ry, rz] of [
          [0, 0.88, 0, 0.92, 0.92, 0.90],
          [-0.42, 0.72, 0.18, 0.68, 0.65, 0.68],
          [0.45, 0.75, -0.15, 0.70, 0.68, 0.66],
          [0.05, 1.25, 0.05, 0.62, 0.58, 0.60],
        ]) {
          const lobe = new THREE.Mesh(shrubGeom, shrubMats[0]);
          lobe.position.set(-15.4 + ox, walkY + 0.52 + oy, 7.80 + oz);
          lobe.scale.set(rx, ry, rz);
          lobe.castShadow = true;
          lobe.receiveShadow = true;
          coopersGardenGroup.add(lobe);
        }

        const shrubSpecs: [number, number, number, number, number][] = [
          [-13.4, 7.72, 0.52, 0.58, 1],
          [-11.5, 7.90, 0.48, 0.52, 0],
          [-9.6, 7.74, 0.56, 0.62, 2],
          [-7.7, 7.88, 0.44, 0.48, 1],
          [-5.8, 7.75, 0.54, 0.60, 0],
          [-3.9, 7.92, 0.46, 0.50, 1],
          [-2.0, 7.76, 0.58, 0.68, 2],
          [-0.7, 7.86, 0.42, 0.46, 1],
          [0.65, 7.78, 0.48, 0.56, 2],
        ];
        for (const [sx, sz, rad, hScale, matIdx] of shrubSpecs) {
          for (const [ox, oz, sMul] of [
            [0, 0, 1.0],
            [-rad * 0.45, rad * 0.22, 0.72],
            [rad * 0.42, -rad * 0.18, 0.68],
          ]) {
            const tuft = new THREE.Mesh(shrubGeom, shrubMats[matIdx]);
            tuft.position.set(sx + ox, walkY + 0.52 + hScale * 0.45 * sMul, sz + oz);
            tuft.scale.set(rad * sMul, hScale * sMul, rad * sMul);
            tuft.rotation.y = (sx + ox) * 1.3;
            tuft.receiveShadow = true;
            coopersGardenGroup.add(tuft);
          }
        }

        const flowerGeom = new THREE.SphereGeometry(0.11, 6, 5);
        const flowerMats = [
          new THREE.MeshStandardMaterial({ color: 0xd96b88, roughness: 0.75 }), // Soft pink
          new THREE.MeshStandardMaterial({ color: 0xe6c24a, roughness: 0.75 }), // Warm yellow
          new THREE.MeshStandardMaterial({ color: 0x9c7ec4, roughness: 0.75 }), // Lavender
          new THREE.MeshStandardMaterial({ color: 0xc43c44, roughness: 0.75 }), // Crimson
        ];
        const flowerSpots: [number, number, number, number][] = [
          [-13.1, 0.82, 7.92, 0],
          [-12.8, 0.76, 7.64, 1],
          [-11.3, 0.78, 7.56, 2],
          [-10.9, 0.80, 7.98, 0],
          [-9.3, 0.84, 7.96, 1],
          [-8.1, 0.74, 7.58, 3],
          [-7.4, 0.78, 8.05, 0],
          [-5.5, 0.82, 7.95, 2],
          [-4.2, 0.76, 7.62, 1],
          [-3.5, 0.78, 8.02, 3],
          [-2.3, 0.84, 7.98, 1],
          [-1.6, 0.80, 7.58, 0],
          [-0.9, 0.72, 7.92, 2],
        ];
        for (const [fx, fyOff, fz, fMatIdx] of flowerSpots) {
          const bloom = new THREE.Mesh(flowerGeom, flowerMats[fMatIdx]);
          bloom.position.set(fx, walkY + fyOff, fz);
          coopersGardenGroup.add(bloom);
        }

        // L-shaped low stone wall along the entrance path, turning 90 deg right and sloping down to ground
        addCopedWall(1.48, 9.935, 0.34, 5.97);
        addCopedWall(3.755, 12.75, 4.89, 0.34);

        const wallSlopeDrop = 0.62;
        const wallSlopeLen = 4.70;
        const wallSlopeShape = new THREE.Shape();
        wallSlopeShape.moveTo(0, -0.60);
        wallSlopeShape.lineTo(0, 0.62);
        wallSlopeShape.lineTo(wallSlopeLen, 0.62 - wallSlopeDrop);
        wallSlopeShape.lineTo(wallSlopeLen, -0.60);
        wallSlopeShape.closePath();
        const slopedWallGeo = new THREE.ExtrudeGeometry(wallSlopeShape, {
          depth: 0.34,
          bevelEnabled: false,
        });
        slopedWallGeo.translate(0, 0, -0.17);
        const slopedWall = new THREE.Mesh(slopedWallGeo, stoneMat);
        slopedWall.position.set(6.20, walkY, 12.75);
        slopedWall.castShadow = true;
        slopedWall.receiveShadow = true;
        coopersGardenGroup.add(slopedWall);

        const slopedCopingHyp = Math.hypot(wallSlopeLen, wallSlopeDrop) + 0.06;
        const slopedCoping = new THREE.Mesh(
          new THREE.BoxGeometry(slopedCopingHyp, 0.08, 0.40),
          stoneMat
        );
        slopedCoping.position.set(6.20 + wallSlopeLen * 0.5, walkY + 0.65 - wallSlopeDrop * 0.5, 12.75);
        slopedCoping.rotation.z = -Math.atan2(wallSlopeDrop, wallSlopeLen);
        slopedCoping.receiveShadow = true;
        coopersGardenGroup.add(slopedCoping);

        // Short dark-grey bollard lights along the entrance wall (near door, outer corner, and front wall)
        const bPostGeom = new THREE.CylinderGeometry(0.09, 0.10, 0.34, 8);
        const bGlowGeom = new THREE.CylinderGeometry(0.085, 0.085, 0.14, 8);
        const bCapGeom = new THREE.SphereGeometry(0.095, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
        const bGroundGeom = new THREE.PlaneGeometry(3.4, 3.4);
        for (const [bx, bz] of [
          [1.48, 7.35],
          [1.48, 12.75],
          [4.35, 12.75],
        ] as [number, number][]) {
          const bollard = new THREE.Group();
          bollard.position.set(bx, walkY + 0.69, bz);

          const post = new THREE.Mesh(bPostGeom, ironMat);
          post.position.y = 0.17;
          bollard.add(post);

          const glow = new THREE.Mesh(bGlowGeom, doorLanternGlassMat);
          glow.position.y = 0.41;
          bollard.add(glow);

          const halo = new THREE.Sprite(doorLanternHaloMat);
          halo.position.set(0, 0.41, 0);
          halo.scale.set(1.05, 1.05, 1);
          bollard.add(halo);

          const groundGlow = new THREE.Mesh(bGroundGeom, doorLanternGroundGlowMat);
          groundGlow.rotation.x = -Math.PI / 2;
          groundGlow.position.set(0.35, -0.61, 0);
          groundGlow.renderOrder = 3;
          bollard.add(groundGlow);

          const cap = new THREE.Mesh(bCapGeom, ironMat);
          cap.position.y = 0.47;
          bollard.add(cap);

          coopersGardenGroup.add(bollard);
        }

        wgCoopers.add(coopersGardenGroup);
      }

      // 2: Lower 3-Storey Projecting Courtyard Wing beside the big front stone chimney
      const [c2x, c2z] = uvToXZ(-3.92, -9.51);
      const wCourtyard = makeWing(-3.92, -9.51, 9.4, 6.1, angCross, sampleY(c2x, c2z), 8.1, 10.3, 3);
      dunkirkMainWings.push(wCourtyard);
      const wgCourtyard = addWing(bldg, wCourtyard, false, { skipDormers: true, skipChimneys: true });
      {
        // South elevation (+Z, facing Middlemoor pool & bench): clean stone wall + 6 exact windows + downpipe
        const southZ = 6.1 * 0.5;
        const southWallCover = new THREE.Mesh(new THREE.BoxGeometry(9.38, 8.08, 0.06), stoneMat);
        southWallCover.position.set(0, 4.04, southZ + 0.01);
        southWallCover.receiveShadow = true;
        wgCourtyard.add(southWallCover);

        const addCourtyardWindow = (
          wx: number,
          wy: number,
          ww: number,
          wh: number,
          glassMat: THREE.MeshStandardMaterial
        ) => {
          const wg = new THREE.Group();
          wg.position.set(wx, wy, southZ + 0.04);

          const lintel = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.24, 0.14, 0.12), stoneMat);
          lintel.position.set(0, wh * 0.5 + 0.07, 0.02);
          wg.add(lintel);

          const frame = new THREE.Mesh(new THREE.BoxGeometry(ww, wh, 0.08), dormerFrameMat);
          wg.add(frame);

          const glass = new THREE.Mesh(new THREE.BoxGeometry(ww - 0.14, wh - 0.14, 0.10), glassMat);
          glass.position.z = 0.01;
          wg.add(glass);

          const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.05, wh - 0.10, 0.12), dormerFrameMat);
          mullion.position.z = 0.01;
          wg.add(mullion);

          wgCourtyard.add(wg);
        };

        // Top & middle storeys (2 columns, keeping right column clear of chimney pedestal at x >= 2.71) + ground floor
        addCourtyardWindow(-2.15, 6.35, 1.18, 1.55, tallWinTiers[1].mat);
        addCourtyardWindow(1.95, 6.35, 1.05, 1.55, tallWinTiers[2].mat);
        addCourtyardWindow(-2.15, 4.35, 1.12, 0.85, tallWinTiers[3].mat);
        addCourtyardWindow(1.95, 4.35, 1.02, 0.85, tallWinTiers[0].mat);
        addCourtyardWindow(-3.35, 1.40, 1.18, 1.65, tallWinTiers[2].mat);
        addCourtyardWindow(0.35, 1.30, 1.18, 1.45, tallWinTiers[1].mat);

        const cDownpipe = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.055, 8.1, 8),
          ironMat
        );
        cDownpipe.position.set(1.18, 4.05, southZ + 0.08);
        wgCourtyard.add(cDownpipe);
      }

      // 3: NW Cotswold Stone Cross-Gable Wing (Playnes Mill 4 storeys)
      const wNwStone = makeWing(-41.35, -1.35, 15.6, 10.35, angCross, mainBaseY, 13.9, 17.5, 4);
      dunkirkMainWings.push(wNwStone);
      const wgNwStone = addWing(bldg, wNwStone, true, {
        skipDormers: true,
        skipChimneys: true,
        facadeBaseY: -0.45,
      });
      addMansardDormerStrip(wgNwStone, -4.8, 0.2, 13.9, 3.6, 10.35, -1, 2);

      // 4: Walkers Mill Red-Brick NE Wing (4 storeys with red brick facade, cream windows & slate dormer strips)
      const [c4x, c4z] = uvToXZ(-42.8, 16.81);
      const wWalkers = makeWing(-42.8, 16.81, 21.3, 12.4, angCross, sampleY(c4x, c4z), 11.6, 15.3, 4);
      dunkirkMainWings.push(wWalkers);
      const wgWalkers = addWing(bldg, wWalkers, true, {
        styleOverride: 'mill_brick',
        shortStyleOverride: 'mill_brick',
        isBrickGable: true,
        skipDormers: true,
        skipChimneys: true,
      });
      addMansardDormerStrip(wgWalkers, -8.8, 8.8, 11.6, 3.7, 12.4, -1, 6);
      addMansardDormerStrip(wgWalkers, -8.8, 8.8, 11.6, 3.7, 12.4, 1, 6);

      // Tiny Hipped-Roof White-Doored Porch at the base of the red-brick chimney (Photo 1)
      {
        const [px, pz] = uvToXZ(-51.4, 11.6);
        const porchBaseY = sampleY(px, pz);
        const porch = new THREE.Group();
        porch.position.set(px, porchBaseY, pz);
        porch.rotation.y = -angCross;

        const pBody = new THREE.Mesh(new THREE.BoxGeometry(2.2, 6.65, 2.0), redBrickMat);
        pBody.position.y = 2.45 - 3.325;
        pBody.castShadow = true;
        pBody.receiveShadow = true;
        porch.add(pBody);

        // Crisp white timber doorway facing courtyard approach (-X)
        const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.95, 1.05), dormerFrameMat);
        doorFrame.position.set(-1.08, 1.02, 0);
        porch.add(doorFrame);
        const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.75, 0.62), skylightMat);
        doorGlass.position.set(-1.09, 1.45, 0);
        porch.add(doorGlass);

        // Matching wall coach lantern beside the Walkers chimney porch doorway
        const walkersLanternGroup = new THREE.Group();
        walkersLanternGroup.position.set(-1.10, 0, 0);
        walkersLanternGroup.rotation.y = -Math.PI / 2;

        const wBracket = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.2), ironMat);
        wBracket.position.set(0, 2.18, 0.08);
        walkersLanternGroup.add(wBracket);

        const wLanternBody = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.12, 0.34, 6),
          doorLanternGlassMat
        );
        wLanternBody.position.set(0, 2.16, 0.16);
        walkersLanternGroup.add(wLanternBody);

        const wLanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.16, 6), ironMat);
        wLanternCap.position.set(0, 2.39, 0.16);
        walkersLanternGroup.add(wLanternCap);

        addDoorLanternGlow(walkersLanternGroup, 0, 2.16, 0.16, 0.14);
        porch.add(walkersLanternGroup);

        const pRoofGeom = createHippedRoofGeometry(2.2, 2.0, 1.1, 0.25, 0.22);
        const pRoof = new THREE.Mesh(pRoofGeom, roofMat);
        pRoof.position.y = 2.45;
        pRoof.castShadow = true;
        porch.add(pRoof);
        group.add(porch);
      }

      // Red-brick Engine House beside the tall red-brick chimney & porch (asymmetric single-gable frontage)
      {
        const [ex, ez] = uvToXZ(-55.2, 16.5);
        const engBaseY = sampleY(...uvToXZ(-55.2, 12.0));
        const eng = new THREE.Group();
        eng.position.set(ex, engBaseY, ez);
        // -angLong aligns local +X -> +u (toward chimney), -X -> -u (toward tunnel), +Z -> -v (facing courtyard)
        eng.rotation.y = -angLong;

        const eD = 9.0; // depth along v (-Z into hillside, +Z facing courtyard)
        const ePlinth = 3.5;
        // Asymmetric profile in local (x, y): low left eave (-4.3, 2.0) -> peak (0.4, 6.9) -> shoulder (2.3, 4.9) -> link to chimney (3.8, 4.9)
        const engShape = new THREE.Shape();
        engShape.moveTo(-4.3, -ePlinth);
        engShape.lineTo(3.8, -ePlinth);
        engShape.lineTo(3.8, 4.9);
        engShape.lineTo(2.3, 4.9);
        engShape.lineTo(0.4, 6.9);
        engShape.lineTo(-4.3, 2.0);
        engShape.closePath();

        const engGeo = new THREE.ExtrudeGeometry(engShape, { depth: eD, bevelEnabled: false });
        engGeo.translate(0, 0, -eD * 0.5);
        const engBody = new THREE.Mesh(engGeo, redBrickMat);
        engBody.castShadow = true;
        engBody.receiveShadow = true;
        eng.add(engBody);

        // Matching slate roof slopes over the asymmetric gable & flat link
        const addSlopeRoof = (x1: number, y1: number, x2: number, y2: number, overhangX = 0.22) => {
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len = Math.hypot(dx, dy) + overhangX;
          const ang = Math.atan2(dy, dx);
          const slab = new THREE.Mesh(new THREE.BoxGeometry(len, 0.16, eD + 0.44), roofMat);
          slab.position.set((x1 + x2) * 0.5, (y1 + y2) * 0.5 + 0.08, 0);
          slab.rotation.z = ang;
          slab.castShadow = true;
          slab.receiveShadow = true;
          eng.add(slab);
        };
        addSlopeRoof(-4.5, 1.82, 0.4, 6.9, 0.25);
        addSlopeRoof(0.4, 6.9, 2.45, 4.75, 0.18);
        addSlopeRoof(2.3, 4.9, 3.8, 4.9, 0.0);

        const engRidge = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.20, eD + 0.44), ridgeMat);
        engRidge.position.set(0.4, 6.96, 0);
        eng.add(engRidge);

        // Tall multi-pane industrial window centered under the gable peak (using lit tallWinGlassMat)
        const frontZ = eD * 0.5;
        const tallWinFrame = new THREE.Mesh(new THREE.BoxGeometry(1.42, 2.40, 0.08), dormerFrameMat);
        tallWinFrame.position.set(0.55, 3.85, frontZ + 0.02);
        eng.add(tallWinFrame);
        const tallWinGlass = new THREE.Mesh(new THREE.BoxGeometry(1.26, 2.24, 0.12), tallWinGlassMat);
        tallWinGlass.position.set(0.55, 3.85, frontZ + 0.03);
        eng.add(tallWinGlass);
        for (const bx of [-0.32, 0.32]) {
          const barV = new THREE.Mesh(new THREE.BoxGeometry(0.035, 2.24, 0.14), dormerFrameMat);
          barV.position.set(0.55 + bx, 3.85, frontZ + 0.03);
          eng.add(barV);
        }
        for (const by of [3.25, 3.85, 4.45]) {
          const barH = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.035, 0.14), dormerFrameMat);
          barH.position.set(0.55, by, frontZ + 0.03);
          eng.add(barH);
        }

        // Smaller lower-right window beside the chimney porch & low-left window
        const rightWin = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.02, 0.08), dormerFrameMat);
        rightWin.position.set(1.85, 1.40, frontZ + 0.02);
        eng.add(rightWin);
        const rightGlass = new THREE.Mesh(new THREE.BoxGeometry(0.80, 0.90, 0.12), tallWinGlassMat);
        rightGlass.position.set(1.85, 1.40, frontZ + 0.03);
        eng.add(rightGlass);

        const leftWin = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.68, 0.08), dormerFrameMat);
        leftWin.position.set(-2.45, 1.45, frontZ + 0.02);
        eng.add(leftWin);
        const leftGlass = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.56, 0.12), tallWinGlassMat);
        leftGlass.position.set(-2.45, 1.45, frontZ + 0.03);
        eng.add(leftGlass);

        group.add(eng);

        // Small red-brick courtyard pier in front of the porch/Engine House junction
        const [pierX, pierZ] = uvToXZ(-53.2, 9.8);
        const pierY = sampleY(pierX, pierZ);
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.2, 0.85), redBrickMat);
        pier.position.set(pierX, pierY + 0.35, pierZ);
        pier.rotation.y = -angLong;
        pier.castShadow = true;
        pier.receiveShadow = true;
        group.add(pier);
        const pierCap = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.95), stoneMat);
        pierCap.position.set(pierX, pierY + 1.50, pierZ);
        pierCap.rotation.y = -angLong;
        group.add(pierCap);

        // Little stone tunnel entrance up the gravel path beside the left edge of the Engine House
        const [tx, tz] = uvToXZ(-61.8, 16.2);
        const tunnel = new THREE.Group();
        tunnel.position.set(tx, engBaseY + 0.55, tz);
        tunnel.rotation.y = -angLong;

        const portalWall = new THREE.Mesh(new THREE.BoxGeometry(3.4, 5.0, 2.0), stoneMat);
        portalWall.position.y = 0.7;
        portalWall.castShadow = true;
        portalWall.receiveShadow = true;
        tunnel.add(portalWall);

        const portalCoping = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.18, 2.2), stoneMat);
        portalCoping.position.y = 3.25;
        tunnel.add(portalCoping);

        const tunHoleMat = new THREE.MeshStandardMaterial({
          color: 0x090b0e,
          roughness: 0.96,
          side: THREE.DoubleSide,
        });
        const tunArch = new THREE.Mesh(new THREE.CircleGeometry(0.95, 16, 0, Math.PI), tunHoleMat);
        tunArch.position.set(0, 1.25, 1.02);
        tunnel.add(tunArch);

        const tunRect = new THREE.Mesh(new THREE.PlaneGeometry(1.90, 1.45), tunHoleMat);
        tunRect.position.set(0, 0.52, 1.02);
        tunnel.add(tunRect);

        const tunRing = new THREE.Mesh(
          new THREE.TorusGeometry(0.96, 0.16, 8, 16, Math.PI),
          stoneMat
        );
        tunRing.position.set(0, 1.25, 1.02);
        tunnel.add(tunRing);

        const trackMat = new THREE.MeshStandardMaterial({ color: 0x8a7d68, roughness: 0.96 });
        const track = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.36, 7.6), trackMat);
        track.position.set(0, -0.38, 4.6);
        track.rotation.x = 0.10;
        track.receiveShadow = true;
        tunnel.add(track);

        group.add(tunnel);
      }

      // 5: Coopers Mill South Cross-Transept (forms a true + cross with wCoopers, projecting 6m W & E)
      const wSouthCross = makeWing(37.1, 0.2, 22.2, 7.4, angCross, mainBaseY, 13.9, 17.6, 5);
      dunkirkMainWings.push(wSouthCross);
      const wgSouthCross = addWing(bldg, wSouthCross, true, {
        shortStyleOverride: 'mill',
        skipDormers: true,
        skipChimneys: true,
        facadeBaseY: -0.45,
      });
      addGabledDormer(wgSouthCross, -8.0, 13.9, 3.7, 7.4, 1);

      const oculusRing = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.1, 8, 20), stoneMat);
      oculusRing.rotation.y = Math.PI / 2;
      oculusRing.position.set(-11.14, 15.56, 0);
      wgSouthCross.add(oculusRing);

      const oculusGlass = new THREE.Mesh(new THREE.CircleGeometry(0.38, 16), skylightMat);
      oculusGlass.rotation.y = -Math.PI / 2;
      oculusGlass.position.set(-11.16, 15.56, 0);
      wgSouthCross.add(oculusGlass);

      // Small 1-Storey Cotswold Stone Extension with Hipped Slate Roof at Far South End (Photo 3)
      {
        const [ex, ez] = uvToXZ(48.6, 1.8);
        const extBaseY = sampleY(ex, ez);
        const ext = new THREE.Group();
        ext.position.set(ex, extBaseY, ez);
        ext.rotation.y = -angCross;

        const extH = 3.3 + 4.2;
        const extBody = new THREE.Mesh(new THREE.BoxGeometry(6.6, extH, 5.4), stoneMat);
        extBody.position.y = 3.3 - extH * 0.5;
        extBody.castShadow = true;
        extBody.receiveShadow = true;
        ext.add(extBody);

        const extCornice = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.18, 5.6), stoneMat);
        extCornice.position.y = 3.21;
        ext.add(extCornice);

        // Narrow slit window on SSE front wall (+Z) and timber door on ENE flank (+X)
        const slit = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.88, 0.12), skylightMat);
        slit.position.set(0.2, 1.65, 2.71);
        ext.add(slit);

        const sideDoor = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.0, 1.0), ironMat);
        sideDoor.position.set(3.31, 1.05, 0.3);
        ext.add(sideDoor);

        const hipGeom = createHippedRoofGeometry(6.6, 5.4, 2.3, 1.35, 0.28);
        const hipRoof = new THREE.Mesh(hipGeom, roofMat);
        hipRoof.position.y = 3.3;
        hipRoof.castShadow = true;
        hipRoof.receiveShadow = true;
        ext.add(hipRoof);

        const hipRidge = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.22, 0.32), ridgeMat);
        hipRidge.position.y = 3.3 + 2.3 + 0.03;
        hipRidge.castShadow = true;
        ext.add(hipRidge);
        group.add(ext);
      }
      continue;
    }

    if ((bldg.id === 1105163838 || bldg.name === 'The Gables') && bldg.wings.length >= 2) {
      const wRear = bldg.wings[0];
      const wFront = bldg.wings[1];

      // Lower East side wing extending 2.51m east of the main twin-gabled block on the North range
      const eastExtLen = 2.51;
      const eastExtOffset = wRear.length * 0.5 - eastExtLen * 0.5;
      addWing(
        bldg,
        {
          ...wRear,
          cx: wRear.cx + eastExtOffset * Math.cos(wRear.angle),
          cz: wRear.cz + eastExtOffset * Math.sin(wRear.angle),
          length: eastExtLen,
          eaveH: 3.6,
          ridgeH: 5.4,
          storeys: 1,
        },
        true,
        {
          skipChimneys: true,
          facadeBaseY: 0,
        }
      );

      const gablesGroup = new THREE.Group();
      gablesGroup.position.set(wFront.cx, wFront.baseY, wFront.cz);
      gablesGroup.rotation.y = -wFront.angle;

      const L = wFront.length;
      const W = wFront.width;
      const eaveH = 6.4;
      const roofH = 3.2;
      const foundationDepth = 4.2;
      const frontZ = W * 0.5;
      const zNorth = -10.54;
      const totalDepth = frontZ - zNorth;
      const zCenter = (frontZ + zNorth) * 0.5;

      // Above-grade walls spanning full North-South depth (clean stone front/rear faces; 2-storey side walls)
      const sideMat = getFacadeMat(2, 2, 'house');
      const wallBox = new THREE.Mesh(
        new THREE.BoxGeometry(L, eaveH, totalDepth),
        [sideMat, sideMat, stoneMat, stoneMat, stoneMat, stoneMat]
      );
      wallBox.position.set(0, eaveH * 0.5, zCenter);
      wallBox.castShadow = true;
      wallBox.receiveShadow = true;
      gablesGroup.add(wallBox);

      // Below-grade stone plinth
      const plinthBox = new THREE.Mesh(
        new THREE.BoxGeometry(L, foundationDepth, totalDepth),
        stoneMat
      );
      plinthBox.position.set(0, -foundationDepth * 0.5, zCenter);
      plinthBox.castShadow = true;
      plinthBox.receiveShadow = true;
      gablesGroup.add(plinthBox);

      // Twin M-gable roof running continuously North-South across both front & rear ranges
      const gableW = L * 0.5;
      const hgw = gableW * 0.5;
      const rakeLen = Math.hypot(hgw, roofH);
      const rakeAngle = Math.atan2(roofH, hgw);

      for (const gx of [-L * 0.25, L * 0.25]) {
        const { roofGeom: crossRoofGeom, gableGeom: crossGableGeom } = createGableRoofGeometry(
          totalDepth,
          gableW,
          roofH,
          0.20
        );
        const crossRoof = new THREE.Mesh(crossRoofGeom, roofMat);
        crossRoof.rotation.y = Math.PI / 2;
        crossRoof.position.set(gx, eaveH, zCenter);
        crossRoof.castShadow = true;
        crossRoof.receiveShadow = true;
        gablesGroup.add(crossRoof);

        const crossGable = new THREE.Mesh(crossGableGeom, stoneMat);
        crossGable.rotation.y = Math.PI / 2;
        crossGable.position.set(gx, eaveH, zCenter);
        crossGable.castShadow = true;
        crossGable.receiveShadow = true;
        gablesGroup.add(crossGable);

        const crossRidge = new THREE.Mesh(
          new THREE.BoxGeometry(0.30, 0.22, totalDepth + 0.44),
          ridgeMat
        );
        crossRidge.position.set(gx, eaveH + roofH + 0.04, zCenter);
        crossRidge.castShadow = true;
        gablesGroup.add(crossRidge);

        for (const zFace of [frontZ + 0.06, zNorth - 0.06]) {
          for (const s of [-1, 1] as const) {
            const verge = new THREE.Mesh(
              new THREE.BoxGeometry(rakeLen + 0.14, 0.14, 0.14),
              stoneMat
            );
            verge.position.set(gx + s * hgw * 0.5, eaveH + roofH * 0.5, zFace);
            verge.rotation.z = -s * rakeAngle;
            gablesGroup.add(verge);
          }
        }
      }

      // 3D multi-pane windows with stone sills & drip-mould lintels (South & North elevations)
      const addGablesWindow = (
        x: number,
        y: number,
        w: number,
        h: number,
        cols: number,
        rows: number,
        glassMat: THREE.MeshStandardMaterial = tallWinGlassMat,
        zPos = frontZ,
        rotY = 0
      ) => {
        const wg = new THREE.Group();
        wg.position.set(x, y, zPos);
        wg.rotation.y = rotY;

        const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.13, 0.18), stoneMat);
        sill.position.set(0, -h * 0.5 - 0.065, 0.04);
        wg.add(sill);

        const lintel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.26, 0.14, 0.16), stoneMat);
        lintel.position.set(0, h * 0.5 + 0.07, 0.03);
        wg.add(lintel);

        const outerFrame = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.12), dormerFrameMat);
        outerFrame.position.z = 0.02;
        wg.add(outerFrame);

        const glass = new THREE.Mesh(new THREE.BoxGeometry(w - 0.14, h - 0.14, 0.06), glassMat);
        glass.position.z = 0.055;
        wg.add(glass);

        for (let c = 1; c < cols; c++) {
          const mx = -w * 0.5 + (c / cols) * w;
          const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.05, h - 0.08, 0.09), dormerFrameMat);
          mullion.position.set(mx, 0, 0.06);
          wg.add(mullion);
        }
        for (let r = 1; r < rows; r++) {
          const my = -h * 0.5 + (r / rows) * h;
          const transom = new THREE.Mesh(new THREE.BoxGeometry(w - 0.08, 0.05, 0.09), dormerFrameMat);
          transom.position.set(0, my, 0.06);
          wg.add(transom);
        }

        gablesGroup.add(wg);
      };

      // South elevation: 2 ground, 2 upper, 2 gable attic windows
      addGablesWindow(-3.35, 1.65, 1.85, 1.65, 3, 3, tallWinTiers[2].mat);
      addGablesWindow(3.35, 1.65, 1.85, 1.65, 3, 3, tallWinTiers[1].mat);
      addGablesWindow(-3.35, 4.65, 1.85, 1.55, 3, 3, tallWinTiers[3].mat);
      addGablesWindow(3.35, 4.65, 1.85, 1.55, 3, 3, tallWinTiers[0].mat);
      addGablesWindow(-L * 0.25, eaveH + 1.15, 1.15, 1.05, 2, 2, tallWinTiers[3].mat);
      addGablesWindow(L * 0.25, eaveH + 1.15, 1.15, 1.05, 2, 2, tallWinTiers[2].mat);

      // North elevation: 2 ground, 2 upper, 2 gable attic 2-light mullioned windows + central door
      addGablesWindow(-L * 0.25, 1.65, 1.75, 1.45, 2, 2, tallWinTiers[1].mat, zNorth, Math.PI);
      addGablesWindow(L * 0.25, 1.65, 1.75, 1.45, 2, 2, tallWinTiers[3].mat, zNorth, Math.PI);
      addGablesWindow(-L * 0.25, 4.65, 1.75, 1.45, 2, 2, tallWinTiers[0].mat, zNorth, Math.PI);
      addGablesWindow(L * 0.25, 4.65, 1.75, 1.45, 2, 2, tallWinTiers[2].mat, zNorth, Math.PI);
      addGablesWindow(-L * 0.25, eaveH + 1.15, 1.25, 1.05, 2, 2, tallWinTiers[1].mat, zNorth, Math.PI);
      addGablesWindow(L * 0.25, eaveH + 1.15, 1.25, 1.05, 2, 2, tallWinTiers[0].mat, zNorth, Math.PI);

      const northDoorLintel = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.14, 0.16), stoneMat);
      northDoorLintel.position.set(0, 2.28, zNorth - 0.03);
      gablesGroup.add(northDoorLintel);
      const northDoorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.20, 2.20, 0.10), stoneMat);
      northDoorFrame.position.set(0, 1.10, zNorth - 0.03);
      gablesGroup.add(northDoorFrame);
      const northDoorMat = new THREE.MeshStandardMaterial({ color: 0x8ea08d, roughness: 0.72 });
      const northDoorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.98, 2.08, 0.08), northDoorMat);
      northDoorPanel.position.set(0, 1.06, zNorth - 0.05);
      gablesGroup.add(northDoorPanel);

      // Front entrance door behind the porch
      const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.22, 2.32, 0.10), dormerFrameMat);
      doorFrame.position.set(0, 1.18, frontZ + 0.04);
      gablesGroup.add(doorFrame);

      const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(1.04, 2.18, 0.08), ironMat);
      doorPanel.position.set(0, 1.15, frontZ + 0.06);
      gablesGroup.add(doorPanel);

      const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.92, 0.10), tallWinGlassMat);
      doorGlass.position.set(0, 1.62, frontZ + 0.07);
      gablesGroup.add(doorGlass);

      // Stone threshold step under porch
      const porchStep = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.2, 1.88), stoneMat);
      porchStep.position.set(0, 0.1, frontZ + 0.92);
      porchStep.castShadow = true;
      porchStep.receiveShadow = true;
      gablesGroup.add(porchStep);

      // White cast-iron porch posts
      const postPositions: [number, number][] = [
        [-1.35, frontZ + 0.12],
        [1.35, frontZ + 0.12],
        [-1.35, frontZ + 1.72],
        [1.35, frontZ + 1.72],
        [-0.62, frontZ + 1.72],
        [0.62, frontZ + 1.72],
      ];
      for (const [px, pz] of postPositions) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.65, 0.08), porchWhiteMat);
        post.position.set(px, 0.2 + 1.325, pz);
        gablesGroup.add(post);
      }

      // Openwork cast-iron lattice side panels (x = ±1.35, z = frontZ + 0.12 .. frontZ + 1.72)
      for (const sx of [-1.35, 1.35]) {
        for (const ry of [0.24, 1.42, 2.48]) {
          const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 1.60), porchWhiteMat);
          sideRail.position.set(sx, ry, frontZ + 0.92);
          gablesGroup.add(sideRail);
        }
        for (let i = 1; i <= 4; i++) {
          const lz = frontZ + 0.12 + (i / 5) * 1.60;
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 2.28, 0.04), porchWhiteMat);
          bar.position.set(sx, 1.38, lz);
          gablesGroup.add(bar);
        }
        const sideFrieze = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 1.66), porchWhiteMat);
        sideFrieze.position.set(sx, 2.61, frontZ + 0.92);
        gablesGroup.add(sideFrieze);
      }

      // Openwork flanking front trellis bays & top frieze (leaving -0.62..+0.62 entry open)
      for (const s of [-1, 1] as const) {
        const bayCenterX = s * 0.985;
        for (const ry of [0.24, 1.42, 2.48]) {
          const frontRail = new THREE.Mesh(new THREE.BoxGeometry(0.73, 0.05, 0.04), porchWhiteMat);
          frontRail.position.set(bayCenterX, ry, frontZ + 1.72);
          gablesGroup.add(frontRail);
        }
        for (let i = 1; i <= 2; i++) {
          const lx = s * (0.62 + (i / 3) * 0.73);
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 2.28, 0.04), porchWhiteMat);
          bar.position.set(lx, 1.38, frontZ + 1.72);
          gablesGroup.add(bar);
        }
      }
      const frontFrieze = new THREE.Mesh(new THREE.BoxGeometry(2.78, 0.18, 0.06), porchWhiteMat);
      frontFrieze.position.set(0, 2.61, frontZ + 1.72);
      gablesGroup.add(frontFrieze);

      // Hipped dark slate canopy roof over porch
      const porchRoofGeom = createHippedRoofGeometry(2.96, 1.88, 0.92, 0.65, 0.12);
      const porchRoof = new THREE.Mesh(porchRoofGeom, roofMat);
      porchRoof.position.set(0, 2.70, frontZ + 0.92);
      porchRoof.castShadow = true;
      porchRoof.receiveShadow = true;
      gablesGroup.add(porchRoof);

      // Chimney stacks (tall right-end stone stack with 3 pots, left-rear stack with 2 pots)
      const rightStack = new THREE.Mesh(new THREE.BoxGeometry(1.15, 5.2, 1.45), stoneMat);
      rightStack.position.set(L * 0.5 - 0.18, 8.8, -0.35);
      rightStack.castShadow = true;
      rightStack.receiveShadow = true;
      gablesGroup.add(rightStack);

      const rightCap = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.24, 1.65), stoneMat);
      rightCap.position.set(L * 0.5 - 0.18, 11.45, -0.35);
      rightCap.castShadow = true;
      gablesGroup.add(rightCap);

      for (const pz of [-0.75, -0.35, 0.05]) {
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.58, 8), terracottaMat);
        pot.position.set(L * 0.5 - 0.18, 11.82, pz);
        gablesGroup.add(pot);
      }

      const leftStack = new THREE.Mesh(new THREE.BoxGeometry(0.95, 4.4, 1.15), stoneMat);
      leftStack.position.set(-L * 0.5 + 1.1, 8.4, -2.1);
      leftStack.castShadow = true;
      leftStack.receiveShadow = true;
      gablesGroup.add(leftStack);

      const leftCap = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.22, 1.32), stoneMat);
      leftCap.position.set(-L * 0.5 + 1.1, 10.65, -2.1);
      leftCap.castShadow = true;
      gablesGroup.add(leftCap);

      for (const pz of [-2.35, -1.85]) {
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.58, 8), terracottaMat);
        pot.position.set(-L * 0.5 + 1.1, 11.0, pz);
        gablesGroup.add(pot);
      }

      group.add(gablesGroup);
      continue;
    }

    // Walkers Mill Courtyard Cottage (The Old Cottages, cream render + sage gabled porch on brick dwarf walls)
    if (bldg.id === 1123738155 && bldg.wings.length >= 1) {
      const cw = bldg.wings[0];
      const cotGroup = new THREE.Group();
      cotGroup.position.set(cw.cx, cw.baseY, cw.cz);
      cotGroup.rotation.y = -cw.angle;

      const cL = 11.8;
      const cW = cw.width;
      const cEave = 5.2;
      const cRoofH = 2.8;
      const cPlinth = 3.2;
      const cFrontZ = cW * 0.5;
      // Shift cottage north (-u along valley) so the gravel path & tunnel portal are fully visible from the main roadway
      cotGroup.position.x -= Math.cos(angLong) * 4.5;
      cotGroup.position.z -= Math.sin(angLong) * 4.5;

      const creamRenderMat = new THREE.MeshStandardMaterial({
        color: 0xe6ddd0,
        roughness: 0.88,
        metalness: 0.02,
      });
      const sageFrameMat = new THREE.MeshStandardMaterial({
        color: 0x9aa491,
        roughness: 0.62,
        metalness: 0.06,
      });

      const cotBody = new THREE.Mesh(
        new THREE.BoxGeometry(cL, cEave + cPlinth, cW),
        creamRenderMat
      );
      cotBody.position.y = (cEave - cPlinth) * 0.5;
      cotBody.castShadow = true;
      cotBody.receiveShadow = true;
      cotGroup.add(cotBody);

      const cotRoofData = createGableRoofGeometry(cL, cW, cRoofH, 0.28);
      const cotRoof = new THREE.Mesh(cotRoofData.roofGeom, roofMat);
      cotRoof.position.y = cEave;
      cotRoof.castShadow = true;
      cotRoof.receiveShadow = true;
      cotGroup.add(cotRoof);

      for (const side of [-1, 1]) {
        const gable = new THREE.Mesh(cotRoofData.gableGeom, creamRenderMat);
        gable.position.set(side * (cL * 0.5), cEave, 0);
        if (side < 0) gable.rotation.y = Math.PI;
        gable.castShadow = true;
        gable.receiveShadow = true;
        cotGroup.add(gable);
      }

      const cotRidge = new THREE.Mesh(new THREE.BoxGeometry(cL + 0.56, 0.22, 0.30), ridgeMat);
      cotRidge.position.y = cEave + cRoofH + 0.04;
      cotGroup.add(cotRidge);

      // Velux skylight on front roof slope
      const slopeAng = Math.atan2(cRoofH, cW * 0.5);
      const velux = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 1.35), skylightMat);
      velux.position.set(-2.2, cEave + cRoofH * 0.45, cW * 0.27);
      velux.rotation.x = slopeAng;
      cotGroup.add(velux);

      // Sage-green casement windows on front (+Z) facade
      const addSageWindow = (wx: number, wy: number, ww = 1.25, wh = 1.35) => {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(ww, wh, 0.10), sageFrameMat);
        frame.position.set(wx, wy, cFrontZ + 0.02);
        cotGroup.add(frame);
        const glass = new THREE.Mesh(new THREE.BoxGeometry(ww - 0.18, wh - 0.18, 0.13), tallWinGlassMat);
        glass.position.set(wx, wy, cFrontZ + 0.03);
        cotGroup.add(glass);
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.05, wh - 0.18, 0.15), sageFrameMat);
        mullion.position.set(wx, wy, cFrontZ + 0.03);
        cotGroup.add(mullion);
      };
      addSageWindow(-3.6, 3.75, 1.28, 1.30);
      addSageWindow(-0.4, 3.75, 1.28, 1.30);
      addSageWindow(2.8, 3.75, 1.28, 1.30);
      addSageWindow(-3.6, 1.35, 1.35, 1.40);
      addSageWindow(2.8, 1.35, 1.35, 1.40);

      // Projecting gabled porch with sage posts & low red-brick dwarf walls
      const pX = 0.2;
      const pW = 2.15;
      const pD = 1.45;
      for (const sx of [-pW * 0.5 + 0.11, pW * 0.5 - 0.11]) {
        const dwarf = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.88, pD), redBrickMat);
        dwarf.position.set(pX + sx, 0.44, cFrontZ + pD * 0.5);
        dwarf.castShadow = true;
        cotGroup.add(dwarf);

        const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.55, 0.12), sageFrameMat);
        post.position.set(pX + sx, 0.88 + 0.775, cFrontZ + pD - 0.12);
        cotGroup.add(post);
      }

      const porchRoofData = createGableRoofGeometry(pD, pW, 0.95, 0.18);
      const porchRoof = new THREE.Mesh(porchRoofData.roofGeom, roofMat);
      porchRoof.rotation.y = Math.PI / 2;
      porchRoof.position.set(pX, 2.40, cFrontZ + pD * 0.5);
      porchRoof.castShadow = true;
      cotGroup.add(porchRoof);

      const porchGable = new THREE.Mesh(porchRoofData.gableGeom, creamRenderMat);
      porchGable.rotation.y = Math.PI / 2;
      porchGable.position.set(pX, 2.40, cFrontZ + pD);
      cotGroup.add(porchGable);

      group.add(cotGroup);
      continue;
    }

    if (bldg.role === 'mill_georgian' && bldg.wings[0]) {
      const w = bldg.wings[0];
      const hl = w.length * 0.5;
      const hw = w.width * 0.5;
      const eaveH = w.eaveH;
      const roofH = Math.max(2.6, w.ridgeH - eaveH);
      const chamfer = 5.4;

      const wg = new THREE.Group();
      wg.position.set(w.cx, w.baseY, w.cz);
      wg.rotation.y = -w.angle;
      group.add(wg);

      // 5-sided Cotswold stone body with 45-degree octagonal chamfer on the North-East (-X, -Z) corner
      const bodyShape = new THREE.Shape();
      bodyShape.moveTo(hl, -hw);
      bodyShape.lineTo(hl, hw);
      bodyShape.lineTo(-hl, hw);
      bodyShape.lineTo(-hl, -hw + chamfer);
      bodyShape.lineTo(-hl + chamfer, -hw);
      bodyShape.closePath();

      const bodyGeom = new THREE.ExtrudeGeometry(bodyShape, {
        depth: eaveH + 4.2,
        bevelEnabled: false,
      });
      bodyGeom.rotateX(-Math.PI / 2);
      const bodyMesh = new THREE.Mesh(bodyGeom, stoneMat);
      bodyMesh.position.y = -4.2;
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      wg.add(bodyMesh);

      // Mill window facade panels on West (+Z) and South (+X) faces
      const westMat = getFacadeMat(w.storeys, Math.max(2, Math.round(w.length / 2.85)), 'mill');
      const westPanel = new THREE.Mesh(new THREE.PlaneGeometry(w.length - 0.3, eaveH), westMat);
      westPanel.position.set(0, eaveH * 0.5, hw + 0.02);
      wg.add(westPanel);

      const southMat = getFacadeMat(w.storeys, Math.max(2, Math.round(w.width / 2.85)), 'mill');
      const southPanel = new THREE.Mesh(new THREE.PlaneGeometry(w.width - 0.3, eaveH), southMat);
      southPanel.rotation.y = Math.PI / 2;
      southPanel.position.set(hl + 0.02, eaveH * 0.5, 0);
      wg.add(southPanel);

      // 5-sided hipped slate roof wrapping cleanly over the 45-degree octagonal North-East corner
      const oh = 0.28;
      const eavePts: [number, number][] = [
        [hl + oh, -hw - oh],
        [hl + oh, hw + oh],
        [-hl - oh, hw + oh],
        [-hl - oh, -hw + chamfer - oh * 0.41],
        [-hl + chamfer - oh * 0.41, -hw - oh],
      ];
      const rNorth: [number, number] = [-hl + 4.6, 0.2];
      const rSouth: [number, number] = [hl - 3.2, 0.0];

      const roofPos: number[] = [];
      const roofUv: number[] = [];
      const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
        roofPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
        roofUv.push(a[0] * 0.16, a[2] * 0.16, b[0] * 0.16, b[2] * 0.16, c[0] * 0.16, c[2] * 0.16);
      };
      const E = (i: number): [number, number, number] => [eavePts[i][0], eaveH - 0.12, eavePts[i][1]];
      const RN: [number, number, number] = [rNorth[0], eaveH + roofH, rNorth[1]];
      const RS: [number, number, number] = [rSouth[0], eaveH + roofH, rSouth[1]];

      // South hip (E0 -> E1 -> RS)
      pushTri(E(0), E(1), RS);
      // West slope (E1 -> E2 -> RN -> RS)
      pushTri(E(1), E(2), RN);
      pushTri(E(1), RN, RS);
      // North-West hip (E2 -> E3 -> RN)
      pushTri(E(2), E(3), RN);
      // 45-degree octagonal North-East hip facet (E3 -> E4 -> RN)
      pushTri(E(3), E(4), RN);
      // East slope (E4 -> E0 -> RS -> RN)
      pushTri(E(4), E(0), RS);
      pushTri(E(4), RS, RN);

      const hipRoofGeom = new THREE.BufferGeometry();
      hipRoofGeom.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
      hipRoofGeom.setAttribute('uv', new THREE.Float32BufferAttribute(roofUv, 2));
      hipRoofGeom.computeVertexNormals();
      const hipRoofMesh = new THREE.Mesh(hipRoofGeom, roofMat);
      hipRoofMesh.castShadow = true;
      hipRoofMesh.receiveShadow = true;
      wg.add(hipRoofMesh);

      const ridgeLen = Math.hypot(rSouth[0] - rNorth[0], rSouth[1] - rNorth[1]);
      const ridgeMesh = new THREE.Mesh(new THREE.BoxGeometry(ridgeLen + 0.2, 0.22, 0.30), ridgeMat);
      ridgeMesh.position.set((rNorth[0] + rSouth[0]) * 0.5, eaveH + roofH + 0.02, (rNorth[1] + rSouth[1]) * 0.5);
      ridgeMesh.rotation.y = -Math.atan2(rSouth[1] - rNorth[1], rSouth[0] - rNorth[0]);
      wg.add(ridgeMesh);

      // 45-degree octagonal North-East central wall: dark brown double-glazed door + 3 stacked 4-light windows
      const cantGroup = new THREE.Group();
      cantGroup.position.set(-hl + chamfer * 0.5, 0, -hw + chamfer * 0.5);
      cantGroup.rotation.y = -3 * Math.PI / 4;
      wg.add(cantGroup);

      const doorFrameMat = new THREE.MeshStandardMaterial({ color: 0x4b2a1e, roughness: 0.65 });
      const doorLintel = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.22, 0.18), stoneMat);
      doorLintel.position.set(0, 2.38, 0.04);
      cantGroup.add(doorLintel);

      const doorSurround = new THREE.Mesh(new THREE.BoxGeometry(2.26, 2.24, 0.14), doorFrameMat);
      doorSurround.position.set(0, 1.12, 0.02);
      cantGroup.add(doorSurround);

      const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(1.94, 1.88, 0.08), tallWinTiers[1].mat);
      doorGlass.position.set(0, 1.14, 0.055);
      cantGroup.add(doorGlass);

      for (const dx of [-0.52, 0, 0.52]) {
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.96, 0.11), doorFrameMat);
        mullion.position.set(dx, 1.14, 0.065);
        cantGroup.add(mullion);
      }
      const transom = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.07, 0.11), doorFrameMat);
      transom.position.set(0, 1.52, 0.065);
      cantGroup.add(transom);

      const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.24, 0.06), stoneMat);
      plaque.position.set(-1.48, 1.72, 0.04);
      cantGroup.add(plaque);

      const addCantWindow = (wy: number, wx = 0, winW = 2.25, winH = 1.55, cols = 4, rows = 2) => {
        const winG = new THREE.Group();
        winG.position.set(wx, wy, 0.03);

        const sill = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.24, 0.13, 0.18), stoneMat);
        sill.position.set(0, -winH * 0.5 - 0.065, 0.03);
        winG.add(sill);

        const lintel = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.28, 0.15, 0.16), stoneMat);
        lintel.position.set(0, winH * 0.5 + 0.075, 0.02);
        winG.add(lintel);

        const frame = new THREE.Mesh(new THREE.BoxGeometry(winW, winH, 0.12), dormerFrameMat);
        winG.add(frame);

        const glass = new THREE.Mesh(
          new THREE.BoxGeometry(winW - 0.14, winH - 0.14, 0.08),
          tallWinTiers[Math.round(wy) % tallWinTiers.length].mat
        );
        glass.position.z = 0.04;
        winG.add(glass);

        for (let c = 1; c < cols; c++) {
          const cx = -winW * 0.5 + (c / cols) * winW;
          const m = new THREE.Mesh(new THREE.BoxGeometry(0.055, winH - 0.08, 0.10), dormerFrameMat);
          m.position.set(cx, 0, 0.045);
          winG.add(m);
        }
        for (let r = 1; r < rows; r++) {
          const cy = -winH * 0.5 + (r / rows) * winH;
          const t = new THREE.Mesh(new THREE.BoxGeometry(winW - 0.08, 0.05, 0.10), dormerFrameMat);
          t.position.set(0, cy, 0.045);
          winG.add(t);
        }
        cantGroup.add(winG);
      };

      for (const wy of [4.25, 7.25, 10.25]) {
        addCantWindow(wy, 0);
      }

      // Gabled dormer on the East-North-East roof slope just left of the 45-degree corner
      const dormerGroup = new THREE.Group();
      dormerGroup.position.set(-hl + chamfer + 0.65, eaveH + 0.15, -hw + 0.55);
      dormerGroup.rotation.y = Math.PI;
      const dBody = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.35, 1.85), stoneMat);
      dBody.position.set(0, 0.65, 0.35);
      dBody.castShadow = true;
      dormerGroup.add(dBody);
      const { roofGeom: dRoofGeom, gableGeom: dGableGeom } = createGableRoofGeometry(2.15, 1.55, 0.85, 0.16);
      const dRoof = new THREE.Mesh(dRoofGeom, roofMat);
      dRoof.rotation.y = Math.PI / 2;
      dRoof.position.set(0, 1.32, 0.35);
      dRoof.castShadow = true;
      dormerGroup.add(dRoof);
      const dGable = new THREE.Mesh(dGableGeom, stoneMat);
      dGable.rotation.y = Math.PI / 2;
      dGable.position.set(0, 1.32, 0.35);
      dormerGroup.add(dGable);
      const dWin = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.05, 0.10), dormerFrameMat);
      dWin.position.set(0, 0.78, 1.29);
      dormerGroup.add(dWin);
      const dGlass = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.88, 0.08), tallWinTiers[2].mat);
      dGlass.position.set(0, 0.78, 1.31);
      dormerGroup.add(dGlass);
      const dMull = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.90, 0.12), dormerFrameMat);
      dMull.position.set(0, 0.78, 1.31);
      dormerGroup.add(dMull);
      wg.add(dormerGroup);

      // Projecting East (-Z) stone gable wing on the left from North-East
      const eastGableW = 6.2;
      const eastGableD = 4.6;
      const eastRoofH = 3.2;
      const egX = -hl + chamfer + eastGableW * 0.5 + 1.35;
      const egZ = -hw + eastGableD * 0.5 - 0.55;
      const { roofGeom: egRoofGeom, gableGeom: egGableGeom } = createGableRoofGeometry(
        eastGableD,
        eastGableW,
        eastRoofH,
        0.24
      );
      const egRoof = new THREE.Mesh(egRoofGeom, roofMat);
      egRoof.rotation.y = Math.PI / 2;
      egRoof.position.set(egX, eaveH, egZ);
      egRoof.castShadow = true;
      egRoof.receiveShadow = true;
      wg.add(egRoof);

      const egGable = new THREE.Mesh(egGableGeom, stoneMat);
      egGable.rotation.y = Math.PI / 2;
      egGable.position.set(egX, eaveH, egZ);
      egGable.castShadow = true;
      egGable.receiveShadow = true;
      wg.add(egGable);

      const egWall = new THREE.Mesh(new THREE.BoxGeometry(eastGableW, eaveH, eastGableD), stoneMat);
      egWall.position.set(egX, eaveH * 0.5, egZ);
      egWall.castShadow = true;
      egWall.receiveShadow = true;
      wg.add(egWall);

      const egRidge = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, eastGableD + 0.45), ridgeMat);
      egRidge.position.set(egX, eaveH + eastRoofH + 0.04, egZ);
      wg.add(egRidge);

      const egAtticWin = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.95, 0.12), dormerFrameMat);
      egAtticWin.position.set(egX, eaveH + 0.95, egZ - eastGableD * 0.5 - 0.04);
      wg.add(egAtticWin);
      const egAtticGlass = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.78, 0.08), tallWinTiers[0].mat);
      egAtticGlass.position.set(egX, eaveH + 0.95, egZ - eastGableD * 0.5 - 0.07);
      wg.add(egAtticGlass);

      // Vertical black rainwater downpipes at the 45-degree corner and North-West corner
      for (const [px, pz] of [
        [-hl + chamfer - 0.06, -hw - 0.06],
        [-hl - 0.06, hw - 0.06],
      ]) {
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, eaveH, 8), ironMat);
        pipe.position.set(px, eaveH * 0.5, pz);
        wg.add(pipe);
      }

      continue;
    }

    const largestArea = Math.max(...bldg.wings.map((w) => w.length * w.width), 0);
    bldg.wings.forEach((wing) => {
      const shiftedWing =
        bldg.id === 1123738154
          ? {
              ...wing,
              cx: wing.cx - Math.cos(angLong) * 4.5,
              cz: wing.cz - Math.sin(angLong) * 4.5,
            }
          : wing;
      addWing(bldg, shiftedWing, wing.length * wing.width >= largestArea - 0.1);
    });
  }

  // -------------------------------------------------------------------------
  // TWO VERY TALL HISTORIC MILL CHIMNEYS (verified from user photos)
  // -------------------------------------------------------------------------

  // 1. Tall Tapered Cotswold Stone Octagonal Chimney (~33m) at middle mill junction
  {
    const [cx, cz] = uvToXZ(-4.2, -5.3);
    const ch = new THREE.Group();
    ch.position.set(cx, mainBaseY, cz);
    ch.rotation.y = 0.4935;

    // Square dressed Cotswold stone pedestal base (from -4.2m below grade up to 14.0m)
    const pedH = 18.2;
    const ped = new THREE.Mesh(new THREE.BoxGeometry(2.9, pedH, 2.9), stoneMat);
    ped.position.y = pedH * 0.5 - 4.2;
    ped.castShadow = true;
    ped.receiveShadow = true;
    ch.add(ped);

    const pedCornice = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.45, 3.25), stoneMat);
    pedCornice.position.y = 13.9;
    pedCornice.castShadow = true;
    ch.add(pedCornice);

    // Stepped octagonal transition collar (14.0m -> 15.6m)
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.58, 1.6, 8), stoneMat);
    collar.position.y = 14.8;
    collar.castShadow = true;
    ch.add(collar);

    // Tall tapered octagonal Cotswold stone shaft (15.6m -> 32.8m)
    const shaftH = 17.2;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 1.30, shaftH, 8), stoneMat);
    shaft.position.y = 15.6 + shaftH * 0.5;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    ch.add(shaft);

    // 3 dark wrought-iron tension bands encircling the octagonal shaft
    for (const bandY of [19.5, 24.5, 29.2]) {
      const t = (bandY - 15.6) / shaftH;
      const r = 1.30 + (0.74 - 1.30) * t;
      const band = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.05, r + 0.05, 0.24, 8), ironMat);
      band.position.y = bandY;
      ch.add(band);
    }

    // Stepped projecting Cotswold stone cap (32.8m -> 33.65m) & inner flue
    const cap1 = new THREE.Mesh(new THREE.CylinderGeometry(1.06, 0.82, 0.5, 8), stoneMat);
    cap1.position.y = 33.05;
    cap1.castShadow = true;
    ch.add(cap1);

    const cap2 = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 0.35, 8), stoneMat);
    cap2.position.y = 33.48;
    cap2.castShadow = true;
    ch.add(cap2);

    const flue = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.54, 0.2, 8), ironMat);
    flue.position.y = 33.62;
    ch.add(flue);

    group.add(ch);
  }

  // 2. Tall Tapered Red-Brick Square Chimney (~25m) flush against NNW red-brick Walkers Mill facade
  {
    const [bx, bz] = uvToXZ(-50.4, 14.2);
    const baseY = sampleY(bx, bz);
    const bch = new THREE.Group();
    bch.position.set(bx, baseY, bz);
    bch.rotation.y = 0.4935;

    // Wide stepped Victorian red-brick plinth base (-4.2m -> 6.8m)
    const plinthH = 11.0;
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.0, plinthH, 3.0), redBrickMat);
    plinth.position.y = plinthH * 0.5 - 4.2;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    bch.add(plinth);

    const ledge = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.38, 3.25), stoneMat);
    ledge.position.y = 6.85;
    ledge.castShadow = true;
    bch.add(ledge);

    // Tall gently tapered square red-brick shaft (6.8m -> 24.3m)
    const bShaftH = 17.5;
    const bShaft = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.62, bShaftH, 4), redBrickMat);
    bShaft.rotation.y = Math.PI / 4;
    bShaft.position.y = 6.8 + bShaftH * 0.5;
    bShaft.castShadow = true;
    bShaft.receiveShadow = true;
    bch.add(bShaft);

    // Two pale dressed Cotswold stone horizontal stringcourse bands
    for (const bandY of [13.2, 22.8]) {
      const t = (bandY - 6.8) / bShaftH;
      const sideLen = (1.62 + (1.12 - 1.62) * t) * Math.SQRT2 + 0.16;
      const stoneBand = new THREE.Mesh(new THREE.BoxGeometry(sideLen, 0.34, sideLen), stoneMat);
      stoneBand.position.y = bandY;
      bch.add(stoneBand);
    }

    // Corbelled red-brick & dark stone cornice cap (24.3m -> 25.3m) + lightning finial
    const bCap1 = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.5, 2.15), redBrickMat);
    bCap1.position.y = 24.55;
    bCap1.castShadow = true;
    bch.add(bCap1);

    const bCap2 = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.42, 2.38), stoneMat);
    bCap2.position.y = 25.0;
    bCap2.castShadow = true;
    bch.add(bCap2);

    const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 1.5, 6), ironMat);
    finial.position.set(0.85, 25.9, 0.85);
    bch.add(finial);

    group.add(bch);
  }

  // Animated 1855 Ferrabee Overshot Iron Waterwheel at Dunkirk Mill Museum
  const wheelGroup = new THREE.Group();
  const wheelSpin = new THREE.Group();
  const ww = site.waterwheel;
  wheelGroup.position.set(ww.x, ww.y + 2.3, ww.z);
  wheelGroup.rotation.y = 0.52;

  const timberMat = new THREE.MeshStandardMaterial({
    color: 0x5c432c,
    roughness: 0.85,
  });

  const radius = 2.05;
  const wheelWidth = 1.65;
  for (const side of [-wheelWidth * 0.45, wheelWidth * 0.45]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.09, 10, 28), ironMat);
    rim.position.z = side;
    rim.castShadow = true;
    wheelSpin.add(rim);

    for (let s = 0; s < 8; s++) {
      const ang = (s / 8) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.08, radius * 2, 0.07), ironMat);
      spoke.rotation.z = ang;
      spoke.position.z = side;
      wheelSpin.add(spoke);
    }
  }

  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, wheelWidth + 1.1, 12), ironMat);
  axle.rotation.x = Math.PI / 2;
  wheelSpin.add(axle);

  for (let p = 0; p < 16; p++) {
    const ang = (p / 16) * Math.PI * 2;
    const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.07, wheelWidth * 0.92), timberMat);
    paddle.position.set(Math.cos(ang) * (radius - 0.1), Math.sin(ang) * (radius - 0.1), 0);
    paddle.rotation.z = ang + 0.35;
    paddle.castShadow = true;
    wheelSpin.add(paddle);
  }

  wheelGroup.add(wheelSpin);

  const pitWall = new THREE.Mesh(new THREE.BoxGeometry(5.6, 4.8, 0.9), stoneMat);
  pitWall.position.set(0, -0.4, -wheelWidth * 0.72);
  pitWall.castShadow = true;
  pitWall.receiveShadow = true;
  wheelGroup.add(pitWall);

  const launder = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.35, 1.05), timberMat);
  launder.position.set(-1.6, radius + 0.35, 0);
  launder.castShadow = true;
  wheelGroup.add(launder);

  group.add(wheelGroup);

  // -------------------------------------------------------------------------
  // Twinkling 3D HDR Christmas Fairy Lights in Select Mill & Cottage Windows
  // -------------------------------------------------------------------------
  const christmasGroup = new THREE.Group();
  christmasGroup.name = 'ChristmasWindowLights';
  christmasGroup.visible = false;
  group.add(christmasGroup);

  const winBulbPos: [number, number, number][] = [];
  const winBulbCol: [number, number, number][] = [];

  const addWindowFairyString = (
    wing: WingData,
    bayIdx: number,
    baysTotal: number,
    storeyIdx: number,
    side: -1 | 1,
    seedBase: number,
    withTreeAccent = false
  ) => {
    const bayW = wing.length / Math.max(1, baysTotal);
    const floorH = wing.eaveH / Math.max(1, wing.storeys);
    const cxLocal = -wing.length * 0.5 + (bayIdx + 0.5) * bayW;
    const cyLocal = storeyIdx * floorH + floorH * 0.52;
    const czLocal = side * (wing.width * 0.5 + 0.16);
    const spanW = Math.min(1.55, bayW * 0.56);

    const ca = Math.cos(wing.angle);
    const sa = Math.sin(wing.angle);
    const pushBulb = (lx: number, ly: number, lz: number, col: [number, number, number]) => {
      const wx = wing.cx + lx * ca - lz * sa;
      const wy = wing.baseY + ly;
      const wz = wing.cz + lx * sa + lz * ca;
      winBulbPos.push([wx, wy, wz]);
      winBulbCol.push(col);
    };

    const multiPalette: [number, number, number][] = [
      [1.0, 0.05, 0.05], // crimson red
      [0.04, 0.96, 0.16], // emerald green
      [0.08, 0.36, 1.0], // royal blue
      [1.0, 0.68, 0.02], // rich gold
      [0.95, 0.06, 0.88], // vivid magenta
      [0.05, 0.88, 1.0], // ice cyan
    ];

    const bulbs = 9;
    for (let b = 0; b < bulbs; b++) {
      const u = b / (bulbs - 1) - 0.5;
      const lx = cxLocal + u * spanW;
      const arch = Math.cos(u * Math.PI) * 0.28 - 0.06;
      const ly = cyLocal + arch;
      const col = multiPalette[(seedBase + b) % multiPalette.length];
      pushBulb(lx, ly, czLocal, col);
    }

    // Cozy miniature glowing Christmas tree silhouette at bottom-center of window
    if (withTreeAccent) {
      const baseLy = storeyIdx * floorH + floorH * 0.24;
      pushBulb(cxLocal - 0.22, baseLy + 0.05, czLocal, [0.04, 0.96, 0.18]);
      pushBulb(cxLocal + 0.22, baseLy + 0.05, czLocal, [0.04, 0.96, 0.18]);
      pushBulb(cxLocal - 0.12, baseLy + 0.30, czLocal, [1.0, 0.06, 0.06]);
      pushBulb(cxLocal + 0.12, baseLy + 0.30, czLocal, [0.04, 0.96, 0.18]);
      pushBulb(cxLocal, baseLy + 0.56, czLocal, [1.0, 0.72, 0.02]); // star topper
    }
  };

  for (const bldg of site.buildings) {
    if (bldg.role === 'mill_main') {
      const targetWings = bldg.id === 1105163846 ? dunkirkMainWings : bldg.wings;
      // Decorate garden-facing, courtyard-facing, and Walkers Mill North windows
      const picks: [number, number, number, -1 | 1, boolean][] = [
        [0, 2, 2, 1, false],
        [0, 5, 1, -1, false],
        [0, 8, 2, 1, true],
        [1, 3, 2, 1, true],
        [1, 7, 1, -1, false],
        [1, 11, 2, 1, false],
        [2, 1, 1, -1, true],
        [3, 1, 2, -1, false],
        [3, 3, 2, 1, false],
        [4, 2, 2, -1, true],
        [4, 5, 1, -1, false],
        [4, 3, 2, 1, false],
        [5, 1, 2, -1, false],
        [6, 1, 2, 1, false],
      ];
      picks.forEach(([wIdx, bay, storey, side, treeAcc], pIdx) => {
        const wing = targetWings[wIdx];
        if (!wing) return;
        const bays = Math.max(1, Math.round(wing.length / 2.85));
        addWindowFairyString(
          wing,
          Math.min(bays - 1, bay),
          bays,
          Math.min(wing.storeys - 1, storey),
          side,
          100 + pIdx * 17,
          treeAcc
        );
      });
    } else if (bldg.role === 'mill_georgian' && bldg.wings[0]) {
      const w = bldg.wings[0];
      const bays = Math.max(1, Math.round(w.length / 2.85));
      addWindowFairyString(w, 1, bays, 2, 1, 301, true);
      addWindowFairyString(w, Math.max(0, bays - 2), bays, 3, -1, 319, false);
    } else if (bldg.role === 'historic_house' && bldg.wings[0]) {
      const w = bldg.wings[0];
      const bays = Math.max(1, Math.round(w.length / 3.2));
      addWindowFairyString(w, 1, bays, 1, 1, 405, false);
      addWindowFairyString(w, Math.max(0, bays - 2), bays, 1, -1, 421, false);
    }
  }

  const christmasTimeUniform = { value: 0 };
  if (winBulbPos.length > 0) {
    const bulbGeom = new THREE.SphereGeometry(0.17, 7, 7);
    const colFloats = new Float32Array(winBulbCol.length * 3);
    winBulbCol.forEach(([r, g, b], idx) => {
      colFloats[idx * 3] = r;
      colFloats[idx * 3 + 1] = g;
      colFloats[idx * 3 + 2] = b;
    });
    bulbGeom.setAttribute('aBulbColor', new THREE.InstancedBufferAttribute(colFloats, 3));

    const winLightMat = new THREE.ShaderMaterial({
      toneMapped: false,
      uniforms: {
        uTime: christmasTimeUniform,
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
          float phase = centerWp.x * 3.1 + centerWp.y * 5.7 + centerWp.z * 2.3;
          vTwinkle = 0.5 + 0.5 * sin(uTime * 2.8 + phase);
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

    const winMesh = new THREE.InstancedMesh(bulbGeom, winLightMat, winBulbPos.length);
    const dummy = new THREE.Object3D();
    winBulbPos.forEach(([x, y, z], idx) => {
      dummy.position.set(x, y, z);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      winMesh.setMatrixAt(idx, dummy.matrix);
    });
    winMesh.instanceMatrix.needsUpdate = true;
    christmasGroup.add(winMesh);
  }

  const dayTint = new THREE.Color(0xffffff);
  const stoneNightTint = new THREE.Color(0x8c98ad);
  const brickRoofNightTint = new THREE.Color(0x7e8a9e);

  let currentTallWinGlow = 0;
  const syncTallWinMaterials = () => {
    const occ = windowOccupancyUniform.value;
    const litIntensity =
      currentTallWinGlow <= 0.1 ? 0.04 : Math.min(0.95, currentTallWinGlow * 0.55);
    tallWinGlassMat.emissiveIntensity = occ >= 0.10 ? litIntensity : 0.02;
    for (const tier of tallWinTiers) {
      tier.mat.emissiveIntensity = occ >= tier.threshold ? litIntensity : 0.02;
    }
  };

  return {
    group,
    setWindowGlow: (intensity: number) => {
      const val = Math.max(0.08, intensity);
      for (const entry of facadeEntries) {
        entry.mat.emissiveIntensity = val;
      }
      currentTallWinGlow = intensity;
      syncTallWinMaterials();
    },
    setWindowOccupancy: (occupancy: number) => {
      windowOccupancyUniform.value = THREE.MathUtils.clamp(occupancy, 0, 1);
      syncTallWinMaterials();
    },
    setNightFactor: (nightFactor: number) => {
      const nf = THREE.MathUtils.clamp(nightFactor, 0, 1);
      stoneMat.color.copy(dayTint).lerp(stoneNightTint, nf);
      dormerFrameMat.color.copy(new THREE.Color(0xe6e0d2)).lerp(stoneNightTint, nf);
      redBrickMat.color.copy(dayTint).lerp(brickRoofNightTint, nf);
      roofMat.color.copy(dayTint).lerp(brickRoofNightTint, nf);
      featureWaterMat.color.setHex(0x163854).lerp(new THREE.Color(0x0c1f33), nf);
      courtyardGravelMat.color.copy(dayTint).lerp(new THREE.Color(0x6c7280), nf);
      playnesPavingMat.color.setHex(0x6b6762).lerp(new THREE.Color(0x3e424c), nf);
      porchWhiteMat.color.setHex(0xf0eee8).lerp(stoneNightTint, nf);
      terracottaMat.color.setHex(0xb56846).lerp(brickRoofNightTint, nf);
      skylightMat.color.setHex(0x263440).lerp(new THREE.Color(0x141b24), nf);
      for (const entry of facadeEntries) {
        entry.mat.color.copy(dayTint).lerp(stoneNightTint, nf);
      }
      const lampPower = THREE.MathUtils.smoothstep(nf, 0.02, 0.28);
      streetLampGlassMat.emissiveIntensity = lampPower * 2.8;
      streetLampHaloMat.opacity = lampPower * 0.72;
      streetLampGroundGlowMat.opacity = lampPower * 0.85;
      doorLanternGlassMat.emissiveIntensity = lampPower * 2.8;
      doorLanternHaloMat.opacity = lampPower * 0.75;
      doorLanternGroundGlowMat.opacity = lampPower * 0.86;
    },
    setSnowCover: (amount: number) => {
      roofSnowUniform.value = THREE.MathUtils.clamp(amount, 0, 1);
    },
    setChristmasMode: (enabled: boolean) => {
      christmasGroup.visible = enabled;
      for (const entry of facadeEntries) {
        entry.mat.emissiveMap = enabled ? entry.christmasEmissiveMap : entry.normalEmissiveMap;
        entry.mat.emissive.setHex(enabled ? 0xffffff : 0xffb866);
        entry.mat.needsUpdate = true;
      }
    },
    updateChristmas: (elapsed: number) => {
      if (christmasGroup.visible) {
        christmasTimeUniform.value = elapsed;
      }
    },
    updateWaterwheel: (dt: number) => {
      wheelSpin.rotation.z -= dt * 0.55;
      for (const item of archFlowItems) {
        item.phase = (item.phase + dt * item.speed) % 1;
        const u = item.phase;
        const spread = 1 + u * 1.15;
        const x = -6.3 + item.lane * spread;
        const z = 5.15 + u * 5.2;
        item.mesh.position.set(x, item.baseY, z);
        item.mesh.rotation.set(-Math.PI / 2, 0, -item.lane * 0.38 * u);
        item.mesh.scale.set(0.8 + u * 0.85, 0.75 + u * 0.65, 1);
        item.mat.opacity = Math.sin(u * Math.PI) * item.maxOpacity;
      }
    },
  };
}
