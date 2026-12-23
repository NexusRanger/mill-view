import * as THREE from 'three';
import type { CameraPreset, Metadata, PoiData, Season, WeatherState } from './types';

export type AutoOrbitMode = 'slow' | 'fast' | 'off';

export interface UIInitialState {
  presetId: string;
  hour: number;
  season: Season;
  autoOrbit: AutoOrbitMode;
  fastMode: boolean;
  weather: WeatherState;
  christmasAvailable: boolean;
  defaultMemPoses?: (MemPose | null)[];
}

export type WindowLightsMode = 'many' | 'some' | 'few';

export interface MemPose {
  pos: [number, number, number];
  target: [number, number, number];
  label?: string;
  hour?: number;
  season?: Season;
  weather?: WeatherState;
  windowLights?: WindowLightsMode;
  christmas?: boolean;
}

export interface UIActions {
  onTimeChange: (hour: number) => void;
  onSeasonChange: (season: Season) => void;
  onWeatherPreset: (presetKey: 'sun' | 'clear' | 'mist' | 'rain' | 'snow') => void;
  onNowToggle: (enabled: boolean) => Promise<void> | void;
  onChristmasToggle: (enabled: boolean) => void;
  onPresetSelect: (preset: CameraPreset) => void;
  onPoiSelect: (poi: PoiData) => void;
  onToggleTrees: (visible: boolean) => void;
  onToggleAutoOrbit: (mode: AutoOrbitMode) => void;
  onToggleClearView: (enabled: boolean) => void;
  onToggleFastMode: (fast: boolean) => void;
  onWindowLightsChange: (mode: WindowLightsMode) => void;
  getCameraPose?: () => MemPose;
  onMemApply?: (pose?: MemPose) => void;
  onFetchClockWeather?: () => Promise<void> | void;
  getCastUrl?: () => string;
  onCastActiveChange?: (active: boolean, send?: (msg: string) => void) => void;
}

export interface UIController {
  updatePoiPositions: (camera: THREE.Camera) => void;
  setActivePreset: (presetId: string) => void;
  setAutoOrbitMode: (mode: AutoOrbitMode) => void;
  setTourPoi: (poi: PoiData | null) => void;
  setPanelCollapsed: (collapsed: boolean) => void;
  syncState: (hour: number, season: Season, weather: WeatherState, statusText?: string) => void;
  syncClockWeather: (weather: WeatherState) => void;
  setChristmasActive: (active: boolean) => void;
  setChristmasAvailable: (available: boolean) => void;
  setNightFactor: (nightFactor: number) => void;
  hideHint: () => void;
  setLoadingProgress: (pct: number, msg?: string) => void;
  hideLoading: () => void;
}

function formatHour(hour: number): string {
  const norm = ((hour % 24) + 24) % 24;
  const h = Math.floor(norm);
  const m = Math.round((norm - h) * 60);
  const hh = String(m === 60 ? (h + 1) % 24 : h).padStart(2, '0');
  const mm = String(m === 60 ? 0 : m).padStart(2, '0');
  return `${hh}:${mm}`;
}

const SEASON_SOLAR: Record<Season, { dawn: number; noon: number; dusk: number; night: number }> = {
  winter: { dawn: 8.0, noon: 12.25, dusk: 16.75, night: 21.5 },
  autumn: { dawn: 7.0, noon: 12.5, dusk: 18.55, night: 21.75 },
  spring: { dawn: 6.25, noon: 12.5, dusk: 20.15, night: 22.0 },
  summer: { dawn: 5.25, noon: 13.0, dusk: 21.55, night: 22.5 },
};

export function createUI(
  root: HTMLElement,
  metadata: Metadata,
  presets: CameraPreset[],
  pois: PoiData[],
  actions: UIActions,
  initialState: UIInitialState
): UIController {
  root.innerHTML = '';

  const existingLoading = document.getElementById('initial-loading') as HTMLDivElement | null;
  const loadingEl = existingLoading ?? document.createElement('div');
  if (!existingLoading) {
    loadingEl.className = 'loading-overlay';
    loadingEl.innerHTML = `
      <div class="loading-title">Dunkirk Mills 3D</div>
      <div class="loading-sub" id="loading-msg">Loading terrain & architecture...</div>
      <div class="loading-bar"><div class="loading-bar-fill" id="loading-fill"></div></div>
    `;
    root.appendChild(loadingEl);
  }

  const titleCard = document.createElement('div');
  titleCard.className = 'title-card glass';
  titleCard.innerHTML = `
    <h1>Dunkirk Mills</h1>
    <div class="title-subtitle">Nailsworth Valley · ${metadata.postcode}</div>
  `;
  root.appendChild(titleCard);

  // Top-Center TV Fullscreen button
  const fsBtn = document.createElement('button');
  fsBtn.type = 'button';
  fsBtn.className = 'fullscreen-btn glass';
  fsBtn.id = 'fullscreen-btn';
  const expandSvg =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  const compressSvg =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  fsBtn.innerHTML = `${expandSvg}<span>Fullscreen</span>`;
  root.appendChild(fsBtn);

  const fsWeatherPill = document.createElement('div');
  fsWeatherPill.className = 'fs-weather-pill glass';
  fsWeatherPill.id = 'fs-weather-pill';
  fsWeatherPill.innerHTML = '<span class="fs-weather-dot"></span><span id="fs-weather-text"></span>';
  root.appendChild(fsWeatherPill);
  const fsWeatherText = fsWeatherPill.querySelector('#fs-weather-text') as HTMLElement;

  const clockViewOverlay = document.createElement('div');
  clockViewOverlay.className = 'clock-view-overlay';
  clockViewOverlay.id = 'clock-view-overlay';
  clockViewOverlay.setAttribute('aria-hidden', 'true');
  clockViewOverlay.innerHTML = `
    <div class="clock-view-weather">
      <div class="clock-view-temp" id="clock-view-temp">--°C</div>
      <div class="clock-view-outlook" id="clock-view-outlook"></div>
      <div class="clock-view-wind" id="clock-view-wind">-- mph</div>
    </div>
    <div class="clock-view-clock">
      <div class="clock-view-time" id="clock-view-time">--:--</div>
      <div class="clock-view-date" id="clock-view-date"></div>
    </div>
  `;
  root.appendChild(clockViewOverlay);
  const clockWeatherEl = clockViewOverlay.querySelector('.clock-view-weather') as HTMLElement;
  const clockTempEl = clockViewOverlay.querySelector('#clock-view-temp') as HTMLElement;
  const clockWindEl = clockViewOverlay.querySelector('#clock-view-wind') as HTMLElement;
  const clockOutlookEl = clockViewOverlay.querySelector('#clock-view-outlook') as HTMLElement;
  const clockClockEl = clockViewOverlay.querySelector('.clock-view-clock') as HTMLElement;
  const clockTimeEl = clockViewOverlay.querySelector('#clock-view-time') as HTMLElement;
  const clockDateEl = clockViewOverlay.querySelector('#clock-view-date') as HTMLElement;
  clockWeatherEl.style.display = 'none';

  const ukTimeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const ukDateFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  let lastClockStr = '';
  const CLOCK_WEATHER_PALETTE = { day: [232, 219, 192], night: [172, 160, 134] } as const; // Warm Ivory
  const CLOCK_TIME_PALETTE = { day: [232, 219, 192], night: [172, 160, 134] } as const; // Warm Ivory

  const smoothstep01 = (a: number, b: number, x: number) => {
    const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };

  const getSleepDimFactor = (hhmm: string): number => {
    const [hh, mm] = hhmm.split(':').map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return 0;
    const h = hh + mm / 60;
    if (h >= 22.5 && h < 23.0) return smoothstep01(22.5, 23.0, h);
    if (h >= 23.0 || h < 8.5) return 1;
    if (h >= 8.5 && h < 9.0) return 1 - smoothstep01(8.5, 9.0, h);
    return 0;
  };

  const setColorVars = (
    el: HTMLElement,
    day: readonly [number, number, number],
    night: readonly [number, number, number],
    t: number,
    sleepDim: number
  ) => {
    const lumMult = 1 - 0.14 * sleepDim;
    const r = Math.round((day[0] + (night[0] - day[0]) * t) * lumMult);
    const g = Math.round((day[1] + (night[1] - day[1]) * t) * lumMult);
    const b = Math.round((day[2] + (night[2] - day[2]) * t) * lumMult);
    const glowMult = 1 - 0.25 * sleepDim;
    const innerAlpha = ((0.42 - 0.22 * t) * glowMult).toFixed(2);
    const outerAlpha = ((0.24 - 0.12 * t) * glowMult).toFixed(2);
    const haloAlpha = ((0.16 - 0.08 * t) * glowMult).toFixed(2);
    const opacity = (0.94 - 0.18 * t - 0.12 * sleepDim).toFixed(2);
    el.style.setProperty('--clock-fg', `rgb(${r}, ${g}, ${b})`);
    el.style.setProperty('--clock-glow-inner', `rgba(${r}, ${g}, ${b}, ${innerAlpha})`);
    el.style.setProperty('--clock-glow-outer', `rgba(${r}, ${g}, ${b}, ${outerAlpha})`);
    el.style.setProperty('--crt-glow', `rgba(${r}, ${g}, ${b}, ${haloAlpha})`);
    el.style.setProperty('--clock-opacity', opacity);
  };

  const getRealUkNightFactor = (hhmm: string, now: Date): number => {
    const [hh, mm] = hhmm.split(':').map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return 0;
    const h = hh + mm / 60;
    const startOfYear = new Date(now.getFullYear(), 0, 0);
    const dayOfYear = Math.floor((now.getTime() - startOfYear.getTime()) / 86_400_000);
    const declRad = (23.44 * Math.PI) / 180 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81));
    const latRad = (51.7 * Math.PI) / 180;
    const hourAngle = ((h - 12.2) * 15 * Math.PI) / 180;
    const sinAlt =
      Math.sin(latRad) * Math.sin(declRad) +
      Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngle);
    const elevDeg = (Math.asin(Math.max(-0.85, Math.min(0.99, sinAlt))) * 180) / Math.PI;
    return 1.0 - smoothstep01(-10, -1, elevDeg);
  };

  const applyClockColors = () => {
    const now = new Date();
    const hhmm = lastClockStr || ukTimeFormatter.format(now);
    const t = getRealUkNightFactor(hhmm, now);
    const sleepDim = getSleepDimFactor(hhmm);
    setColorVars(clockWeatherEl, CLOCK_WEATHER_PALETTE.day, CLOCK_WEATHER_PALETTE.night, t, sleepDim);
    setColorVars(clockClockEl, CLOCK_TIME_PALETTE.day, CLOCK_TIME_PALETTE.night, t, sleepDim);
  };
  applyClockColors();

  let lastDateStr = '';
  const updateClockDigits = () => {
    const now = new Date();
    const formatted = ukTimeFormatter.format(now);
    if (formatted !== lastClockStr) {
      lastClockStr = formatted;
      clockTimeEl.textContent = formatted;
      applyClockColors();
    }
    const dateFormatted = ukDateFormatter.format(now);
    if (dateFormatted !== lastDateStr) {
      lastDateStr = dateFormatted;
      clockDateEl.textContent = dateFormatted;
    }
  };
  let clockTickTimer: number | null = null;
  let wakeLockSentinel: WakeLockSentinel | null = null;
  let clockEnteredAt = 0;
  let clockExitedAt = 0;
  const CLOCK_CUSTOM_WINDOW_MS = 30_000;

  const scheduleClockTick = () => {
    if (clockTickTimer !== null) {
      window.clearTimeout(clockTickTimer);
      clockTickTimer = null;
    }
    if (!document.body.classList.contains('clock-view')) return;
    updateClockDigits();
    const msToNextSec = 1000 - (Date.now() % 1000) + 25;
    clockTickTimer = window.setTimeout(scheduleClockTick, msToNextSec);
  };

  const requestWakeLock = async () => {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinel> } };
      if (nav.wakeLock && !wakeLockSentinel) {
        wakeLockSentinel = await nav.wakeLock.request('screen');
        wakeLockSentinel.addEventListener('release', () => {
          wakeLockSentinel = null;
        });
      }
    } catch {
      // Wake Lock not supported or blocked
    }
  };
  const releaseWakeLock = async () => {
    try {
      if (wakeLockSentinel) {
        await wakeLockSentinel.release();
        wakeLockSentinel = null;
      }
    } catch {
      wakeLockSentinel = null;
    }
  };

  const setClockView = (active: boolean) => {
    const currentlyActive = document.body.classList.contains('clock-view');
    if (active === currentlyActive) return;
    document.body.classList.toggle('clock-view', active);
    clockViewOverlay.setAttribute('aria-hidden', active ? 'false' : 'true');
    if (active) {
      clockEnteredAt = performance.now();
      hideFsAutoHideToast();
      scheduleClockTick();
      void requestWakeLock();
    } else {
      clockExitedAt = performance.now();
      if (clockTickTimer !== null) {
        window.clearTimeout(clockTickTimer);
        clockTickTimer = null;
      }
      void releaseWakeLock();
      resetIdleTimer();
      requestAnimationFrame(() => ensureTvFocus());
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && document.body.classList.contains('clock-view')) {
      void requestWakeLock();
    }
  });

  const nowFsToast = document.createElement('div');
  nowFsToast.className = 'now-fs-toast glass';
  nowFsToast.innerHTML = `
    <span>Live 'Now' view is best viewed in Full Screen</span>
    <button type="button" class="now-fs-go">Full Screen</button>
    <button type="button" class="now-fs-close" aria-label="Dismiss">×</button>
  `;
  root.appendChild(nowFsToast);
  const nowFsGoBtn = nowFsToast.querySelector('.now-fs-go') as HTMLButtonElement;
  const nowFsCloseBtn = nowFsToast.querySelector('.now-fs-close') as HTMLButtonElement;
  let nowFsToastTimer: number | null = null;
  const hideNowFsToast = () => {
    nowFsToast.classList.remove('visible');
    if (nowFsToastTimer !== null) {
      window.clearTimeout(nowFsToastTimer);
      nowFsToastTimer = null;
    }
  };
  const showNowFsToast = () => {
    if (document.body.classList.contains('tv-fullscreen') || document.body.classList.contains('cast-tv-mode')) {
      return;
    }
    nowFsToast.classList.add('visible');
    if (nowFsToastTimer !== null) window.clearTimeout(nowFsToastTimer);
    nowFsToastTimer = window.setTimeout(hideNowFsToast, 7000);
  };
  nowFsGoBtn.addEventListener('click', () => {
    hideNowFsToast();
    fsBtn.click();
  });
  nowFsCloseBtn.addEventListener('click', hideNowFsToast);

  const fsAutoHideToast = document.createElement('div');
  fsAutoHideToast.className = 'now-fs-toast glass fs-autohide-toast';
  fsAutoHideToast.innerHTML = '<span>Menus will auto-hide after 30 seconds</span>';
  root.appendChild(fsAutoHideToast);
  let fsAutoHideTimer: number | null = null;
  const hideFsAutoHideToast = () => {
    fsAutoHideToast.classList.remove('visible');
    if (fsAutoHideTimer !== null) {
      window.clearTimeout(fsAutoHideTimer);
      fsAutoHideTimer = null;
    }
  };
  const showFsAutoHideToast = () => {
    fsAutoHideToast.classList.add('visible');
    if (fsAutoHideTimer !== null) window.clearTimeout(fsAutoHideTimer);
    fsAutoHideTimer = window.setTimeout(hideFsAutoHideToast, 4500);
  };

  let idleTimer: number | null = null;
  const resetIdleTimer = () => {
    document.body.classList.remove('tv-idle');
    if (idleTimer !== null) window.clearTimeout(idleTimer);
    if (document.body.classList.contains('tv-fullscreen')) {
      idleTimer = window.setTimeout(() => {
        document.body.classList.add('tv-idle');
      }, 30000);
    }
  };

  const applyFullscreenUi = (isFs: boolean) => {
    document.body.classList.toggle('tv-fullscreen', isFs);
    fsBtn.innerHTML = isFs ? `${compressSvg}<span>Exit Fullscreen</span>` : `${expandSvg}<span>Fullscreen</span>`;
    if (isFs) {
      hideNowFsToast();
      showFsAutoHideToast();
      resetIdleTimer();
    } else {
      setClockView(false);
      hideFsAutoHideToast();
      document.body.classList.remove('tv-idle');
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
    }
  };

  fsBtn.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else {
        applyFullscreenUi(!document.body.classList.contains('tv-fullscreen'));
      }
    } catch {
      applyFullscreenUi(!document.body.classList.contains('tv-fullscreen'));
    }
  });

  document.addEventListener('fullscreenchange', () => {
    applyFullscreenUi(Boolean(document.fullscreenElement));
  });
  window.addEventListener('pointerdown', (e) => {
    if (document.body.classList.contains('clock-view') && performance.now() - clockEnteredAt > 350) {
      if ((e.target as HTMLElement)?.closest('#clock-view-btn')) return;
      setClockView(false);
      return;
    }
    resetIdleTimer();
  }, { passive: true });
  window.addEventListener('pointermove', resetIdleTimer, { passive: true });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('clock-view')) {
      setClockView(false);
      return;
    }
    resetIdleTimer();
  }, { passive: true });
  window.addEventListener('touchstart', resetIdleTimer, { passive: true });

  // Festive Screen-Border Christmas Garland (visible in Christmas mode, including TV Fullscreen)
  const garlandEl = document.createElement('div');
  garlandEl.className = 'christmas-garland';
  garlandEl.id = 'christmas-garland';
  garlandEl.setAttribute('aria-hidden', 'true');

  const topSvg = document.createElement('div');
  topSvg.className = 'garland-top';
  let swags = '';
  for (let i = 0; i < 12; i++) {
    const x0 = (i / 12) * 100;
    const xm = ((i + 0.5) / 12) * 100;
    const x1 = ((i + 1) / 12) * 100;
    swags += `<path d="M ${x0} 0 Q ${xm} 24 ${x1} 0" fill="none" stroke="#184723" stroke-width="6.5" stroke-linecap="round"/>`;
    swags += `<path d="M ${x0} 0 Q ${xm} 24 ${x1} 0" fill="none" stroke="#266835" stroke-width="2.5" stroke-dasharray="1.1 1.4" stroke-linecap="round"/>`;
  }
  topSvg.innerHTML = `<svg viewBox="0 0 100 30" preserveAspectRatio="none" width="100%" height="100%">${swags}</svg>`;
  garlandEl.appendChild(topSvg);

  const botEdge = document.createElement('div');
  botEdge.className = 'garland-bottom';
  const leftEdge = document.createElement('div');
  leftEdge.className = 'garland-left';
  const rightEdge = document.createElement('div');
  rightEdge.className = 'garland-right';
  garlandEl.append(botEdge, leftEdge, rightEdge);

  const bulbColours: [string, string][] = [
    ['#ff3030', 'rgba(255,48,48,0.65)'],
    ['#24f258', 'rgba(36,242,88,0.65)'],
    ['#2e7dff', 'rgba(46,125,255,0.65)'],
    ['#ffba1a', 'rgba(255,186,26,0.65)'],
    ['#f538e5', 'rgba(245,56,229,0.65)'],
    ['#1ce6ff', 'rgba(28,230,255,0.65)'],
  ];

  const spawnBulb = (parent: HTMLElement, leftPct: number, topPct: number, idx: number) => {
    const b = document.createElement('span');
    b.className = 'garland-bulb';
    const [col, glow] = bulbColours[idx % bulbColours.length];
    b.style.setProperty('--bulb-col', col);
    b.style.setProperty('--bulb-glow', glow);
    b.style.left = `${leftPct}%`;
    b.style.top = `${topPct}%`;
    b.style.animationDelay = `${((idx * 0.37) % 2.2).toFixed(2)}s`;
    parent.appendChild(b);
  };

  for (let i = 0; i < 24; i++) {
    const u = (i + 0.5) / 24;
    const swagPhase = (u * 12) % 1;
    const topY = 22 + Math.sin(swagPhase * Math.PI) * 44;
    spawnBulb(topSvg, u * 100, topY, i);
  }
  for (let i = 0; i < 20; i++) {
    spawnBulb(botEdge, ((i + 0.5) / 20) * 100, 52, i + 2);
  }
  for (let i = 0; i < 12; i++) {
    spawnBulb(leftEdge, 50, ((i + 0.5) / 12) * 100, i + 1);
    spawnBulb(rightEdge, 50, ((i + 0.5) / 12) * 100, i + 4);
  }
  root.appendChild(garlandEl);

  // POI layer (hidden by default; toggleable via POI Labels button)
  const poiLayer = document.createElement('div');
  poiLayer.className = 'poi-layer';
  poiLayer.style.display = 'none';
  root.appendChild(poiLayer);

  const poiElements = new Map<string, { el: HTMLButtonElement; poi: PoiData }>();
  let labelsVisible = false;
  let selectedPoiId: string | null = null;

  const infoCard = document.createElement('div');
  infoCard.className = 'info-card glass hidden';
  infoCard.innerHTML = `
    <div class="info-card-head">
      <div>
        <h2 id="info-title"></h2>
        <div class="info-sub" id="info-sub"></div>
      </div>
      <button class="info-close" id="info-close" aria-label="Close">×</button>
    </div>
    <p class="info-desc" id="info-desc"></p>
  `;
  root.appendChild(infoCard);

  const showPoiCard = (poi: PoiData) => {
    selectedPoiId = poi.id;
    (infoCard.querySelector('#info-title') as HTMLElement).textContent = poi.title;
    (infoCard.querySelector('#info-sub') as HTMLElement).textContent = poi.subtitle;
    (infoCard.querySelector('#info-desc') as HTMLElement).textContent = poi.description;
    infoCard.classList.remove('hidden');
    poiElements.forEach(({ el }, id) => {
      el.classList.toggle('selected', id === poi.id);
    });
  };

  infoCard.querySelector('#info-close')!.addEventListener('click', () => {
    infoCard.classList.add('hidden');
    selectedPoiId = null;
    poiElements.forEach(({ el }) => el.classList.remove('selected'));
  });

  for (const poi of pois) {
    const btn = document.createElement('button');
    btn.className = 'poi-marker';
    btn.type = 'button';
    btn.innerHTML = `<span class="poi-dot"></span><span>${poi.title}</span>`;
    btn.addEventListener('click', () => {
      showPoiCard(poi);
      actions.onPoiSelect(poi);
    });
    poiLayer.appendChild(btn);
    poiElements.set(poi.id, { el: btn, poi });
  }

  let currentSeason: Season = initialState.season;

  const panel = document.createElement('aside');
  panel.className = 'controls-panel glass';
  panel.innerHTML = `
    <div class="panel-header" id="panel-header">
      <span>Explore & Atmosphere</span>
      <button class="panel-toggle-btn" id="panel-toggle" aria-label="Toggle panel">▾</button>
    </div>
    <div class="panel-body">
      <div class="ctrl-group">
        <div class="mode-row">
          <button type="button" class="now-btn" id="now-btn">
            <span class="live-dot"></span>
            <span>Now (Live)</span>
          </button>
          <button type="button" class="refresh-btn" id="refresh-btn" title="Up to date · Click to refresh">
            <span class="update-dot" id="update-dot"></span>
            <svg class="refresh-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <span id="refresh-label">Refresh</span>
          </button>
          <button type="button" class="cast-help-btn" id="cast-help-btn" title="How to cast to TV">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" />
              <line x1="2" y1="20" x2="2.01" y2="20" />
            </svg>
            <span>Cast</span>
          </button>
          <button type="button" class="share-btn" id="share-btn" title="Share live link & QR code">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
            </svg>
            <span>Share</span>
          </button>
          <button type="button" class="clock-view-btn" id="clock-view-btn" title="Display clock & live conditions · Back out & re-enter within 30s to keep custom scene">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <polyline points="12 7 12 12 15.5 14" />
            </svg>
            <span>Clock</span>
          </button>
          <button type="button" class="christmas-btn" id="christmas-btn">
            <span>✦</span>
            <span>Christmas</span>
          </button>
          <a
            class="weather-dash-btn hidden"
            id="weather-dash-btn"
            href="https://nexusranger.github.io/weather/"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>Weather Dashboard</span>
            <span aria-hidden="true">↗</span>
          </a>
        </div>
        <div class="live-status" id="live-status">Winter Dusk · Auto-Orbit</div>
      </div>

      <div class="ctrl-group">
        <div class="ctrl-label-row">
          <span>Sunlight & Time</span>
          <span class="ctrl-value" id="time-val">${formatHour(initialState.hour)}</span>
        </div>
        <input type="range" id="time-slider" min="0" max="23.75" step="0.25" value="${initialState.hour}" />
        <div class="chip-row" id="time-chips">
          <button class="chip-btn" data-slot="dawn">Dawn</button>
          <button class="chip-btn" data-slot="noon">Noon</button>
          <button class="chip-btn active" data-slot="dusk">Dusk</button>
          <button class="chip-btn" data-slot="night">Night</button>
        </div>
      </div>

      <div class="ctrl-group">
        <div class="ctrl-label-row">
          <span>Season</span>
          <span class="ctrl-value" id="season-val">${initialState.season.charAt(0).toUpperCase() + initialState.season.slice(1)}</span>
        </div>
        <div class="chip-row" id="season-chips">
          <button class="chip-btn" data-season="spring">Spring</button>
          <button class="chip-btn" data-season="summer">Summer</button>
          <button class="chip-btn" data-season="autumn">Autumn</button>
          <button class="chip-btn active" data-season="winter">Winter</button>
        </div>
      </div>

      <div class="ctrl-group">
        <div class="ctrl-label-row">
          <span>Weather</span>
          <span class="ctrl-value" id="weather-val">${initialState.weather.label}</span>
        </div>
        <div class="chip-row" id="weather-chips">
          <button class="chip-btn" data-weather="sun">Sun</button>
          <button class="chip-btn" data-weather="clear">Clear</button>
          <button class="chip-btn" data-weather="mist">Mist</button>
          <button class="chip-btn" data-weather="rain">Rain</button>
          <button class="chip-btn" data-weather="snow">Snow</button>
        </div>
      </div>

      <div class="ctrl-group">
        <div class="ctrl-label-row"><span>Scene Layers</span></div>
        <div class="toggle-grid">
          <button class="toggle-btn" id="tog-labels">POI Labels</button>
          <button class="toggle-btn active" id="tog-trees">Trees</button>
          <button class="toggle-btn active" id="tog-clear">Clear View</button>
          <button class="toggle-btn active" id="tog-lights">Lights: Some</button>
          <button class="toggle-btn ${initialState.fastMode ? '' : 'active'}" id="tog-quality">
            ${initialState.fastMode ? 'Quality: Medium' : 'Quality: High'}
          </button>
          <button type="button" class="toggle-btn ${initialState.autoOrbit !== 'off' ? 'active' : ''}" id="tog-orbit">${initialState.autoOrbit === 'slow' ? 'Auto-Orbit: S' : initialState.autoOrbit === 'fast' ? 'Auto-Orbit: F' : 'Auto-Orbit'}</button>
        </div>
      </div>
    </div>
  `;
  root.appendChild(panel);

  const toggleBtn = panel.querySelector('#panel-toggle') as HTMLElement;
  panel.querySelector('#panel-header')!.addEventListener('click', () => {
    const collapsed = panel.classList.toggle('collapsed');
    toggleBtn.textContent = collapsed ? '▸' : '▾';
  });

  const nowBtn = panel.querySelector('#now-btn') as HTMLButtonElement;
  const refreshBtn = panel.querySelector('#refresh-btn') as HTMLButtonElement;
  const refreshLabel = panel.querySelector('#refresh-label') as HTMLElement;
  const castHelpBtn = panel.querySelector('#cast-help-btn') as HTMLButtonElement;
  const shareBtn = panel.querySelector('#share-btn') as HTMLButtonElement;
  const clockViewBtn = panel.querySelector('#clock-view-btn') as HTMLButtonElement;
  const christmasBtn = panel.querySelector('#christmas-btn') as HTMLButtonElement;
  const weatherDashBtn = panel.querySelector('#weather-dash-btn') as HTMLAnchorElement;
  const liveStatus = panel.querySelector('#live-status') as HTMLElement;
  const timeSlider = panel.querySelector('#time-slider') as HTMLInputElement;
  const timeVal = panel.querySelector('#time-val') as HTMLElement;
  const timeChips = Array.from(panel.querySelectorAll('#time-chips .chip-btn')) as HTMLButtonElement[];
  const seasonVal = panel.querySelector('#season-val') as HTMLElement;
  const seasonChips = Array.from(panel.querySelectorAll('#season-chips .chip-btn')) as HTMLButtonElement[];
  const weatherVal = panel.querySelector('#weather-val') as HTMLElement;
  const weatherChips = Array.from(panel.querySelectorAll('#weather-chips .chip-btn')) as HTMLButtonElement[];

  let nowActive = false;
  const setNowActive = (active: boolean) => {
    nowActive = active;
    nowBtn.classList.toggle('active', active);
    weatherDashBtn.classList.toggle('hidden', !active);
    document.body.classList.toggle('now-live-active', active);
  };

  const syncClockWeatherOnly = (weather: WeatherState) => {
    let tempVal: number | undefined =
      typeof weather.tempC === 'number' && Number.isFinite(weather.tempC) ? weather.tempC : undefined;
    if (tempVal === undefined) {
      const m = weather.label.match(/(-?\d+(?:\.\d+)?)°C/);
      if (m) tempVal = Number(m[1]);
    }
    if (tempVal !== undefined && Number.isFinite(tempVal)) {
      const roundedTemp = Math.round(tempVal);
      clockTempEl.textContent = `${roundedTemp}°C`;
      const windMph = Math.round(weather.windSpeedKmh * 0.621371);
      clockWindEl.textContent = `${windMph} mph`;
      clockOutlookEl.textContent = weather.outlook ?? '';
      clockOutlookEl.style.display = weather.outlook ? '' : 'none';
      clockWeatherEl.style.display = '';
    } else {
      clockOutlookEl.textContent = '';
      clockWeatherEl.style.display = 'none';
    }
    applyClockColors();
    updateClockDigits();
  };

  const syncVisualControls = (
    hour: number,
    season: Season,
    weather: WeatherState,
    statusText?: string
  ) => {
    currentSeason = season;
    timeSlider.value = String(hour);
    timeVal.textContent = formatHour(hour);

    const solar = SEASON_SOLAR[season];
    timeChips.forEach((c) => {
      const slot = c.dataset.slot as keyof typeof solar;
      c.classList.toggle('active', Math.abs(solar[slot] - hour) < 0.65);
    });

    seasonVal.textContent = season.charAt(0).toUpperCase() + season.slice(1);
    seasonChips.forEach((c) => c.classList.toggle('active', c.dataset.season === season));

    weatherVal.textContent = weather.label;
    weatherChips.forEach((c) => {
      const wk = c.dataset.weather;
      const match =
        (wk === 'sun' && Boolean(weather.isSunny)) ||
        (wk === 'clear' && weather.condition === 'clear' && !weather.isSunny && !weather.isSnow) ||
        (wk === 'mist' && weather.condition === 'fog') ||
        (wk === 'rain' && (weather.condition === 'rain' || weather.condition === 'heavy_rain' || weather.condition === 'storm')) ||
        (wk === 'snow' && weather.isSnow);
      c.classList.toggle('active', match);
    });

    setNowActive(weather.isLiveNow);
    if (weather.isLiveNow) {
      fsWeatherText.textContent = `${formatHour(hour)} UK · ${weather.label}`;
    }
    syncClockWeatherOnly(weather);
    if (statusText !== undefined) {
      liveStatus.textContent = statusText;
    } else if (!weather.isLiveNow) {
      const sTitle = season.charAt(0).toUpperCase() + season.slice(1);
      liveStatus.textContent = `${sTitle} · ${formatHour(hour)} · ${weather.label}`;
    }
  };

  syncVisualControls(
    initialState.hour,
    initialState.season,
    initialState.weather,
    'Winter Dusk · Auto-Orbit'
  );

  let christmasActive = false;
  christmasBtn.addEventListener('click', () => {
    christmasActive = !christmasActive;
    christmasBtn.classList.toggle('active', christmasActive);
    document.body.classList.toggle('christmas-mode', christmasActive);
    if (christmasActive) setNowActive(false);
    actions.onChristmasToggle(christmasActive);
  });

  const enterClockView = async (useLiveNow: boolean) => {
    hideNowFsToast();
    if (!document.body.classList.contains('tv-fullscreen')) {
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        } else {
          applyFullscreenUi(true);
        }
      } catch {
        applyFullscreenUi(true);
      }
    }
    setClockView(true);
    if (useLiveNow && !nowActive) {
      nowBtn.disabled = true;
      liveStatus.textContent = 'Fetching live Nailsworth weather...';
      try {
        await actions.onNowToggle(true);
      } finally {
        nowBtn.disabled = false;
      }
    } else if (!useLiveNow) {
      void actions.onFetchClockWeather?.();
    }
  };

  let clockHoldTimer: number | null = null;
  let clockHoldTriggered = false;
  let clockSuppressClick = false;
  let clockHoldStartX = 0;
  let clockHoldStartY = 0;

  const clearClockHoldTimer = () => {
    if (clockHoldTimer !== null) {
      window.clearTimeout(clockHoldTimer);
      clockHoldTimer = null;
    }
  };

  clockViewBtn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    clearClockHoldTimer();
    clockHoldTriggered = false;
    clockHoldStartX = e.clientX;
    clockHoldStartY = e.clientY;
    clockHoldTimer = window.setTimeout(() => {
      clockHoldTimer = null;
      clockHoldTriggered = true;
      clockSuppressClick = true;
      void enterClockView(false);
    }, 500);
  });

  clockViewBtn.addEventListener('pointermove', (e) => {
    if (clockHoldTimer === null) return;
    if (Math.hypot(e.clientX - clockHoldStartX, e.clientY - clockHoldStartY) > 10) {
      clearClockHoldTimer();
    }
  });

  const endClockHold = () => {
    clearClockHoldTimer();
    if (clockSuppressClick) {
      window.setTimeout(() => {
        clockSuppressClick = false;
      }, 350);
    }
  };
  clockViewBtn.addEventListener('pointerup', endClockHold);
  clockViewBtn.addEventListener('pointercancel', endClockHold);
  clockViewBtn.addEventListener('pointerleave', clearClockHoldTimer);

  clockViewBtn.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearClockHoldTimer();
    if (clockHoldTriggered) {
      clockHoldTriggered = false;
      return;
    }
    void enterClockView(false);
  });

  clockViewBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    clearClockHoldTimer();
    if (clockSuppressClick) {
      clockSuppressClick = false;
      return;
    }
    const memActive = memBtn.classList.contains('active');
    const withinCustomWindow = clockExitedAt > 0 && performance.now() - clockExitedAt <= CLOCK_CUSTOM_WINDOW_MS;
    void enterClockView(!withinCustomWindow && !memActive);
  });

  nowBtn.addEventListener('click', async () => {
    if (nowActive) {
      setNowActive(false);
      hideNowFsToast();
      await actions.onNowToggle(false);
      return;
    }
    showNowFsToast();
    nowBtn.disabled = true;
    liveStatus.textContent = 'Fetching live Nailsworth weather...';
    try {
      await actions.onNowToggle(true);
    } finally {
      nowBtn.disabled = false;
    }
  });

  // Auto-check GitHub Pages for a newer build and flash Refresh button when an update is live
  {
    const currentScriptSrc =
      document.querySelector('script[type="module"][src*="assets/index-"]')?.getAttribute('src') || '';

    const triggerReload = () => {
      const u = new URL(window.location.href);
      u.searchParams.set('_r', String(Date.now()));
      window.location.replace(u.toString());
    };

    const setUpdateAvailable = (available: boolean) => {
      refreshBtn.classList.toggle('update-available', available);
      refreshBtn.title = available
        ? 'Update available · Click to reload latest 3D view'
        : 'Up to date · Click to refresh';
      refreshLabel.textContent = available ? 'Update' : 'Refresh';
    };

    const checkForUpdates = async () => {
      if (!currentScriptSrc) return;
      try {
        const res = await fetch(`./index.html?_=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const html = await res.text();
        const match = html.match(/src=["']([^"']*assets\/index-[^"']+\.js)["']/);
        if (match && match[1] && match[1] !== currentScriptSrc) {
          setUpdateAvailable(true);
        }
      } catch {
        // Ignore offline/network errors
      }
    };

    window.setTimeout(() => void checkForUpdates(), 4000);
    window.setInterval(() => void checkForUpdates(), 120_000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void checkForUpdates();
    });

    refreshBtn.addEventListener('click', triggerReload);

    const castHelpToast = document.createElement('div');
    castHelpToast.className = 'now-fs-toast glass cast-help-toast';
    castHelpToast.innerHTML = `
      <span>Direct Cast is unavailable for this 3D view (too graphics-heavy for Cast receivers). To show on a TV, use Chrome's <strong>⋮ → Cast… → Cast tab</strong> on a PC/Mac, or <strong>Screen Cast / Smart View</strong> in Quick Settings on an Android tablet.</span>
      <button type="button" class="now-fs-close" aria-label="Dismiss">×</button>
    `;
    root.appendChild(castHelpToast);
    let castHelpTimer: number | null = null;
    const hideCastHelp = () => {
      castHelpToast.classList.remove('visible');
      if (castHelpTimer !== null) {
        window.clearTimeout(castHelpTimer);
        castHelpTimer = null;
      }
    };
    castHelpToast.querySelector('.now-fs-close')?.addEventListener('click', hideCastHelp);
    castHelpBtn.addEventListener('click', () => {
      if (castHelpToast.classList.contains('visible')) {
        hideCastHelp();
        return;
      }
      hideNowFsToast();
      castHelpToast.classList.add('visible');
      if (castHelpTimer !== null) window.clearTimeout(castHelpTimer);
      castHelpTimer = window.setTimeout(hideCastHelp, 10000);
    });
  }

  // Share link & QR code modal
  {
    const shareUrl = 'https://nexusranger.github.io/mill-view/';
    const shareBackdrop = document.createElement('div');
    shareBackdrop.className = 'share-modal-backdrop hidden';
    shareBackdrop.innerHTML = `
      <div class="share-modal glass" role="dialog" aria-modal="true" aria-labelledby="share-modal-title">
        <div class="share-modal-header">
          <div>
            <div class="share-modal-title" id="share-modal-title">Share Dunkirk Mills 3D</div>
            <div class="share-modal-sub">Scan the QR code or copy the live view link</div>
          </div>
          <button type="button" class="share-modal-close" aria-label="Close share dialog">×</button>
        </div>
        <div class="share-qr-wrap">
          <img src="./qr-mill-view.png" alt="Dunkirk Mills 3D QR Code" class="share-qr-img" />
        </div>
        <div class="share-url-row">
          <input type="text" class="share-url-input" value="${shareUrl}" readonly aria-label="Live view URL" />
        </div>
        <div class="share-actions">
          <button type="button" class="share-action-btn primary" id="share-copy-btn">Copy Link</button>
          <button type="button" class="share-action-btn ${typeof navigator.share === 'function' ? '' : 'hidden'}" id="share-native-btn">Share…</button>
          <a class="share-action-btn" href="./qr-mill-view.png" download="dunkirk-mills-qr.png">Save QR</a>
        </div>
      </div>
    `;
    root.appendChild(shareBackdrop);

    const closeBtn = shareBackdrop.querySelector('.share-modal-close') as HTMLButtonElement;
    const copyBtn = shareBackdrop.querySelector('#share-copy-btn') as HTMLButtonElement;
    const nativeBtn = shareBackdrop.querySelector('#share-native-btn') as HTMLButtonElement;
    const urlInput = shareBackdrop.querySelector('.share-url-input') as HTMLInputElement;

    const closeShare = () => shareBackdrop.classList.add('hidden');
    const openShare = () => {
      shareBackdrop.classList.remove('hidden');
      urlInput.select();
    };

    shareBtn.addEventListener('click', openShare);
    closeBtn.addEventListener('click', closeShare);
    shareBackdrop.addEventListener('click', (e) => {
      if (e.target === shareBackdrop) closeShare();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !shareBackdrop.classList.contains('hidden')) closeShare();
    });

    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
      } catch {
        urlInput.select();
        document.execCommand('copy');
      }
      copyBtn.textContent = 'Copied!';
      window.setTimeout(() => {
        copyBtn.textContent = 'Copy Link';
      }, 1800);
    });

    nativeBtn.addEventListener('click', async () => {
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share({
            title: 'Dunkirk Mills 3D',
            text: 'Explore Dunkirk Mills in Nailsworth in 3D',
            url: shareUrl,
          });
        } catch {
          // User cancelled native share
        }
      }
    });
  }

  const applyManualTime = (h: number) => {
    setNowActive(false);
    actions.onTimeChange(h);
  };

  timeSlider.addEventListener('input', () => {
    const h = Number(timeSlider.value);
    timeVal.textContent = formatHour(h);
    const solar = SEASON_SOLAR[currentSeason];
    timeChips.forEach((c) => {
      const slot = c.dataset.slot as keyof typeof solar;
      c.classList.toggle('active', Math.abs(solar[slot] - h) < 0.65);
    });
    liveStatus.textContent = `${currentSeason.charAt(0).toUpperCase() + currentSeason.slice(1)} · ${formatHour(h)}`;
    applyManualTime(h);
  });

  timeChips.forEach((btn) =>
    btn.addEventListener('click', () => {
      const slot = btn.dataset.slot as keyof (typeof SEASON_SOLAR)['winter'];
      const h = SEASON_SOLAR[currentSeason][slot];
      timeSlider.value = String(h);
      timeVal.textContent = formatHour(h);
      timeChips.forEach((c) => c.classList.toggle('active', c === btn));
      liveStatus.textContent = `${currentSeason.charAt(0).toUpperCase() + currentSeason.slice(1)} · ${formatHour(h)}`;
      applyManualTime(h);
    })
  );

  seasonChips.forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = btn.dataset.season as Season;
      currentSeason = s;
      setNowActive(false);
      seasonVal.textContent = s.charAt(0).toUpperCase() + s.slice(1);
      seasonChips.forEach((c) => c.classList.toggle('active', c === btn));
      liveStatus.textContent = `${seasonVal.textContent} · ${formatHour(Number(timeSlider.value))}`;
      actions.onSeasonChange(s);
    });
  });

  weatherChips.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.weather as 'sun' | 'clear' | 'mist' | 'rain' | 'snow';
      setNowActive(false);
      actions.onWeatherPreset(key);
    });
  });

  const togLabels = panel.querySelector('#tog-labels') as HTMLButtonElement;
  togLabels.addEventListener('click', () => {
    labelsVisible = !labelsVisible;
    togLabels.classList.toggle('active', labelsVisible);
    poiLayer.style.display = labelsVisible ? 'block' : 'none';
  });

  let treesVisible = true;
  const togTrees = panel.querySelector('#tog-trees') as HTMLButtonElement;
  togTrees.addEventListener('click', () => {
    treesVisible = !treesVisible;
    togTrees.classList.toggle('active', treesVisible);
    actions.onToggleTrees(treesVisible);
  });

  let autoOrbitMode: AutoOrbitMode = initialState.autoOrbit;
  const togOrbit = panel.querySelector('#tog-orbit') as HTMLButtonElement;
  const syncOrbitBtn = () => {
    togOrbit.classList.toggle('active', autoOrbitMode !== 'off');
    togOrbit.textContent =
      autoOrbitMode === 'slow'
        ? 'Auto-Orbit: S'
        : autoOrbitMode === 'fast'
        ? 'Auto-Orbit: F'
        : 'Auto-Orbit';
  };
  togOrbit.addEventListener('click', () => {
    autoOrbitMode =
      autoOrbitMode === 'slow' ? 'fast' : autoOrbitMode === 'fast' ? 'off' : 'slow';
    syncOrbitBtn();
    actions.onToggleAutoOrbit(autoOrbitMode);
  });

  let clearView = true;
  const togClear = panel.querySelector('#tog-clear') as HTMLButtonElement;
  togClear.addEventListener('click', () => {
    clearView = !clearView;
    togClear.classList.toggle('active', clearView);
    actions.onToggleClearView(clearView);
  });

  const lightsOrder: WindowLightsMode[] = ['many', 'some', 'few'];
  const lightsLabel: Record<WindowLightsMode, string> = {
    many: 'Lights: Many',
    some: 'Lights: Some',
    few: 'Lights: Few',
  };
  let lightsIdx = 1;
  const togLights = panel.querySelector('#tog-lights') as HTMLButtonElement;
  togLights.addEventListener('click', () => {
    lightsIdx = (lightsIdx + 1) % lightsOrder.length;
    const mode = lightsOrder[lightsIdx];
    togLights.textContent = lightsLabel[mode];
    actions.onWindowLightsChange(mode);
  });

  let fastMode = initialState.fastMode;
  const togQuality = panel.querySelector('#tog-quality') as HTMLButtonElement;
  togQuality.addEventListener('click', () => {
    fastMode = !fastMode;
    togQuality.classList.toggle('active', !fastMode);
    togQuality.textContent = fastMode ? 'Quality: Medium' : 'Quality: High';
    actions.onToggleFastMode(fastMode);
  });

  const MEM_STORAGE_KEY = 'dunkirk3d_mem_slots';
  const MEM_SLOT_COUNT = 6;
  const MEM_CYCLE_STORAGE_KEY = 'dunkirk3d_mem_cycle';
  const MEM_CYCLE_PERIODS = [
    { label: '1h', ms: 60 * 60 * 1000 },
    { label: '4h', ms: 4 * 60 * 60 * 1000 },
    { label: '12h', ms: 12 * 60 * 60 * 1000 },
    { label: '1d', ms: 24 * 60 * 60 * 1000 },
  ] as const;

  const getDefaultMemSlots = (): (MemPose | null)[] =>
    Array.from({ length: MEM_SLOT_COUNT }, (_, idx) => initialState.defaultMemPoses?.[idx] ?? null);

  const loadMemSlots = (): (MemPose | null)[] => {
    const empty: (MemPose | null)[] = Array(MEM_SLOT_COUNT).fill(null);
    try {
      const raw = window.localStorage.getItem(MEM_STORAGE_KEY);
      if (raw === null) return getDefaultMemSlots();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return empty;
      return empty.map((_, idx) => {
        const item = parsed[idx];
        if (
          item &&
          Array.isArray(item.pos) &&
          item.pos.length === 3 &&
          Array.isArray(item.target) &&
          item.target.length === 3
        ) {
          return {
            ...item,
            pos: item.pos.map(Number) as [number, number, number],
            target: item.target.map(Number) as [number, number, number],
          };
        }
        return null;
      });
    } catch {
      return empty;
    }
  };
  const memSlots: (MemPose | null)[] = loadMemSlots();
  const persistMemSlots = () => {
    try {
      window.localStorage.setItem(MEM_STORAGE_KEY, JSON.stringify(memSlots));
    } catch {
      // Ignore storage quota errors
    }
  };
  let activeMemSlot: number | null = null;

  interface MemCycleState {
    enabled: boolean;
    periodMs: number;
  }
  const loadMemCycle = (): MemCycleState => {
    const fallback: MemCycleState = { enabled: false, periodMs: MEM_CYCLE_PERIODS[0].ms };
    try {
      const raw = window.localStorage.getItem(MEM_CYCLE_STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      const validPeriod = MEM_CYCLE_PERIODS.some((p) => p.ms === parsed?.periodMs)
        ? parsed.periodMs
        : fallback.periodMs;
      return { enabled: Boolean(parsed?.enabled), periodMs: validPeriod };
    } catch {
      return fallback;
    }
  };
  const memCycle: MemCycleState = loadMemCycle();
  const persistMemCycle = () => {
    try {
      window.localStorage.setItem(MEM_CYCLE_STORAGE_KEY, JSON.stringify(memCycle));
    } catch {
      // Ignore storage quota errors
    }
  };
  let memCycleTimer: number | null = null;

  const getSavedMemIndices = (): number[] =>
    memSlots.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);

  const applyMemSlotByIndex = (idx: number) => {
    const slot = memSlots[idx];
    if (!slot) return;
    activeMemSlot = idx;
    syncMemBtnLabel();
    setActivePreset('mem');
    actions.onMemApply?.(slot);
  };

  const advanceMemCycle = () => {
    if (!memCycle.enabled) return;
    if (!memBtn.classList.contains('active') && activeMemSlot === null) return;
    const saved = getSavedMemIndices();
    if (saved.length < 2) return;
    const curPos = activeMemSlot !== null ? saved.indexOf(activeMemSlot) : -1;
    const nextIdx = saved[(curPos + 1) % saved.length];
    applyMemSlotByIndex(nextIdx);
  };

  const scheduleMemCycle = () => {
    if (memCycleTimer !== null) {
      window.clearInterval(memCycleTimer);
      memCycleTimer = null;
    }
    if (!memCycle.enabled) return;
    memCycleTimer = window.setInterval(advanceMemCycle, memCycle.periodMs);
  };

  const memBtn = document.createElement('button');
  memBtn.className = 'preset-btn';
  memBtn.type = 'button';
  memBtn.id = 'mem-preset-btn';

  const syncMemBtnLabel = () => {
    if (activeMemSlot !== null && memSlots[activeMemSlot]) {
      memBtn.textContent = `Mem ${activeMemSlot + 1}`;
      return;
    }
    memBtn.textContent = 'Mem';
  };
  syncMemBtnLabel();

  const memBackdrop = document.createElement('div');
  memBackdrop.className = 'share-modal-backdrop hidden';
  memBackdrop.innerHTML = `
    <div class="share-modal glass mem-modal" role="dialog" aria-modal="true" aria-label="Camera Memories">
      <div class="share-modal-header">
        <div>
          <div class="share-modal-title">Camera Memories</div>
          <div class="share-modal-sub" id="mem-modal-sub"></div>
        </div>
        <button type="button" class="share-modal-close" aria-label="Close">×</button>
      </div>
      <div class="mem-modal-list" id="mem-modal-list"></div>
    </div>
  `;
  root.appendChild(memBackdrop);

  const memSubEl = memBackdrop.querySelector('#mem-modal-sub') as HTMLElement;
  const memListEl = memBackdrop.querySelector('#mem-modal-list') as HTMLElement;
  const memCloseIconBtn = memBackdrop.querySelector('.share-modal-close') as HTMLButtonElement;

  const closeMemModal = () => {
    memBackdrop.classList.add('hidden');
    requestAnimationFrame(() => ensureTvFocus());
  };
  memCloseIconBtn.addEventListener('click', closeMemModal);
  memBackdrop.addEventListener('click', (e) => {
    if (e.target === memBackdrop) closeMemModal();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !memBackdrop.classList.contains('hidden')) closeMemModal();
  });

  const savePoseToSlot = (idx: number) => {
    const pose = actions.getCameraPose?.();
    if (!pose) return;
    memSlots[idx] = pose;
    persistMemSlots();
    activeMemSlot = idx;
    syncMemBtnLabel();
    setActivePreset('mem');
    actions.onMemApply?.();
    closeMemModal();
  };

  const renderMemModal = () => {
    const savedIndices = memSlots
      .map((s, i) => (s ? i : -1))
      .filter((i) => i >= 0);
    const nextEmpty = memSlots.findIndex((s) => s === null);
    memListEl.innerHTML = '';

    if (savedIndices.length === 0) {
      memSubEl.textContent = 'Save the current camera view as Mem 1?';
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'mem-save-btn';
      saveBtn.textContent = 'Save as Mem 1';
      saveBtn.addEventListener('click', () => savePoseToSlot(0));

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'mem-cancel-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', closeMemModal);

      memListEl.append(saveBtn, cancelBtn);
      return;
    }

    memSubEl.textContent = 'Static camera, time & weather presets';
    for (const idx of savedIndices) {
      const slot = memSlots[idx]!;
      const row = document.createElement('div');
      row.className = 'mem-slot-row';

      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = `mem-go-btn${activeMemSlot === idx ? ' active' : ''}`;
      const details: string[] = [];
      if (slot.label) details.push(slot.label);
      if (slot.season) details.push(slot.season.charAt(0).toUpperCase() + slot.season.slice(1));
      if (typeof slot.hour === 'number') details.push(formatHour(slot.hour));
      if (slot.weather?.label) details.push(slot.weather.label);
      goBtn.textContent = details.length > 0 ? `Mem ${idx + 1} · ${details.join(' · ')}` : `Go to Mem ${idx + 1}`;
      goBtn.addEventListener('click', () => {
        const slot = memSlots[idx];
        if (!slot) return;
        activeMemSlot = idx;
        syncMemBtnLabel();
        setActivePreset('mem');
        actions.onMemApply?.(slot);
        closeMemModal();
      });

      const updateBtn = document.createElement('button');
      updateBtn.type = 'button';
      updateBtn.className = 'mem-sub-btn';
      updateBtn.textContent = 'Update';
      updateBtn.title = `Overwrite Mem ${idx + 1} with current view`;
      updateBtn.addEventListener('click', () => savePoseToSlot(idx));

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'mem-sub-btn mem-clear-btn';
      clearBtn.textContent = '×';
      clearBtn.title = `Clear Mem ${idx + 1}`;
      clearBtn.setAttribute('aria-label', `Clear Mem ${idx + 1}`);
      clearBtn.addEventListener('click', () => {
        memSlots[idx] = null;
        persistMemSlots();
        if (activeMemSlot === idx) {
          activeMemSlot = null;
        }
        syncMemBtnLabel();
        renderMemModal();
      });

      row.append(goBtn, updateBtn, clearBtn);
      memListEl.appendChild(row);
    }

    if (nextEmpty >= 0) {
      const saveNextBtn = document.createElement('button');
      saveNextBtn.type = 'button';
      saveNextBtn.className = 'mem-save-btn';
      saveNextBtn.textContent = `Save current view as Mem ${nextEmpty + 1}`;
      saveNextBtn.addEventListener('click', () => savePoseToSlot(nextEmpty));
      memListEl.appendChild(saveNextBtn);
    }

    const cycleBox = document.createElement('div');
    cycleBox.className = 'mem-cycle-box';

    const cycleToggleBtn = document.createElement('button');
    cycleToggleBtn.type = 'button';
    cycleToggleBtn.className = `mem-cycle-toggle${memCycle.enabled ? ' active' : ''}`;
    cycleToggleBtn.textContent = memCycle.enabled ? 'Cycle Memories: On' : 'Cycle Memories: Off';
    cycleToggleBtn.addEventListener('click', () => {
      memCycle.enabled = !memCycle.enabled;
      persistMemCycle();
      if (memCycle.enabled && activeMemSlot === null && savedIndices.length > 0) {
        applyMemSlotByIndex(savedIndices[0]);
      }
      scheduleMemCycle();
      renderMemModal();
    });

    const periodRow = document.createElement('div');
    periodRow.className = 'mem-cycle-periods';
    for (const p of MEM_CYCLE_PERIODS) {
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = `mem-cycle-period${memCycle.periodMs === p.ms ? ' active' : ''}`;
      pBtn.textContent = p.label;
      pBtn.addEventListener('click', () => {
        memCycle.periodMs = p.ms;
        persistMemCycle();
        scheduleMemCycle();
        renderMemModal();
      });
      periodRow.appendChild(pBtn);
    }

    cycleBox.append(cycleToggleBtn, periodRow);
    memListEl.appendChild(cycleBox);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'mem-cancel-btn';
    cancelBtn.textContent = 'Close';
    cancelBtn.addEventListener('click', closeMemModal);
    memListEl.appendChild(cancelBtn);
  };

  memBtn.addEventListener('click', () => {
    renderMemModal();
    memBackdrop.classList.remove('hidden');
    requestAnimationFrame(() => {
      const firstBtn = memListEl.querySelector('button') as HTMLButtonElement | null;
      firstBtn?.focus();
    });
  });
  scheduleMemCycle();

  const presetBar = document.createElement('nav');
  presetBar.className = 'preset-bar glass';
  const presetButtons = new Map<string, HTMLButtonElement>();
  for (const p of presets) {
    if (p.id === 'tour') {
      presetBar.appendChild(memBtn);
    }
    const btn = document.createElement('button');
    btn.className = 'preset-btn';
    btn.type = 'button';
    btn.textContent = p.label;
    btn.addEventListener('click', () => {
      activeMemSlot = null;
      syncMemBtnLabel();
      setActivePreset(p.id);
      actions.onPresetSelect(p);
    });
    presetBar.appendChild(btn);
    presetButtons.set(p.id, btn);
  }
  root.appendChild(presetBar);

  const setActivePreset = (presetId: string) => {
    presetButtons.forEach((btn, id) => btn.classList.toggle('active', id === presetId));
    memBtn.classList.toggle('active', presetId === 'mem');
  };
  setActivePreset(initialState.presetId);

  const hintEl = document.createElement('div');
  hintEl.className = 'controls-hint';
  hintEl.textContent = 'Drag to orbit · Scroll to zoom · Right-drag to pan';
  root.appendChild(hintEl);

  const projVec = new THREE.Vector3();

  // D-pad / keyboard spatial navigation so every menu control is reachable on TV & Plex
  const getFocusableUiElements = (): HTMLElement[] => {
    const candidates = Array.from(
      root.querySelectorAll<HTMLElement>('button, a[href], input')
    );
    return candidates.filter((el) => {
      if ((el as HTMLButtonElement).disabled) return false;
      if (panel.classList.contains('collapsed') && el.closest('.panel-body')) return false;
      if (el.closest('.hidden')) return false;
      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        el.style.opacity === '0' ||
        style.pointerEvents === 'none'
      ) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  };

  const moveFocusSpatial = (
    dir: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
    ev: KeyboardEvent
  ) => {
    const focusables = getFocusableUiElements();
    if (focusables.length === 0) return;

    const active = document.activeElement as HTMLElement | null;
    if (!active || !root.contains(active) || !focusables.includes(active)) {
      ev.preventDefault();
      const initial =
        (presetBar.querySelector('.preset-btn.active') as HTMLElement | null) ??
        fsBtn ??
        focusables[0];
      initial.focus();
      return;
    }

    if (active === timeSlider && (dir === 'ArrowLeft' || dir === 'ArrowRight')) {
      return;
    }

    const cur = active.getBoundingClientRect();
    const cx = cur.left + cur.width * 0.5;
    const cy = cur.top + cur.height * 0.5;

    const findBest = (requireSameRow: boolean): HTMLElement | null => {
      let candidate: HTMLElement | null = null;
      let bestScore = Infinity;
      for (const el of focusables) {
        if (el === active) continue;
        const r = el.getBoundingClientRect();
        const tx = r.left + r.width * 0.5;
        const ty = r.top + r.height * 0.5;

        let dPrimary = 0;
        let dPerp = 0;
        if (dir === 'ArrowRight') {
          if (tx <= cx + 2) continue;
          const sameRow = r.bottom > cur.top + 2 && r.top < cur.bottom - 2;
          if (requireSameRow && !sameRow) continue;
          dPrimary = tx - cx;
          dPerp = r.bottom < cur.top ? cur.top - r.bottom : r.top > cur.bottom ? r.top - cur.bottom : 0;
        } else if (dir === 'ArrowLeft') {
          if (tx >= cx - 2) continue;
          const sameRow = r.bottom > cur.top + 2 && r.top < cur.bottom - 2;
          if (requireSameRow && !sameRow) continue;
          dPrimary = cx - tx;
          dPerp = r.bottom < cur.top ? cur.top - r.bottom : r.top > cur.bottom ? r.top - cur.bottom : 0;
        } else if (dir === 'ArrowDown') {
          if (ty <= cy + 2) continue;
          dPrimary = ty - cy;
          dPerp = r.right < cur.left ? cur.left - r.right : r.left > cur.right ? r.left - cur.right : 0;
        } else {
          if (ty >= cy - 2) continue;
          dPrimary = cy - ty;
          dPerp = r.right < cur.left ? cur.left - r.right : r.left > cur.right ? r.left - cur.right : 0;
        }

        const perpWeight = dir === 'ArrowLeft' || dir === 'ArrowRight' ? 5 : 4;
        const score = dPrimary + dPerp * perpWeight;
        if (score < bestScore) {
          bestScore = score;
          candidate = el;
        }
      }
      return candidate;
    };

    let best: HTMLElement | null = null;
    if (dir === 'ArrowLeft' || dir === 'ArrowRight') {
      best = findBest(true);
      // Only fall back across rows if leaving the panel horizontally (e.g. Left from panel to Fullscreen)
      if (!best && (dir === 'ArrowLeft' || !active.closest('.controls-panel'))) {
        const fallback = findBest(false);
        if (fallback && !(fallback.closest('.controls-panel') && active.closest('.controls-panel'))) {
          best = fallback;
        }
      }
    } else {
      best = findBest(false);
    }

    if (best) {
      ev.preventDefault();
      best.focus();
      best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  const isTvDevice =
    document.body.classList.contains('cast-tv-mode') ||
    /shield|android tv|googletv|smarttv|smart-tv|bravia|apple tv|webos|tizen|plex/i.test(
      navigator.userAgent
    );

  const ensureTvFocus = () => {
    if (!isTvDevice || document.body.classList.contains('clock-view')) return;
    const focusables = getFocusableUiElements();
    if (focusables.length === 0) return;
    const active = document.activeElement as HTMLElement | null;
    if (!active || !root.contains(active) || !focusables.includes(active)) {
      const initial =
        (presetBar.querySelector('.preset-btn.active') as HTMLElement | null) ??
        fsBtn ??
        focusables[0];
      initial.focus();
    }
  };

  if (isTvDevice) {
    requestAnimationFrame(() => ensureTvFocus());
  }

  window.addEventListener(
    'keydown',
    (ev) => {
      const dpadDir: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | null =
        ev.key === 'ArrowUp' || ev.keyCode === 19
          ? 'ArrowUp'
          : ev.key === 'ArrowDown' || ev.keyCode === 20
            ? 'ArrowDown'
            : ev.key === 'ArrowLeft' || ev.keyCode === 21
              ? 'ArrowLeft'
              : ev.key === 'ArrowRight' || ev.keyCode === 22
                ? 'ArrowRight'
                : null;
      if (dpadDir) {
        if (document.body.classList.contains('clock-view')) {
          ev.preventDefault();
          setClockView(false);
          return;
        }
        resetIdleTimer();
        moveFocusSpatial(dpadDir, ev);
        return;
      }
      if (ev.key === 'Select' || ev.keyCode === 23) {
        if (document.body.classList.contains('clock-view')) {
          ev.preventDefault();
          setClockView(false);
          return;
        }
        const active = document.activeElement as HTMLElement | null;
        if (active && root.contains(active)) {
          ev.preventDefault();
          active.click();
        } else {
          ensureTvFocus();
        }
      }
    },
    { capture: true }
  );

  return {
    updatePoiPositions: (camera: THREE.Camera) => {
      if (document.body.classList.contains('clock-view')) {
        updateClockDigits();
      }
      if (!labelsVisible || document.body.classList.contains('tv-fullscreen')) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      poiElements.forEach(({ el, poi }) => {
        projVec.set(poi.x, poi.y, poi.z).project(camera);
        if (projVec.z > 1 || projVec.z < -1) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          return;
        }
        const sx = (projVec.x * 0.5 + 0.5) * w;
        const sy = (-projVec.y * 0.5 + 0.5) * h;
        const inBounds = sx > 30 && sx < w - 30 && sy > 30 && sy < h - 75;
        el.style.setProperty('--px', `${sx.toFixed(1)}px`);
        el.style.setProperty('--py', `${sy.toFixed(1)}px`);
        el.style.opacity = inBounds ? (selectedPoiId && selectedPoiId !== poi.id ? '0.72' : '1') : '0';
        el.style.pointerEvents = inBounds ? 'auto' : 'none';
      });
    },
    setActivePreset,
    setAutoOrbitMode: (mode: AutoOrbitMode) => {
      autoOrbitMode = mode;
      syncOrbitBtn();
    },
    setTourPoi: (poi: PoiData | null) => {
      if (poi) {
        showPoiCard(poi);
      } else {
        infoCard.classList.add('hidden');
        selectedPoiId = null;
        poiElements.forEach(({ el }) => el.classList.remove('selected'));
      }
    },
    setPanelCollapsed: (collapsed: boolean) => {
      panel.classList.toggle('collapsed', collapsed);
      toggleBtn.textContent = collapsed ? '▸' : '▾';
    },
    syncState: syncVisualControls,
    syncClockWeather: syncClockWeatherOnly,
    setChristmasActive: (active: boolean) => {
      christmasActive = active;
      christmasBtn.classList.toggle('active', active);
      document.body.classList.toggle('christmas-mode', active);
    },
    setChristmasAvailable: () => {
      christmasBtn.style.display = '';
    },
    setNightFactor: (_nightFactor: number) => {
      applyClockColors();
    },
    hideHint: () => {
      hintEl.classList.add('fade');
    },
    setLoadingProgress: (pct: number, msg?: string) => {
      const fill = loadingEl.querySelector('#loading-fill') as HTMLElement;
      fill.style.width = `${pct}%`;
      if (msg) {
        (loadingEl.querySelector('#loading-msg') as HTMLElement).textContent = msg;
      }
    },
    hideLoading: () => {
      loadingEl.classList.add('hidden');
    },
  };
}
