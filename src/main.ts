import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import './style.css';
import { initAnalytics } from './analytics';
import { buildBuildings } from './buildings';
import { buildLandscape } from './landscape';
import { buildLighting } from './lighting';
import { buildTerrain } from './terrain';
import type { CameraPreset, Metadata, PoiData, Season, SiteData, WeatherState } from './types';
import { createUI, type AutoOrbitMode, type WindowLightsMode } from './ui';
import {
  DEFAULT_WEATHER,
  PRESET_WEATHERS,
  fetchLiveWeatherAtDunkirk,
  getUkNowTimeAndSeason,
  isChristmasDefaultOn,
  isChristmasSeason,
} from './weather';

const PRESETS: CameraPreset[] = [
  {
    id: 'mill-gardens',
    label: 'Mill & Gardens',
    position: [-105.7, 39.6, -40.8],
    target: [-18, 12, -88],
  },
  {
    id: 'pan',
    label: 'Pan',
    position: [-98, 42, -166],
    target: [-18, 12, -88],
  },
  {
    id: 'overview',
    label: 'Overview',
    position: [-145, 92, 110],
    target: [-10, 10, -42],
  },
  {
    id: 'georgian-mill',
    label: 'Georgian Mill',
    position: [-112, 34, -34],
    target: [-52, 11, -74],
  },
  {
    id: 'mill-pond',
    label: 'Mill Pond',
    position: [154, 48, 166],
    target: [72, 7, 52],
  },
  {
    id: 'waterwheel',
    label: 'Waterwheel & Stream',
    position: [26, 22, -108],
    target: [-18, 8, -130],
  },
  {
    id: 'top-down',
    label: 'Top-Down',
    position: [-54, 268, 70],
    target: [0, 5, -35],
  },
  {
    id: 'tour',
    label: 'Tour',
    position: [-78.0, 22.0, -4.0],
    target: [-39.6, 4.5, -11.1],
  },
];

async function init() {
  const appRoot = document.getElementById('app')!;
  const urlParams = new URLSearchParams(window.location.search);
  const isCastTv =
    urlParams.get('cast') === '1' ||
    urlParams.get('cast_receiver') === 'true' ||
    navigator.userAgent.includes('CrKey');
  let castRemoteHandler: ((raw: string) => void) | null = null;
  let pendingCastPayload: string | null = null;
  if (isCastTv) {
    document.body.classList.add('cast-tv-mode');
    const win = window as unknown as {
      __castReceiverStarted?: boolean;
      __pendingCastMessages?: string[];
      __onCastMillState?: (raw: string) => void;
      __startCastReceiverEarly?: () => void;
    };
    win.__onCastMillState = (raw: string) => {
      if (castRemoteHandler) {
        castRemoteHandler(raw);
      } else {
        pendingCastPayload = raw;
      }
    };
    win.__startCastReceiverEarly?.();
    if (!win.__castReceiverStarted) {
      // Fallback if index.html early script wasn't active
      const receiverScript = document.createElement('script');
      receiverScript.src =
        'https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js';
      receiverScript.async = true;
      receiverScript.onload = () => {
        const castNs = (
          window as unknown as {
            cast?: {
              framework?: {
                CastReceiverContext: {
                  getInstance: () => {
                    addCustomMessageListener: (
                      ns: string,
                      fn: (ev: { data: unknown }) => void
                    ) => void;
                    start: (opts?: { disableIdleTimeout?: boolean; maxInactivity?: number }) => void;
                  };
                };
              };
            };
          }
        ).cast?.framework;
        if (!castNs?.CastReceiverContext || win.__castReceiverStarted) return;
        win.__castReceiverStarted = true;
        const ctx = castNs.CastReceiverContext.getInstance();
        ctx.addCustomMessageListener('urn:x-cast:com.millview.state', (ev) => {
          const raw = typeof ev.data === 'string' ? ev.data : JSON.stringify(ev.data);
          win.__onCastMillState?.(raw);
        });
        ctx.start({ disableIdleTimeout: true, maxInactivity: 86400 });
      };
      document.head.appendChild(receiverScript);
    }
  }
  initAnalytics(isCastTv);

  let castPerfMode = isCastTv;
  let fastQualityMode =
    isCastTv || window.innerWidth <= 768 || (navigator.hardwareConcurrency ?? 8) <= 4;
  const targetPixelRatio = (cast: boolean, fast: boolean) =>
    cast
      ? Math.min(window.devicePixelRatio, 1.0)
      : fast
      ? Math.min(window.devicePixelRatio, 1.2)
      : Math.min(window.devicePixelRatio, 1.5);
  const renderer = new THREE.WebGLRenderer({
    antialias: !isCastTv,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(targetPixelRatio(castPerfMode, fastQualityMode));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = !isCastTv;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.domElement.addEventListener('webglcontextlost', (ev) => {
    ev.preventDefault();
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    renderer.shadowMap.needsUpdate = true;
    applyAtmosphere();
  });
  appRoot.appendChild(renderer.domElement);

  const uiRoot = document.createElement('div');
  appRoot.appendChild(uiRoot);

  const scene = new THREE.Scene();

  // Image-Based Lighting for photorealistic window glass & slate reflections (skipped on Cast TV to save VRAM)
  if (!isCastTv) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.52;
    pmrem.dispose();
  }

  const paramPreset = urlParams.get('preset');
  const initialPreset =
    (isCastTv && paramPreset ? PRESETS.find((p) => p.id === paramPreset) : undefined) ?? PRESETS[0];
  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.8, 2200);
  camera.position.set(...initialPreset.position);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.maxPolarAngle = Math.PI * 0.475;
  controls.minDistance = 18;
  controls.maxDistance = 420;
  let autoOrbitMode: AutoOrbitMode = 'slow';
  const getOrbitSpeedScale = () => {
    const base = autoOrbitMode === 'slow' ? 0.45 : autoOrbitMode === 'fast' ? 1.0 : 0;
    return document.body.classList.contains('clock-view') ? base * 0.5 : base;
  };
  const MAX_AUTO_ROTATE_SPEED = 1.1;
  const getAutoRotateSpeed = () =>
    Math.min(MAX_AUTO_ROTATE_SPEED, (castPerfMode ? 0.55 : 1.1) * getOrbitSpeedScale());
  controls.autoRotate = initialPreset.id !== 'pan' && initialPreset.id !== 'mill-gardens';
  controls.autoRotateSpeed = getAutoRotateSpeed();
  controls.target.set(...initialPreset.target);
  controls.update();

  // Filmic post-processing with subtle bloom (skipped on Cast TV to avoid GPU OOM on Shield/Chromecast)
  const composer = isCastTv ? null : new EffectComposer(renderer);
  const bloomPass = isCastTv
    ? null
    : new UnrealBloomPass(
        new THREE.Vector2(
          Math.max(1, Math.floor(window.innerWidth * 0.5)),
          Math.max(1, Math.floor(window.innerHeight * 0.5))
        ),
        0.22,
        0.55,
        0.84
      );
  if (composer && bloomPass) {
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  }

  let lastViewportW = 0;
  let lastViewportH = 0;
  let lastPixelRatio = 0;
  const syncRendererSize = (force = false) => {
    const w = Math.max(1, appRoot.clientWidth || window.innerWidth);
    const h = Math.max(1, appRoot.clientHeight || window.innerHeight);
    const pr = targetPixelRatio(castPerfMode, fastQualityMode);
    if (!force && w === lastViewportW && h === lastViewportH && pr === lastPixelRatio) return;
    lastViewportW = w;
    lastViewportH = h;
    lastPixelRatio = pr;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer?.setPixelRatio(pr);
    composer?.setSize(w, h);
    bloomPass?.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
  };
  syncRendererSize(true);

  const setBootProgress = (pct: number, msg: string) => {
    const fill = document.getElementById('loading-fill');
    const label = document.getElementById('loading-msg');
    if (fill) fill.style.width = `${pct}%`;
    if (label) label.textContent = msg;
  };
  setBootProgress(25, 'Loading terrain & aerial map...');

  // Fetch data in parallel
  const isLegacyAndroid = /Android [1-7]\./i.test(navigator.userAgent);
  const texLoader = new THREE.TextureLoader();
  const [metadata, site, dtmBuf, aerialTex] = await Promise.all([
    fetch('./data/metadata.json').then((r) => r.json() as Promise<Metadata>),
    fetch('./data/site.json').then((r) => r.json() as Promise<SiteData>),
    fetch('./data/dtm.bin').then((r) => r.arrayBuffer()),
    texLoader.loadAsync(isCastTv || isLegacyAndroid ? './data/aerial-cast.jpg' : './data/aerial.jpg'),
  ]);

  const dtmData = new Float32Array(dtmBuf);
  setBootProgress(50, 'Building valley & mill architecture...');
  const yieldCastFrame = () =>
    isCastTv ? new Promise<void>((r) => window.setTimeout(r, 16)) : Promise.resolve();

  const lighting = buildLighting(scene, fastQualityMode);
  const terrain = buildTerrain(
    metadata,
    dtmData,
    aerialTex,
    isCastTv ? 1 : renderer.capabilities.getMaxAnisotropy()
  );
  scene.add(terrain.group);
  await yieldCastFrame();

  const buildings = buildBuildings(site, terrain.sampleY);
  scene.add(buildings.group);
  await yieldCastFrame();

  const landscape = buildLandscape(site, terrain.sampleY, isCastTv);
  landscape.setFastMode(fastQualityMode);
  scene.add(landscape.group);
  await yieldCastFrame();

  let activePresetId = initialPreset.id;
  let currentHour = 16.75; // Winter Dusk at 51.7°N
  let currentSeason: Season = 'winter';
  let currentWeather: WeatherState = { ...DEFAULT_WEATHER };
  let savedManualState: { hour: number; season: Season; weather: WeatherState } | null = null;
  let lastWindowGlow = 0;
  let christmasMode = false;
  // Christmas button shows 18 Dec – 1 Jan; ?xmas=1 previews it any time (testing)
  const xmasPreview = !isCastTv && urlParams.get('xmas') === '1';
  let christmasAvailable = xmasPreview || isChristmasSeason();

  const makeSunnySnowWeather = (): WeatherState => ({
    condition: 'clear',
    cloudCover: 0.04,
    windSpeedKmh: 7,
    precipIntensity: 0,
    isSnow: true,
    isSunny: true,
    fogBoost: 0.02,
    label: 'Sunny Snow',
    isLiveNow: false,
  });

  if (isCastTv) {
    const ph = Number(urlParams.get('hour'));
    if (!Number.isNaN(ph) && ph >= 0 && ph < 24) currentHour = ph;
    const ps = urlParams.get('season');
    if (ps === 'spring' || ps === 'summer' || ps === 'autumn' || ps === 'winter') {
      currentSeason = ps;
    }
    const pxmas = urlParams.get('xmas') === '1';
    christmasMode = pxmas;
    buildings.setChristmasMode(pxmas);
    landscape.setChristmasMode(pxmas);
    const pw = urlParams.get('weather');
    if (pw === 'sunny-snow') {
      currentWeather = makeSunnySnowWeather();
    } else if (pw === 'sun' || pw === 'clear' || pw === 'mist' || pw === 'rain' || pw === 'snow') {
      currentWeather = { ...PRESET_WEATHERS[pw], isLiveNow: false };
    }
  }

  let snowCover = currentWeather.isSnow || christmasMode ? 1.0 : 0.0;
  let rainWetness = !currentWeather.isSnow && currentWeather.precipIntensity > 0.05 ? 1.0 : 0.0;
  let castSender: ((msg: string) => void) | null = null;
  const pushCastState = () => {
    castSender?.(
      JSON.stringify({
        presetId: activePresetId,
        hour: currentHour,
        season: currentSeason,
        weather: currentWeather,
        christmasMode,
      })
    );
  };

  let windowLightsMode: WindowLightsMode = 'some';

  const computeWindowOccupancy = (
    hour: number,
    lightsMode: WindowLightsMode,
    isChristmas: boolean
  ): number => {
    const h = ((hour % 24) + 24) % 24;
    const knots: [number, number][] = [
      [0.0, 0.34],
      [2.0, 0.16],
      [4.0, 0.12],
      [5.5, 0.18],
      [7.0, 0.56],
      [8.5, 0.48],
      [11.0, 0.26],
      [15.0, 0.32],
      [17.0, 0.72],
      [19.5, 0.92],
      [21.0, 0.94],
      [22.5, 0.74],
      [24.0, 0.34],
    ];
    let base = 0.5;
    for (let i = 0; i < knots.length - 1; i++) {
      const [h0, v0] = knots[i];
      const [h1, v1] = knots[i + 1];
      if (h >= h0 && h <= h1) {
        const t = THREE.MathUtils.clamp((h - h0) / (h1 - h0), 0, 1);
        const s = t * t * (3 - 2 * t);
        base = v0 + (v1 - v0) * s;
        break;
      }
    }
    if (isChristmas) base = Math.max(base, 0.88);
    if (lightsMode === 'many') return Math.min(0.98, base * 1.35 + 0.16);
    if (lightsMode === 'few') return THREE.MathUtils.clamp(base * 0.24, 0.04, 0.22);
    return THREE.MathUtils.clamp(base * 0.56, 0.08, 0.54);
  };

  landscape.setSeason(currentSeason);
  terrain.setSeason(currentSeason);
  terrain.setSnowCover(snowCover);
  buildings.setSnowCover(snowCover);
  terrain.setWetness(rainWetness);
  landscape.setWetness(rainWetness);

  let lastNightFactor = 0;
  let uiForNight: { setNightFactor: (nightFactor: number) => void } | null = null;
  const applyAtmosphere = (): number => {
    const { windowGlow, nightFactor, fogColor, fogDensity } = lighting.setAtmosphere(
      currentHour,
      currentSeason,
      currentWeather
    );
    lastNightFactor = nightFactor;
    lastWindowGlow = windowGlow;
    const dayEnv = currentWeather.isSunny ? 0.24 : 0.52;
    scene.environmentIntensity = THREE.MathUtils.lerp(dayEnv, 0.16, nightFactor);
    buildings.setWindowGlow(windowGlow);
    buildings.setWindowOccupancy(
      computeWindowOccupancy(currentHour, windowLightsMode, christmasMode)
    );
    buildings.setNightFactor(nightFactor);
    terrain.setNightFactor(nightFactor);
    landscape.setAtmosphere(
      nightFactor,
      fogColor,
      fogDensity,
      currentWeather.cloudCover,
      currentWeather.fogBoost
    );
    renderer.shadowMap.needsUpdate = true;
    uiForNight?.setNightFactor(nightFactor);
    return nightFactor;
  };
  applyAtmosphere();

  const millWingPois: PoiData[] = [
    {
      id: 'coopers',
      title: 'Coopers',
      subtitle: 'South Mill Wing · Dunkirk Mills',
      description:
        'South end of Dunkirk Mill, originally built by John & Joseph Cooper, featuring tall twin five-storey Cotswold stone gables and the small hipped south extension.',
      x: 6.0,
      y: 22.8,
      z: -57.1,
      camOffset: [-34, 18, 44],
    },
    {
      id: 'middlemoor',
      title: 'Middlemoor',
      subtitle: 'Central Mill Range · Dunkirk Mills',
      description:
        'Central five-storey Cotswold stone range directly below the tall octagonal stone chimney, named after early clothier Richard Middlemore.',
      x: -8.6,
      y: 22.8,
      z: -81.1,
      camOffset: [-48, 22, 34],
    },
    {
      id: 'avening',
      title: 'Avening',
      subtitle: 'Between Middlemoor & Playnes · Dunkirk Mills',
      description:
        'Historic mill section between Playnes and Middlemoor, accessed through the same front doorway as Middlemoor Mill.',
      x: -16.4,
      y: 22.8,
      z: -95.0,
      camOffset: [-50, 22, 28],
    },
    {
      id: 'playnes',
      title: 'Playnes',
      subtitle: 'North-Front Mill Range · Dunkirk Mills',
      description:
        'Front Cotswold stone range extending north beyond the projecting courtyard block and main chimney, built by the Playne family in 1818.',
      x: -24.2,
      y: 22.8,
      z: -109.0,
      camOffset: [-52, 24, 24],
    },
    {
      id: 'walkers',
      title: 'Walkers',
      subtitle: 'North-East Red-Brick Wing · Dunkirk Mills',
      description:
        'Victorian red-brick north-east wing and tall square brick chimney around the north corner, formerly W. Walker & Sons hosiery mill.',
      x: -17.5,
      y: 20.6,
      z: -136.3,
      camOffset: [-42, 16, 4],
    },
  ];

  const displayPois: PoiData[] = [
    ...millWingPois,
    ...site.pois
      .filter((p) => p.id !== 'dunkirk-mill')
      .map((p) =>
        p.id === 'mill-museum' ? { ...p, x: -17.6, y: 10.6, z: -129.0 } : p
      ),
    {
      id: 'visitor-car-park',
      title: 'Visitor Car Park',
      subtitle: 'North Site Entrance · Dunkirk Mills',
      description:
        'Parking area at the northern end of the Dunkirk Mills site beside the tennis court and north access drive.',
      x: -76.0,
      y: 5.0,
      z: -182.0,
      camOffset: [-16, 22, 34],
    },
    {
      id: 'south-entrance',
      title: 'South Entrance',
      subtitle: 'A46 Southern Access · Dunkirk Mills',
      description:
        'Southern driveway entrance off the A46, leading past the Mill Pond toward Coopers and Middlemoor Mills. Turn left for Nailsworth (0.6 miles) and Bath.',
      x: -39.6,
      y: 4.5,
      z: -11.1,
      camOffset: [-38, 17, 7],
    },
    {
      id: 'north-entrance',
      title: 'North Entrance',
      subtitle: 'A46 Northern Access · Dunkirk Mills',
      description:
        'Northern driveway entrance off the A46 leading down past the tennis court to the Visitor Car Park. Turn right for Stroud (3.6 miles) and M5.',
      x: -101.6,
      y: 4.5,
      z: -119.2,
      camOffset: [-36, 17, 10],
    },
    {
      id: 'path-to-nailsworth',
      title: 'Path to Nailsworth',
      subtitle: 'Tunnel Entrance & Footpath · Walkers Courtyard',
      description:
        'Historic stone tunnel portal and footpath at the top of the gravel track beside the Engine House, leading toward Nailsworth. Access from footpath to Mill Museum.',
      x: -27.0,
      y: 5.2,
      z: -152.7,
      camOffset: [-28, 14, 24],
    },
  ];

  interface TourStop {
    poiId: string;
    labelOverride?: string;
    pos: THREE.Vector3;
    target: THREE.Vector3;
  }
  const TOUR_STOPS: TourStop[] = [
    {
      poiId: 'south-entrance',
      pos: new THREE.Vector3(-78.0, 22.0, -4.0),
      target: new THREE.Vector3(-39.6, 4.5, -11.1),
    },
    {
      poiId: 'north-entrance',
      pos: new THREE.Vector3(-117.5, 14.5, -116.5),
      target: new THREE.Vector3(-101.6, 4.5, -119.2),
    },
    {
      poiId: 'visitor-car-park',
      pos: new THREE.Vector3(-106.0, 24.0, -148.0),
      target: new THREE.Vector3(-76.0, 5.0, -182.0),
    },
    {
      poiId: 'path-to-nailsworth',
      pos: new THREE.Vector3(-56.0, 19.0, -132.0),
      target: new THREE.Vector3(-27.0, 5.6, -152.7),
    },
    {
      poiId: 'walkers',
      labelOverride: 'Walkers Mill',
      pos: new THREE.Vector3(-56.0, 22.0, -144.0),
      target: new THREE.Vector3(-25.0, 8.0, -139.5),
    },
    {
      poiId: 'playnes',
      labelOverride: 'Playnes Mill',
      pos: new THREE.Vector3(-64.0, 22.0, -106.0),
      target: new THREE.Vector3(-26.5, 8.0, -109.5),
    },
    {
      poiId: 'avening',
      labelOverride: 'Avening Mill',
      pos: new THREE.Vector3(-46.0, 17.5, -92.0),
      target: new THREE.Vector3(-15.0, 7.0, -86.0),
    },
    {
      poiId: 'middlemoor',
      labelOverride: 'Middlemoor Mill',
      pos: new THREE.Vector3(-39.0, 15.0, -80.5),
      target: new THREE.Vector3(-14.5, 6.2, -82.2),
    },
    {
      poiId: 'coopers',
      labelOverride: 'Coopers Mill',
      pos: new THREE.Vector3(-25.5, 15.0, -57.5),
      target: new THREE.Vector3(-1.0, 6.2, -60.5),
    },
  ];
  const tourMode = {
    active: initialPreset.id === 'tour',
    stopIdx: 0,
    phase: 'pause' as 'move' | 'pause',
    t: 0,
    moveDuration: 3.4,
    pauseDuration: 1.5,
    shownPoiIdx: -1,
  };

  // Smooth camera flight state
  interface FlightState {
    active: boolean;
    t: number;
    duration: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
  }

  const flight: FlightState = {
    active: false,
    t: 0,
    duration: 1.15,
    fromPos: new THREE.Vector3(),
    toPos: new THREE.Vector3(),
    fromTarget: new THREE.Vector3(),
    toTarget: new THREE.Vector3(),
  };

  const pondY = site.pond.waterY;
  const swanCamY = Math.max(pondY + 2.3, terrain.sampleY(110, 130) + 2.3);
  const swanTargetY = Math.max(pondY + 3.2, terrain.sampleY(62, 54) + 1.5);
  const sheepCamY1 = terrain.sampleY(-153, 35) + 3.2;
  const sheepCamY2 = terrain.sampleY(-151, 32) + 3.2;
  const sheepTargetY = terrain.sampleY(-116, 4) + 2.5;

  const swanLingerStartPos = new THREE.Vector3(112, swanCamY, 129);
  const swanLingerEndPos = new THREE.Vector3(108, swanCamY, 131);
  const swanLingerStartTarget = new THREE.Vector3(62, swanTargetY, 54);
  const swanLingerEndTarget = new THREE.Vector3(60, swanTargetY, 52);

  const sheepLingerStartPos = new THREE.Vector3(-153, sheepCamY1, 35);
  const sheepLingerEndPos = new THREE.Vector3(-151, sheepCamY2, 32);
  const sheepLingerStartTarget = new THREE.Vector3(-116, sheepTargetY, 4);
  const sheepLingerEndTarget = new THREE.Vector3(-114, sheepTargetY, 2);

  const panOutPos = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-98, 42, -166),
    new THREE.Vector3(-148, 88, 30),
    new THREE.Vector3(18, 48, 178),
    new THREE.Vector3(148, 26, 162),
    swanLingerStartPos.clone(),
  ]);
  const panOutTarget = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-18, 12, -88),
    new THREE.Vector3(-12, 10, -48),
    new THREE.Vector3(32, 9, 8),
    new THREE.Vector3(72, 7, 52),
    swanLingerStartTarget.clone(),
  ]);

  const panToSheepPos = new THREE.CatmullRomCurve3([
    swanLingerEndPos.clone(),
    new THREE.Vector3(20, 44, 172),
    new THREE.Vector3(-92, 52, 112),
    sheepLingerStartPos.clone(),
  ]);
  const panToSheepTarget = new THREE.CatmullRomCurve3([
    swanLingerEndTarget.clone(),
    new THREE.Vector3(12, 12, 24),
    new THREE.Vector3(-85, 18, 16),
    sheepLingerStartTarget.clone(),
  ]);

  const panToNwPos = new THREE.CatmullRomCurve3([
    sheepLingerEndPos.clone(),
    new THREE.Vector3(-146, 64, -58),
    new THREE.Vector3(-98, 42, -166),
  ]);
  const panToNwTarget = new THREE.CatmullRomCurve3([
    sheepLingerEndTarget.clone(),
    new THREE.Vector3(-42, 14, -64),
    new THREE.Vector3(-18, 12, -88),
  ]);

  type PanPhase = 'outbound' | 'linger_swans' | 'return_to_sheep' | 'linger_sheep' | 'return_to_nw';
  const panMode = {
    active: initialPreset.id === 'pan',
    phase: 'outbound' as PanPhase,
    t: 0,
  };
  const panPhaseDurations: Record<PanPhase, number> = {
    outbound: 26,
    linger_swans: 4.5,
    return_to_sheep: 16,
    linger_sheep: 4.5,
    return_to_nw: 14,
  };
  const panNextPhase: Record<PanPhase, PanPhase> = {
    outbound: 'linger_swans',
    linger_swans: 'return_to_sheep',
    return_to_sheep: 'linger_sheep',
    linger_sheep: 'return_to_nw',
    return_to_nw: 'outbound',
  };
  const panPosTmp = new THREE.Vector3();
  const panTargetTmp = new THREE.Vector3();

  // Mill & Gardens frontage sweep: 60° left <-> 60° right facing the mill frontage
  const frontPanTarget = new THREE.Vector3(-18, 12, -88);
  const frontCenterAngle = 1.0773 + Math.PI / 2;
  const frontRadius = 99.59;
  const frontY = 39.6;
  const frontPanMode = {
    active: initialPreset.id === 'mill-gardens',
    t: 0.5,
    dir: 1 as 1 | -1,
    legDuration: 36,
    pauseLeft: 0,
    pauseDuration: 0.4,
  };

  const flyTo = (pos: [number, number, number], target: [number, number, number], duration = 1.15) => {
    flight.fromPos.copy(camera.position);
    flight.toPos.set(...pos);
    flight.fromTarget.copy(controls.target);
    flight.toTarget.set(...target);
    flight.t = 0;
    flight.duration = duration;
    flight.active = true;
  };

  let uiRef: ReturnType<typeof createUI> | null = null;
  const selectPresetCamera = (preset: CameraPreset) => {
    activePresetId = preset.id;
    if (autoOrbitMode === 'off' && preset.id !== 'top-down') {
      autoOrbitMode = 'slow';
      uiRef?.setAutoOrbitMode('slow');
    }
    const orbitEnabled = autoOrbitMode !== 'off';
    if (preset.id !== 'tour') {
      tourMode.active = false;
      tourMode.shownPoiIdx = -1;
      document.body.classList.remove('tour-active');
      uiRef?.setTourPoi(null);
    }
    if (preset.id === 'tour') {
      panMode.active = false;
      frontPanMode.active = false;
      controls.autoRotate = false;
      const wasActive = tourMode.active;
      tourMode.active = true;
      tourMode.stopIdx = wasActive ? (tourMode.stopIdx + 1) % TOUR_STOPS.length : 0;
      tourMode.phase = 'pause';
      tourMode.t = 0;
      tourMode.shownPoiIdx = -1;
      document.body.classList.add('tour-active');
      uiRef?.setTourPoi(null);
      uiRef?.setPanelCollapsed(true);
      const stop = TOUR_STOPS[tourMode.stopIdx];
      flyTo(
        wasActive ? [stop.pos.x, stop.pos.y, stop.pos.z] : preset.position,
        wasActive ? [stop.target.x, stop.target.y, stop.target.z] : preset.target,
        wasActive ? 0.85 : 1.25
      );
      return;
    }
    if (preset.id === 'pan') {
      frontPanMode.active = false;
      panMode.active = orbitEnabled;
      panMode.phase = 'outbound';
      panMode.t = 0;
      controls.autoRotate = false;
      flyTo(preset.position, preset.target, 1.35);
      return;
    }
    if (preset.id === 'mill-gardens') {
      panMode.active = false;
      frontPanMode.active = orbitEnabled;
      frontPanMode.t = 0.5;
      frontPanMode.dir = 1;
      frontPanMode.pauseLeft = 0;
      controls.autoRotate = false;
      flyTo(preset.position, preset.target, 1.15);
      return;
    }
    panMode.active = false;
    frontPanMode.active = false;
    controls.autoRotate = orbitEnabled;
    if (orbitEnabled) {
      controls.autoRotateSpeed = getAutoRotateSpeed();
    }
    if (preset.id === 'overview' || preset.id === 'mill-gardens' || preset.id === 'top-down') {
      const curDx = camera.position.x - controls.target.x;
      const curDz = camera.position.z - controls.target.z;
      const curHoriz = Math.hypot(curDx, curDz);
      if (curHoriz > 4.0) {
        const presetHoriz = Math.hypot(
          preset.position[0] - preset.target[0],
          preset.position[2] - preset.target[2]
        );
        const destX = preset.target[0] + (curDx / curHoriz) * presetHoriz;
        const destZ = preset.target[2] + (curDz / curHoriz) * presetHoriz;
        const minDestY = terrain.sampleY(destX, destZ) + 6.0;
        const destY = Math.max(preset.position[1], minDestY);
        flyTo([destX, destY, destZ], preset.target);
        return;
      }
    }
    flyTo(preset.position, preset.target);
  };

  const setChristmasMode = (enabled: boolean) => {
    christmasMode = enabled;
    buildings.setChristmasMode(enabled);
    landscape.setChristmasMode(enabled);
    if (enabled) {
      currentSeason = 'winter';
      currentHour = 21.5;
      currentWeather = {
        ...PRESET_WEATHERS.snow,
        precipIntensity: 1.0,
        windSpeedKmh: 16,
        fogBoost: 0.48,
        label: 'Heavy Christmas Snow',
        isLiveNow: false,
      };
      landscape.setSeason('winter');
      terrain.setSeason('winter');
      applyAtmosphere();
      ui.syncState(currentHour, currentSeason, currentWeather, 'Christmas · Heavy Snow Night');
    } else {
      if (currentWeather.label.includes('Christmas Snow')) {
        currentWeather = { ...DEFAULT_WEATHER };
      }
      applyAtmosphere();
      ui.syncState(currentHour, currentSeason, currentWeather);
    }
    pushCastState();
  };

  let ui!: ReturnType<typeof createUI>;

  const activateLiveNow = async () => {
    savedManualState = {
      hour: currentHour,
      season: currentSeason,
      weather: { ...currentWeather, isLiveNow: false },
    };
    christmasMode = false;
    buildings.setChristmasMode(false);
    landscape.setChristmasMode(false);
    ui.setChristmasActive(false);

    const live = await fetchLiveWeatherAtDunkirk();
    currentHour = live.hour;
    currentSeason = live.season;
    currentWeather = live.weather;
    landscape.setSeason(currentSeason);
    terrain.setSeason(currentSeason);
    applyAtmosphere();
    const sLabel = currentSeason.charAt(0).toUpperCase() + currentSeason.slice(1);
    ui.syncState(
      currentHour,
      currentSeason,
      currentWeather,
      `Live · ${live.timeStr} UK · ${sLabel} · ${currentWeather.label}`
    );
    pushCastState();
  };

  ui = createUI(
    uiRoot,
    metadata,
    PRESETS,
    displayPois,
    {
      onTimeChange: (hour) => {
        currentHour = hour;
        currentWeather = { ...currentWeather, isLiveNow: false };
        const nightFactor = applyAtmosphere();
        if (currentWeather.isSunny && nightFactor > 0.35) {
          currentWeather = currentWeather.isSnow
            ? { ...PRESET_WEATHERS.snow, isLiveNow: false }
            : { ...PRESET_WEATHERS.clear, isLiveNow: false };
          applyAtmosphere();
          ui.syncState(currentHour, currentSeason, currentWeather);
        }
        pushCastState();
      },
      onSeasonChange: (season) => {
        currentSeason = season;
        if (season !== 'winter') {
          if (christmasMode) {
            christmasMode = false;
            buildings.setChristmasMode(false);
            landscape.setChristmasMode(false);
            ui.setChristmasActive(false);
          }
          if (currentWeather.isSnow) {
            currentWeather = currentWeather.isSunny
              ? { ...PRESET_WEATHERS.sun, isLiveNow: false }
              : { ...PRESET_WEATHERS.clear, isLiveNow: false };
          } else {
            currentWeather = { ...currentWeather, isLiveNow: false };
          }
        } else {
          currentWeather = { ...currentWeather, isLiveNow: false };
        }
        landscape.setSeason(season);
        terrain.setSeason(season);
        applyAtmosphere();
        ui.syncState(currentHour, currentSeason, currentWeather);
        pushCastState();
      },
      onWeatherPreset: (presetKey) => {
        if (presetKey === 'sun') {
          if (christmasMode) {
            christmasMode = false;
            buildings.setChristmasMode(false);
            landscape.setChristmasMode(false);
            ui.setChristmasActive(false);
          }
          if (currentWeather.isSnow && currentWeather.isSunny) {
            currentWeather = { ...PRESET_WEATHERS.snow, isLiveNow: false };
          } else if (currentWeather.isSnow) {
            currentWeather = makeSunnySnowWeather();
            currentSeason = 'winter';
            if (currentHour < 8.0 || currentHour > 16.25) currentHour = 13.5;
          } else {
            currentWeather = { ...PRESET_WEATHERS.sun, isLiveNow: false };
            if (currentHour < 8.0 || currentHour > 16.25) currentHour = 13.5;
          }
        } else if (presetKey === 'snow') {
          if (currentSeason !== 'winter') {
            currentSeason = 'winter';
            landscape.setSeason('winter');
            terrain.setSeason('winter');
          }
          if (currentWeather.isSunny && currentWeather.isSnow) {
            currentWeather = { ...PRESET_WEATHERS.sun, isLiveNow: false };
          } else if (currentWeather.isSunny) {
            currentWeather = makeSunnySnowWeather();
          } else {
            currentWeather = { ...PRESET_WEATHERS.snow, isLiveNow: false };
          }
        } else {
          currentWeather = { ...PRESET_WEATHERS[presetKey], isLiveNow: false };
        }
        applyAtmosphere();
        ui.syncState(currentHour, currentSeason, currentWeather);
        pushCastState();
      },
      onNowToggle: async (enabled) => {
        if (!enabled) {
          if (savedManualState) {
            currentHour = savedManualState.hour;
            currentSeason = savedManualState.season;
            currentWeather = { ...savedManualState.weather, isLiveNow: false };
            savedManualState = null;
          } else {
            currentWeather = { ...currentWeather, isLiveNow: false };
          }
          landscape.setSeason(currentSeason);
          terrain.setSeason(currentSeason);
          applyAtmosphere();
          ui.syncState(currentHour, currentSeason, currentWeather);
          pushCastState();
          return;
        }
        await activateLiveNow();
      },
      onFetchClockWeather: async () => {
        const live = await fetchLiveWeatherAtDunkirk();
        uiRef?.syncClockWeather(live.weather);
      },
      onChristmasToggle: (enabled) => setChristmasMode(enabled),
      onPresetSelect: (preset) => {
        selectPresetCamera(preset);
        pushCastState();
      },
      getCameraPose: () => ({
        pos: [
          Number(camera.position.x.toFixed(2)),
          Number(camera.position.y.toFixed(2)),
          Number(camera.position.z.toFixed(2)),
        ],
        target: [
          Number(controls.target.x.toFixed(2)),
          Number(controls.target.y.toFixed(2)),
          Number(controls.target.z.toFixed(2)),
        ],
        hour: currentHour,
        season: currentSeason,
        weather: { ...currentWeather, isLiveNow: false },
        windowLights: windowLightsMode,
        christmas: christmasMode,
      }),
      onMemApply: (pose) => {
        activePresetId = 'mem';
        tourMode.active = false;
        tourMode.shownPoiIdx = -1;
        document.body.classList.remove('tour-active');
        uiRef?.setTourPoi(null);
        panMode.active = false;
        frontPanMode.active = false;
        controls.autoRotate = false;
        if (pose) {
          flyTo(pose.pos, pose.target, 1.0);
          if (typeof pose.hour === 'number') currentHour = pose.hour;
          if (pose.season && pose.season !== currentSeason) {
            currentSeason = pose.season;
            landscape.setSeason(currentSeason);
            terrain.setSeason(currentSeason);
          }
          if (pose.weather) {
            currentWeather = { ...pose.weather, isLiveNow: false };
          }
          if (pose.windowLights) {
            windowLightsMode = pose.windowLights;
          }
          if (typeof pose.christmas === 'boolean' && pose.christmas !== christmasMode) {
            setChristmasMode(pose.christmas);
            uiRef?.setChristmasActive(pose.christmas);
          }
          applyAtmosphere();
          uiRef?.syncState(currentHour, currentSeason, currentWeather);
        } else {
          flight.active = false;
        }
        pushCastState();
      },
      onPoiSelect: (poi: PoiData) => {
        const dest: [number, number, number] = [
          poi.x + poi.camOffset[0],
          poi.y + poi.camOffset[1],
          poi.z + poi.camOffset[2],
        ];
        flyTo(dest, [poi.x, poi.y - 2.0, poi.z], 1.1);
      },
      onToggleTrees: (visible) => landscape.setTreesVisible(visible),
      onToggleAutoOrbit: (mode) => {
        autoOrbitMode = mode;
        const enabled = mode !== 'off';
        if (!enabled) {
          panMode.active = false;
          frontPanMode.active = false;
          tourMode.active = false;
          controls.autoRotate = false;
        } else if (activePresetId === 'tour') {
          tourMode.active = true;
          panMode.active = false;
          frontPanMode.active = false;
          controls.autoRotate = false;
        } else if (activePresetId === 'pan') {
          panMode.active = true;
          frontPanMode.active = false;
          controls.autoRotate = false;
        } else if (activePresetId === 'mill-gardens') {
          frontPanMode.active = true;
          panMode.active = false;
          controls.autoRotate = false;
        } else {
          controls.autoRotate = true;
          controls.autoRotateSpeed = getAutoRotateSpeed();
        }
      },
      onToggleClearView: (enabled) => landscape.setClearViewEnabled(enabled),
      onToggleFastMode: (fast) => {
        fastQualityMode = fast;
        lighting.setShadowQuality(fast ? 1024 : 2048);
        landscape.setFastMode(fast);
        syncRendererSize(true);
        renderer.shadowMap.needsUpdate = true;
      },
      onWindowLightsChange: (mode) => {
        windowLightsMode = mode;
        buildings.setWindowOccupancy(
          computeWindowOccupancy(currentHour, windowLightsMode, christmasMode)
        );
        pushCastState();
      },
      getCastUrl: () => {
        const u = new URL(window.location.href);
        u.searchParams.set('cast', '1');
        u.searchParams.set('preset', activePresetId);
        u.searchParams.set('hour', currentHour.toFixed(2));
        u.searchParams.set('season', currentSeason);
        u.searchParams.set('xmas', christmasMode ? '1' : '0');
        const wk =
          currentWeather.isSunny && currentWeather.isSnow
            ? 'sunny-snow'
            : currentWeather.isSnow
            ? 'snow'
            : currentWeather.isSunny
            ? 'sun'
            : currentWeather.condition === 'fog'
            ? 'mist'
            : currentWeather.condition === 'rain' ||
              currentWeather.condition === 'heavy_rain' ||
              currentWeather.condition === 'storm'
            ? 'rain'
            : 'clear';
        u.searchParams.set('weather', wk);
        return u.toString();
      },
      onCastActiveChange: (active, send) => {
        castSender = active ? send ?? null : null;
        if (active && send) pushCastState();
      },
    },
    {
      presetId: initialPreset.id,
      hour: currentHour,
      season: currentSeason,
      autoOrbit: autoOrbitMode,
      fastMode: fastQualityMode,
      weather: currentWeather,
      christmasAvailable: christmasAvailable || (isCastTv && christmasMode),
      defaultMemPoses: [
        {
          label: 'Swans',
          pos: [112, 6.62, 129],
          target: [62, 7.52, 54],
          season: 'summer',
          hour: 14.5,
          weather: { ...PRESET_WEATHERS.sun },
          windowLights: 'few',
          christmas: false,
        },
        {
          pos: [-86.76, 35.56, -148.86],
          target: [-25.31, 10.59, -133.65],
          season: 'winter',
          hour: 16.5,
          weather: { ...PRESET_WEATHERS.snow },
          windowLights: 'many',
          christmas: false,
        },
        {
          pos: [-152.99, 32.78, 35],
          target: [-115.99, 23.42, 4],
          season: 'spring',
          hour: 9.5,
          weather: { ...PRESET_WEATHERS.sun },
          windowLights: 'some',
          christmas: false,
        },
        {
          pos: [-61.65, 61.04, 44.81],
          target: [-42.66, 40.8, -9.64],
          season: 'spring',
          hour: 12.5,
          weather: { ...PRESET_WEATHERS.sun },
          windowLights: 'few',
          christmas: false,
        },
        {
          pos: [50.41, 61.75, -72.63],
          target: [-23.54, 9.9, -123.26],
          season: 'autumn',
          hour: 7,
          weather: { ...PRESET_WEATHERS.rain },
          windowLights: 'some',
          christmas: false,
        },
        {
          pos: [-151.51, 68.66, -163.36],
          target: [-47.61, 29.17, -70.97],
          season: 'spring',
          hour: 17.5,
          weather: { ...PRESET_WEATHERS.rain },
          windowLights: 'many',
          christmas: false,
        },
      ],
    }
  );
  uiRef = ui;
  uiForNight = ui;
  ui.setNightFactor(lastNightFactor);

  // Default Christmas mode 24 – 28 Dec (or when previewing with ?xmas=1)
  if (!isCastTv && (xmasPreview || isChristmasDefaultOn())) {
    setChristmasMode(true);
    ui.setChristmasActive(true);
  }

  // Auto-activate Now (Live) mode when launched with ?live=1 (e.g. from Weather Dashboard)
  if (!isCastTv && urlParams.get('live') === '1') {
    void activateLiveNow();
  }

  // Re-check the Christmas window every 10 minutes so long-running screens update on 18 Dec / 2 Jan
  window.setInterval(() => {
    if (isCastTv) return;
    const nowAvailable = xmasPreview || isChristmasSeason();
    if (nowAvailable === christmasAvailable) return;
    christmasAvailable = nowAvailable;
    ui.setChristmasAvailable(nowAvailable);
    if (!nowAvailable && christmasMode) {
      setChristmasMode(false);
      ui.setChristmasActive(false);
    }
  }, 600_000);

  if (isCastTv) {
    const applyRemoteState = (raw: string) => {
      try {
        const data = JSON.parse(raw) as {
          presetId?: string;
          hour?: number;
          season?: Season;
          weather?: WeatherState;
          christmasMode?: boolean;
        };
        if (typeof data.hour === 'number') currentHour = data.hour;
        if (data.season) {
          currentSeason = data.season;
          landscape.setSeason(currentSeason);
          terrain.setSeason(currentSeason);
        }
        if (typeof data.christmasMode === 'boolean') {
          christmasMode = data.christmasMode;
          buildings.setChristmasMode(christmasMode);
          landscape.setChristmasMode(christmasMode);
          ui.setChristmasActive(christmasMode);
        }
        if (data.weather) currentWeather = data.weather;
        applyAtmosphere();
        if (data.presetId && data.presetId !== activePresetId) {
          const p = PRESETS.find((item) => item.id === data.presetId);
          if (p) selectPresetCamera(p);
        }
      } catch {
        // Ignore malformed cast payload
      }
    };

    castRemoteHandler = applyRemoteState;
    const queued = (window as unknown as { __pendingCastMessages?: string[] }).__pendingCastMessages;
    if (queued && queued.length > 0) {
      for (const raw of queued.splice(0, queued.length)) {
        applyRemoteState(raw);
      }
    }
    if (pendingCastPayload) {
      applyRemoteState(pendingCastPayload);
      pendingCastPayload = null;
    }

    interface ReceiverConn {
      onmessage: ((ev: { data: string }) => void) | null;
    }
    const presentation = (
      navigator as unknown as {
        presentation?: {
          receiver?: {
            connectionList: Promise<{
              connections: ReceiverConn[];
              onconnectionavailable: ((ev: { connection: ReceiverConn }) => void) | null;
            }>;
          };
        };
      }
    ).presentation;
    const wireReceiverConn = (conn: ReceiverConn) => {
      conn.onmessage = (ev) => applyRemoteState(ev.data);
    };
    presentation?.receiver?.connectionList
      .then((list) => {
        list.connections.forEach(wireReceiverConn);
        list.onconnectionavailable = (ev) => wireReceiverConn(ev.connection);
      })
      .catch(() => undefined);
  }

  // Pre-upload all textures & compile shaders before revealing the scene (prevents black un-uploaded textures on mobile GPUs)
  const seenTex = new Set<THREE.Texture>();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const disableSrgbMipmaps = isLegacyAndroid || !renderer.capabilities.isWebGL2;
  scene.traverse((obj) => {
    const mat = (obj as THREE.Mesh).material;
    const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      for (const tex of [std.map, std.normalMap, std.bumpMap, std.roughnessMap, std.emissiveMap]) {
        if (tex && !seenTex.has(tex)) {
          seenTex.add(tex);
          tex.anisotropy = Math.min(tex.anisotropy || 1, maxAniso);
          if (disableSrgbMipmaps && tex.colorSpace === THREE.SRGBColorSpace && tex.generateMipmaps) {
            tex.generateMipmaps = false;
            tex.minFilter = THREE.LinearFilter;
            tex.needsUpdate = true;
          }
          renderer.initTexture(tex);
        }
      }
    }
  });
  renderer.compile(scene, camera);

  ui.setLoadingProgress(100, 'Ready');
  setTimeout(() => ui.hideLoading(), 220);

  controls.addEventListener('start', () => {
    flight.active = false;
    ui.hideHint();
  });

  // Cancel Pan only on intentional drag or wheel zoom, not simple screen clicks/taps
  let panDownX = 0;
  let panDownY = 0;
  renderer.domElement.addEventListener('pointerdown', (e) => {
    panDownX = e.clientX;
    panDownY = e.clientY;
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    if ((panMode.active || frontPanMode.active || tourMode.active) && e.buttons !== 0 && Math.hypot(e.clientX - panDownX, e.clientY - panDownY) > 6) {
      panMode.active = false;
      frontPanMode.active = false;
      if (tourMode.active) {
        tourMode.active = false;
        document.body.classList.remove('tour-active');
        ui.setTourPoi(null);
      }
    }
  });
  renderer.domElement.addEventListener(
    'wheel',
    () => {
      if (panMode.active) panMode.active = false;
      if (frontPanMode.active) frontPanMode.active = false;
      if (tourMode.active) {
        tourMode.active = false;
        document.body.classList.remove('tour-active');
        ui.setTourPoi(null);
      }
    },
    { passive: true }
  );

  window.addEventListener('resize', () => syncRendererSize());
  document.addEventListener('fullscreenchange', () => {
    syncRendererSize(true);
    setTimeout(() => syncRendererSize(true), 120);
  });
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => syncRendererSize()).observe(appRoot);
  }

  const clock = new THREE.Clock();
  const halfW = metadata.widthM * 0.5 - 10;
  const halfD = metadata.depthM * 0.5 - 10;

  let lastCastRenderMs = 0;
  let shadowAccum = 0;
  let rafId: number | null = null;
  const animate = (nowMs = 0) => {
    if (document.visibilityState === 'hidden') {
      rafId = null;
      return;
    }
    rafId = requestAnimationFrame(animate);
    syncRendererSize();
    if (castPerfMode && nowMs - lastCastRenderMs < 32) return;
    lastCastRenderMs = nowMs;
    const dt = Math.min(Math.max(clock.getDelta(), 0), 0.05);
    const elapsed = clock.elapsedTime;
    shadowAccum += dt;
    if (shadowAccum >= 0.085) {
      shadowAccum = 0;
      renderer.shadowMap.needsUpdate = true;
    }

    if (flight.active) {
      flight.t = Math.min(1, flight.t + dt / flight.duration);
      const s =
        flight.t < 0.5
          ? 4 * flight.t * flight.t * flight.t
          : 1 - Math.pow(-2 * flight.t + 2, 3) / 2;
      camera.position.lerpVectors(flight.fromPos, flight.toPos, s);
      controls.target.lerpVectors(flight.fromTarget, flight.toTarget, s);
      if (flight.t >= 1) flight.active = false;
    } else if (panMode.active) {
      panMode.t += (dt * getOrbitSpeedScale()) / panPhaseDurations[panMode.phase];
      while (panMode.t >= 1) {
        panMode.t -= 1;
        panMode.phase = panNextPhase[panMode.phase];
      }
      const t = panMode.t;
      const s = t * t * (3 - 2 * t);
      const u = s * 0.55 + t * 0.45;
      if (panMode.phase === 'outbound') {
        panOutPos.getPoint(u, panPosTmp);
        panOutTarget.getPoint(u, panTargetTmp);
      } else if (panMode.phase === 'linger_swans') {
        panPosTmp.lerpVectors(swanLingerStartPos, swanLingerEndPos, s);
        panTargetTmp.lerpVectors(swanLingerStartTarget, swanLingerEndTarget, s);
      } else if (panMode.phase === 'return_to_sheep') {
        panToSheepPos.getPoint(u, panPosTmp);
        panToSheepTarget.getPoint(u, panTargetTmp);
      } else if (panMode.phase === 'linger_sheep') {
        panPosTmp.lerpVectors(sheepLingerStartPos, sheepLingerEndPos, s);
        panTargetTmp.lerpVectors(sheepLingerStartTarget, sheepLingerEndTarget, s);
      } else {
        panToNwPos.getPoint(u, panPosTmp);
        panToNwTarget.getPoint(u, panTargetTmp);
      }
      camera.position.copy(panPosTmp);
      controls.target.copy(panTargetTmp);
    } else if (frontPanMode.active) {
      if (frontPanMode.pauseLeft > 0) {
        frontPanMode.pauseLeft = Math.max(0, frontPanMode.pauseLeft - dt);
      } else {
        frontPanMode.t += ((dt * getOrbitSpeedScale()) / frontPanMode.legDuration) * frontPanMode.dir;
        if (frontPanMode.t >= 1) {
          frontPanMode.t = 1;
          frontPanMode.dir = -1;
          frontPanMode.pauseLeft = frontPanMode.pauseDuration;
        } else if (frontPanMode.t <= 0) {
          frontPanMode.t = 0;
          frontPanMode.dir = 1;
          frontPanMode.pauseLeft = frontPanMode.pauseDuration;
        }
      }
      const t = frontPanMode.t;
      // Cosine ease: slows smoothly to zero at both endpoints without a long flat plateau
      const u = 0.5 - 0.5 * Math.cos(Math.PI * t);
      const angle = frontCenterAngle + Math.PI / 3 - u * ((2 * Math.PI) / 3);
      camera.position.set(
        frontPanTarget.x + Math.cos(angle) * frontRadius,
        frontY,
        frontPanTarget.z + Math.sin(angle) * frontRadius
      );
      controls.target.copy(frontPanTarget);
    } else if (tourMode.active) {
      const stop = TOUR_STOPS[tourMode.stopIdx];
      if (tourMode.phase === 'pause') {
        if (tourMode.shownPoiIdx !== tourMode.stopIdx) {
          tourMode.shownPoiIdx = tourMode.stopIdx;
          const basePoi = displayPois.find((p) => p.id === stop.poiId);
          if (basePoi) {
            ui.setTourPoi(stop.labelOverride ? { ...basePoi, title: stop.labelOverride } : basePoi);
          }
        }
        camera.position.copy(stop.pos);
        controls.target.copy(stop.target);
        tourMode.t += dt;
        if (tourMode.t >= tourMode.pauseDuration) {
          tourMode.phase = 'move';
          tourMode.t = 0;
          ui.setTourPoi(null);
        }
      } else {
        const nextIdx = (tourMode.stopIdx + 1) % TOUR_STOPS.length;
        const nextStop = TOUR_STOPS[nextIdx];
        const speedScale = Math.max(0.45, getOrbitSpeedScale());
        tourMode.t = Math.min(1, tourMode.t + (dt * speedScale) / tourMode.moveDuration);
        const t = tourMode.t;
        const u = t * t * t * (t * (t * 6 - 15) + 10);
        camera.position.lerpVectors(stop.pos, nextStop.pos, u);
        controls.target.lerpVectors(stop.target, nextStop.target, u);
        if (t >= 0.78 && tourMode.shownPoiIdx !== nextIdx) {
          tourMode.shownPoiIdx = nextIdx;
          const nextPoi = displayPois.find((p) => p.id === nextStop.poiId);
          if (nextPoi) {
            ui.setTourPoi(
              nextStop.labelOverride ? { ...nextPoi, title: nextStop.labelOverride } : nextPoi
            );
          }
        }
        if (tourMode.t >= 1) {
          tourMode.stopIdx = nextIdx;
          tourMode.phase = 'pause';
          tourMode.t = 0;
        }
      }
    }

    if (controls.autoRotate) {
      controls.autoRotateSpeed = getAutoRotateSpeed();
    }
    controls.update(dt);

    controls.target.x = THREE.MathUtils.clamp(controls.target.x, -halfW, halfW);
    controls.target.z = THREE.MathUtils.clamp(controls.target.z, -halfD, halfD);
    const groundAtTarget = terrain.sampleY(controls.target.x, controls.target.z);
    controls.target.y = THREE.MathUtils.clamp(controls.target.y, groundAtTarget + 1.0, 95);

    const groundAtCam = terrain.sampleY(camera.position.x, camera.position.z);
    if (camera.position.y < groundAtCam + 2.2) {
      camera.position.y = groundAtCam + 2.2;
    }

    // In Georgian Mill view, lift the camera smoothly on the East side so it clears the hillside trees
    if (activePresetId === 'georgian-mill' && !flight.active && controls.autoRotate) {
      const eastFactor = THREE.MathUtils.smoothstep(
        camera.position.x - controls.target.x,
        -15,
        45
      );
      const desiredY = THREE.MathUtils.lerp(34, Math.max(groundAtCam + 28, 60), eastFactor);
      camera.position.y += (desiredY - camera.position.y) * Math.min(1, dt * 3.0);
    }

    // In Mill Pond view, lower the camera smoothly on the South side so the sky & moon stay in view
    if (activePresetId === 'mill-pond' && !flight.active && controls.autoRotate) {
      const southFactor = THREE.MathUtils.smoothstep(
        camera.position.z - controls.target.z,
        -20,
        70
      );
      const desiredY = THREE.MathUtils.lerp(48, Math.max(groundAtCam + 6.0, 15.0), southFactor);
      camera.position.y += (desiredY - camera.position.y) * Math.min(1, dt * 3.0);
    }

    const snowTarget = currentWeather.isSnow || christmasMode ? 1.0 : 0.0;
    if (Math.abs(snowTarget - snowCover) > 0.001) {
      snowCover += (snowTarget - snowCover) * Math.min(1, dt * 1.4);
      if (Math.abs(snowTarget - snowCover) < 0.004) snowCover = snowTarget;
      terrain.setSnowCover(snowCover);
      buildings.setSnowCover(snowCover);
    }

    const wetTarget =
      !currentWeather.isSnow && currentWeather.precipIntensity > 0.05
        ? Math.min(1.0, currentWeather.precipIntensity * 1.4)
        : 0.0;
    if (Math.abs(wetTarget - rainWetness) > 0.001) {
      rainWetness += (wetTarget - rainWetness) * Math.min(1, dt * 1.6);
      if (Math.abs(wetTarget - rainWetness) < 0.004) rainWetness = wetTarget;
      terrain.setWetness(rainWetness);
      landscape.setWetness(rainWetness);
    }

    lighting.updateSky(elapsed, currentWeather);
    landscape.update(
      elapsed,
      dt,
      lighting.sunDir,
      lastWindowGlow,
      currentWeather,
      camera.position,
      controls.target,
      activePresetId === 'pan',
      currentHour
    );
    buildings.updateChristmas(elapsed);
    buildings.updateWaterwheel(dt);
    if (castPerfMode || fastQualityMode || !composer) {
      renderer.render(scene, camera);
    } else {
      composer.render();
    }
    ui.updatePoiPositions(camera);
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else {
      clock.getDelta();
      if (rafId === null) {
        rafId = requestAnimationFrame(animate);
      }
    }
  });

  if (document.visibilityState !== 'hidden') {
    animate();
  }

  // Keep "Now (Live)" synced with UK clock every minute & live weather every 5 minutes
  let liveRefreshCount = 0;
  window.setInterval(async () => {
    liveRefreshCount++;
    if (!currentWeather.isLiveNow) {
      if (document.body.classList.contains('clock-view') && liveRefreshCount % 5 === 0) {
        const live = await fetchLiveWeatherAtDunkirk();
        ui.syncClockWeather(live.weather);
      }
      return;
    }
    if (liveRefreshCount % 5 === 0 || currentWeather.tempC === undefined) {
      const live = await fetchLiveWeatherAtDunkirk();
      if (!currentWeather.isLiveNow) return;
      currentHour = live.hour;
      if (live.season !== currentSeason) {
        currentSeason = live.season;
        landscape.setSeason(currentSeason);
        terrain.setSeason(currentSeason);
      }
      currentWeather = live.weather;
      applyAtmosphere();
      const sLabel = currentSeason.charAt(0).toUpperCase() + currentSeason.slice(1);
      ui.syncState(
        currentHour,
        currentSeason,
        currentWeather,
        `Live · ${live.timeStr} UK · ${sLabel} · ${currentWeather.label}`
      );
    } else {
      const { hour, timeStr, season } = getUkNowTimeAndSeason();
      currentHour = hour;
      if (season !== currentSeason) {
        currentSeason = season;
        landscape.setSeason(currentSeason);
        terrain.setSeason(currentSeason);
      }
      applyAtmosphere();
      const sLabel = currentSeason.charAt(0).toUpperCase() + currentSeason.slice(1);
      ui.syncState(
        currentHour,
        currentSeason,
        currentWeather,
        `Live · ${timeStr} UK · ${sLabel} · ${currentWeather.label}`
      );
    }
  }, 60_000);
}

if (
  'serviceWorker' in navigator &&
  navigator.userAgent.indexOf('CrKey') === -1 &&
  !/[?&](cast=1|cast_receiver=true)/.test(window.location.search)
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}

init().catch((err) => {
  console.error('Failed to initialize Dunkirk Mills 3D:', err);
});
