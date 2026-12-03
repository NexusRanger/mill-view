import * as THREE from 'three';
import type { Season, WeatherState } from './types';

export interface LightingRig {
  sunLight: THREE.DirectionalLight;
  sunDir: THREE.Vector3;
  setAtmosphere: (
    hour: number,
    season: Season,
    weather: WeatherState
  ) => { windowGlow: number; nightFactor: number; fogColor: THREE.Color; fogDensity: number };
  updateSky: (elapsed: number, weather: WeatherState) => void;
  setShadowQuality: (size: number) => void;
}

export function buildLighting(scene: THREE.Scene, castMode = false): LightingRig {
  const moonDir = new THREE.Vector3(-0.56, 0.22, -0.80).normalize();

  const skyUniforms = {
    uZenithColor: { value: new THREE.Color(0x4b80b8) },
    uHorizonColor: { value: new THREE.Color(0xd9e8f2) },
    uGroundBackdrop: { value: new THREE.Color(0x1e361c) },
    uSunColor: { value: new THREE.Color(0xfff1d6) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.4).normalize() },
    uMoonDir: { value: moonDir.clone() },
    uSunGlow: { value: 0.45 },
    uCloudCover: { value: 0.28 },
    uCloudTint: { value: new THREE.Color(0xedf2f7) },
    uTime: { value: 0 },
    uNightFactor: { value: 0 },
    uSunnyBlue: { value: 0 },
    uFluffyClouds: { value: 0 },
  };

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: skyUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenithColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundBackdrop;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform float uSunGlow;
      uniform float uCloudCover;
      uniform vec3 uCloudTint;
      uniform float uTime;
      uniform float uNightFactor;
      uniform float uSunnyBlue;
      uniform float uFluffyClouds;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.04 + vec2(17.3, 9.2);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizonColor, uZenithColor, pow(h, 0.56));

        // Soft Mie atmospheric scattering & warm-pearl valley horizon mist band
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float horizonBand = exp(-h * 9.5);
        col = mix(col, uHorizonColor * 1.06 + uSunColor * 0.08, horizonBand * mix(0.42, 0.16, uSunnyBlue));
        float sunVis = (1.0 - uCloudCover * 0.78) * (1.0 - uNightFactor * 0.85);
        col += uSunColor * pow(sunDot, 5.0) * 0.16 * uSunGlow * sunVis;
        col += uSunColor * pow(sunDot, 20.0) * 0.28 * uSunGlow * sunVis;
        col += uSunColor * smoothstep(0.9965, 0.9996, sunDot) * 1.25 * sunVis;

        // Subtle starry shimmer at night when sky is partly clear
        if (uNightFactor > 0.2 && dir.y > 0.08) {
          float starCell = hash(floor(dir.xz / max(0.15, dir.y) * 140.0));
          float star = smoothstep(0.994, 0.9995, starCell) * uNightFactor * (1.0 - uCloudCover * 0.85);
          col += vec3(0.85, 0.90, 1.0) * star * smoothstep(0.08, 0.35, dir.y) * 0.85;
        }

        // Low silver crescent moon & gentle halo in night sky
        if (uNightFactor > 0.05 && dir.y > -0.02) {
          vec3 mDir = normalize(uMoonDir);
          float moonVis = uNightFactor * (1.0 - uCloudCover * 0.72);
          float moonDot = max(dot(dir, mDir), 0.0);
          col += vec3(0.68, 0.80, 1.0) * (pow(moonDot, 36.0) * 0.18 + pow(moonDot, 160.0) * 0.35) * moonVis;
          if (moonDot > 0.995) {
            vec3 mRight = normalize(cross(vec3(0.0, 1.0, 0.0), mDir));
            vec3 mUp = cross(mDir, mRight);
            float mx = dot(dir, mRight);
            float my = dot(dir, mUp);
            float mRad = 0.032;
            float outerDisc = 1.0 - smoothstep(mRad - 0.0022, mRad + 0.0022, length(vec2(mx, my)));
            float innerCut = 1.0 - smoothstep(mRad * 0.84 - 0.002, mRad * 0.84 + 0.002, length(vec2(mx - mRad * 0.44, my - mRad * 0.26)));
            float crescent = clamp(outerDisc - innerCut, 0.0, 1.0);
            col = mix(col, vec3(0.98, 0.97, 0.92), crescent * moonVis);
          }
        }

        // Procedural drifting FBM clouds across upper sky dome
        if (dir.y > 0.01 && uCloudCover > 0.02) {
          vec2 cloudUv = dir.xz / (dir.y + 0.16) * 0.9 + vec2(uTime * 0.008, uTime * 0.004);
          float cNoise = fbm(cloudUv);
          float threshold = mix(0.74, 0.22, uCloudCover);
          float cloudAlpha = smoothstep(threshold, threshold + 0.28, cNoise) * smoothstep(0.01, 0.18, dir.y);
          vec3 cloudCol = mix(uCloudTint, uCloudTint * 0.62, smoothstep(0.45, 0.92, cNoise) * uCloudCover);
          cloudCol += uSunColor * pow(sunDot, 6.0) * 0.22 * (1.0 - uNightFactor);
          col = mix(col, cloudCol, cloudAlpha * (0.45 + 0.52 * uCloudCover));
        }

        // Fair-weather fluffy cumulus clouds in spring & summer sunshine
        if (dir.y > 0.02 && uFluffyClouds > 0.01) {
          vec2 puffUv = dir.xz / (dir.y + 0.22) * 1.12 + vec2(uTime * 0.0055, uTime * 0.0025);
          float basePuff = fbm(puffUv);
          float detailPuff = fbm(puffUv * 2.35 + vec2(4.2, -3.1));
          float shape = basePuff * 0.72 + detailPuff * 0.28;
          float alpha = smoothstep(0.52, 0.72, shape)
                      * smoothstep(0.03, 0.16, dir.y)
                      * uFluffyClouds * (1.0 - uNightFactor);
          float topLit = smoothstep(0.48, 0.78, detailPuff);
          vec3 puffCol = mix(vec3(0.76, 0.86, 0.96), vec3(1.0, 0.995, 0.985), topLit);
          puffCol += uSunColor * pow(sunDot, 8.0) * 0.14;
          col = mix(col, puffCol, clamp(alpha * 0.92, 0.0, 0.94));
        }

        if (dir.y < 0.0) {
          col = mix(uHorizonColor, uGroundBackdrop, clamp(-dir.y * 5.0, 0.0, 1.0));
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 20), skyMat);
  scene.add(skyDome);

  const fog = new THREE.FogExp2(0xd8e6f0, 0.00075);
  scene.fog = fog;

  const hemiLight = new THREE.HemisphereLight(0xbcd6f0, 0x4c5840, 0.65);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff4e0, 2.3);
  sunLight.castShadow = true;
  const shadowSize = castMode ? 1024 : 2048;
  sunLight.shadow.mapSize.set(shadowSize, shadowSize);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = 700;
  sunLight.shadow.camera.left = -225;
  sunLight.shadow.camera.right = 225;
  sunLight.shadow.camera.top = 225;
  sunLight.shadow.camera.bottom = -225;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.025;
  sunLight.shadow.radius = 1.8;
  scene.add(sunLight);
  scene.add(sunLight.target);
  sunLight.target.position.set(0, 8, -40);

  const fillLight = new THREE.DirectionalLight(0x9dc2e6, 0.42);
  fillLight.position.set(-140, 120, -180);
  scene.add(fillLight);

  const sunDir = new THREE.Vector3();

  const setAtmosphere = (
    hour: number,
    season: Season,
    weather: WeatherState
  ): { windowGlow: number; nightFactor: number; fogColor: THREE.Color; fogDensity: number } => {
    const latRad = THREE.MathUtils.degToRad(51.7);
    const declDeg =
      season === 'summer' ? 22 : season === 'winter' ? -20 : season === 'spring' ? 6 : -4;
    const declRad = THREE.MathUtils.degToRad(declDeg);
    const hourAngle = THREE.MathUtils.degToRad((hour - 12.2) * 15.0);

    const sinAlt =
      Math.sin(latRad) * Math.sin(declRad) +
      Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngle);
    const alt = Math.asin(THREE.MathUtils.clamp(sinAlt, -0.85, 0.99));

    const cosAz =
      (Math.sin(declRad) - Math.sin(latRad) * Math.sin(alt)) /
      (Math.cos(latRad) * Math.cos(alt) + 1e-5);
    let az = Math.acos(THREE.MathUtils.clamp(cosAz, -1, 1));
    if (hour > 12.2) az = 2 * Math.PI - az;

    const clampedAlt = Math.max(alt, THREE.MathUtils.degToRad(3.5));
    sunDir
      .set(
        Math.cos(clampedAlt) * Math.sin(az),
        Math.sin(clampedAlt),
        -Math.cos(clampedAlt) * Math.cos(az)
      )
      .normalize();

    const elevDeg = THREE.MathUtils.radToDeg(alt);
    const nightFactor = 1.0 - THREE.MathUtils.smoothstep(elevDeg, -10, -1);
    const dayFactor = THREE.MathUtils.smoothstep(elevDeg, -1.5, 22);
    const goldenFactor =
      THREE.MathUtils.smoothstep(elevDeg, -5, 6) *
      (1.0 - THREE.MathUtils.smoothstep(elevDeg, 6, 22));

    // Blend directional light cleanly toward moonlight at night so architecture stays legible
    const activeDir = sunDir.clone().lerp(moonDir, nightFactor).normalize();
    sunLight.position.copy(activeDir).multiplyScalar(320).add(new THREE.Vector3(0, 10, -40));
    skyUniforms.uSunDir.value.copy(sunDir);
    skyUniforms.uNightFactor.value = nightFactor;
    skyUniforms.uCloudCover.value = weather.cloudCover;

    const overcastMix = weather.cloudCover * 0.65 + weather.fogBoost * 0.35;
    const sunnyBoost = weather.isSunny ? dayFactor : 0.0;
    const isSpringOrSummer = season === 'spring' || season === 'summer';
    const blueSkyBoost = isSpringOrSummer && weather.isSunny ? dayFactor : 0.0;
    skyUniforms.uSunnyBlue.value = blueSkyBoost;
    skyUniforms.uFluffyClouds.value = blueSkyBoost;

    const zenithDay = new THREE.Color(season === 'winter' ? 0x5c7ea3 : 0x4278b4)
      .lerp(new THREE.Color(0x5d6773), overcastMix * 0.72)
      .lerp(new THREE.Color(0x2867b2), sunnyBoost * 0.55)
      .lerp(new THREE.Color(season === 'summer' ? 0x1659c2 : 0x2268cc), blueSkyBoost * 0.82);
    const zenithDusk = new THREE.Color(0x16203a).lerp(new THREE.Color(0x28303d), overcastMix * 0.5);
    const zenithNight = new THREE.Color(0x080f1d);

    const horizonDay = new THREE.Color(season === 'autumn' ? 0xe3e4d6 : 0xd6e5dc)
      .lerp(new THREE.Color(0xa0aaa4), overcastMix * 0.78)
      .lerp(new THREE.Color(season === 'summer' ? 0x8cc4f4 : 0x9bcdf5), blueSkyBoost * 0.85);
    const horizonGold = new THREE.Color(0xc97d4c);
    const horizonDusk = new THREE.Color(0x3e4552);
    const horizonNight = new THREE.Color(0x101920);
    const mistPearl = new THREE.Color(0xcbd6dc);
    const mistBlend = THREE.MathUtils.smoothstep(weather.fogBoost, 0.55, 0.95);

    const groundDay = new THREE.Color(0x233b1f);
    const groundDusk = new THREE.Color(0x162617);
    const groundNight = new THREE.Color(0x07100a);
    skyUniforms.uGroundBackdrop.value
      .copy(groundDusk)
      .lerp(groundDay, dayFactor)
      .lerp(groundNight, nightFactor);

    skyUniforms.uZenithColor.value
      .copy(zenithDusk)
      .lerp(zenithDay, dayFactor)
      .lerp(zenithNight, nightFactor);

    skyUniforms.uHorizonColor.value
      .copy(horizonDusk)
      .lerp(horizonDay, dayFactor)
      .lerp(horizonGold, goldenFactor * 0.72 * (1.0 - overcastMix * 0.65))
      .lerp(mistPearl, mistBlend * (0.45 + 0.35 * dayFactor) * (1.0 - nightFactor * 0.7))
      .lerp(horizonNight, nightFactor);

    const cloudDay = new THREE.Color(0xf2f5f8).lerp(new THREE.Color(0x7c8692), weather.cloudCover * 0.65);
    const cloudDusk = new THREE.Color(0xdba088).lerp(new THREE.Color(0x4c4c5c), weather.cloudCover * 0.6);
    const cloudNight = new THREE.Color(0x1a2233);
    skyUniforms.uCloudTint.value
      .copy(cloudDusk)
      .lerp(cloudDay, dayFactor)
      .lerp(cloudNight, nightFactor);

    const sunDay = new THREE.Color(0xfff5e4);
    const sunGold = new THREE.Color(0xff9b48);
    const moonCol = new THREE.Color(0x7e99c8);
    sunLight.color
      .copy(sunGold)
      .lerp(sunDay, THREE.MathUtils.smoothstep(elevDeg, 2, 22))
      .lerp(moonCol, nightFactor);
    skyUniforms.uSunColor.value.copy(sunLight.color);
    skyUniforms.uSunGlow.value = 0.35 + goldenFactor * 0.85 + sunnyBoost * 0.45;

    const cloudAtten = 1.0 - weather.cloudCover * 0.62;
    const dayIntensity = (0.18 + dayFactor * (2.22 + sunnyBoost * 1.15)) * cloudAtten;
    const nightIntensity = 0.30 * (1.0 - weather.cloudCover * 0.30);
    sunLight.intensity = THREE.MathUtils.lerp(dayIntensity, nightIntensity, nightFactor);
    sunLight.castShadow =
      Boolean(weather.isSunny) || (weather.cloudCover <= 0.45 && nightFactor <= 0.65);

    hemiLight.color.setHex(0xbcd6f0).lerp(new THREE.Color(0x2b3e5e), nightFactor);
    hemiLight.groundColor.setHex(0x4c5840).lerp(new THREE.Color(0x141d17), nightFactor);
    hemiLight.intensity =
      (0.22 + dayFactor * 0.54 + weather.cloudCover * 0.12) *
      (1.0 - nightFactor * 0.62) *
      (1.0 - sunnyBoost * 0.44);

    fillLight.color.setHex(0x9dc2e6).lerp(new THREE.Color(0x476496), nightFactor);
    fillLight.intensity =
      (0.14 + dayFactor * 0.33) * (1.0 - nightFactor * 0.66) * (1.0 - sunnyBoost * 0.65);

    fog.color.copy(skyUniforms.uHorizonColor.value);
    const heavyMist = Math.pow(Math.max(0, weather.fogBoost - 0.5), 2) * 0.0088;
    fog.density =
      0.00026 +
      goldenFactor * 0.00014 +
      weather.fogBoost * 0.0024 +
      heavyMist +
      nightFactor * 0.00018;

    const baseGlow = 1.0 - THREE.MathUtils.smoothstep(elevDeg, -2, 13);
    const weatherGlow = weather.cloudCover * 0.24 + weather.precipIntensity * 0.22;
    const windowGlow = Math.min(1.65, Math.max(0.08, baseGlow * 1.45 + weatherGlow));
    return { windowGlow, nightFactor, fogColor: fog.color, fogDensity: fog.density };
  };

  const updateSky = (elapsed: number, weather: WeatherState) => {
    skyUniforms.uTime.value = elapsed;
    skyUniforms.uCloudCover.value = weather.cloudCover;
  };

  const setShadowQuality = (size: number) => {
    if (sunLight.shadow.mapSize.x === size) return;
    sunLight.shadow.mapSize.set(size, size);
    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }
  };

  return { sunLight, sunDir, setAtmosphere, updateSky, setShadowQuality };
}
