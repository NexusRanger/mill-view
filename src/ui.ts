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
}

export type WindowLightsMode = 'many' | 'some' | 'few';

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
  getCastUrl?: () => string;
  onCastActiveChange?: (active: boolean, send?: (msg: string) => void) => void;
}

export interface UIController {
  updatePoiPositions: (camera: THREE.Camera) => void;
  setActivePreset: (presetId: string) => void;
  setTourPoi: (poi: PoiData | null) => void;
  setPanelCollapsed: (collapsed: boolean) => void;
  syncState: (hour: number, season: Season, weather: WeatherState, statusText?: string) => void;
  setChristmasActive: (active: boolean) => void;
  setChristmasAvailable: (available: boolean) => void;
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

  const loadingEl = document.createElement('div');
  loadingEl.className = 'loading-overlay';
  loadingEl.innerHTML = `
    <div class="loading-title">Dunkirk Mills 3D</div>
    <div class="loading-sub" id="loading-msg">Loading terrain & architecture...</div>
    <div class="loading-bar"><div class="loading-bar-fill" id="loading-fill"></div></div>
  `;
  root.appendChild(loadingEl);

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
  window.addEventListener('pointerdown', resetIdleTimer, { passive: true });
  window.addEventListener('pointermove', resetIdleTimer, { passive: true });
  window.addEventListener('keydown', resetIdleTimer, { passive: true });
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
          <button type="button" class="cast-btn" id="cast-btn" title="Cast to TV">
            <span class="cast-glow-dot"></span>
            <svg class="cast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" />
              <line x1="2" y1="20" x2="2.01" y2="20" />
            </svg>
            <span id="cast-label">Cast</span>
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
  const castBtn = panel.querySelector('#cast-btn') as HTMLButtonElement;
  const castLabel = panel.querySelector('#cast-label') as HTMLElement;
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
  christmasBtn.style.display = initialState.christmasAvailable ? '' : 'none';
  christmasBtn.addEventListener('click', () => {
    christmasActive = !christmasActive;
    christmasBtn.classList.toggle('active', christmasActive);
    document.body.classList.toggle('christmas-mode', christmasActive);
    if (christmasActive) setNowActive(false);
    actions.onChristmasToggle(christmasActive);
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

  // Google Cast (Custom Receiver ID 840C53EC) + Presentation API fallback
  {
    const CAST_APP_ID = '840C53EC';
    const CAST_NAMESPACE = 'urn:x-cast:com.millview.state';

    interface CastSessionLike {
      sendMessage: (ns: string, msg: unknown) => Promise<void>;
      endSession: (stopCasting: boolean) => void;
    }
    interface CastContextLike {
      setOptions: (opts: {
        receiverApplicationId: string;
        autoJoinPolicy?: string;
        resumeSavedSession?: boolean;
      }) => void;
      addEventListener: (
        type: string,
        fn: (ev: { sessionState?: string; castState?: string }) => void
      ) => void;
      getCurrentSession: () => CastSessionLike | null;
      getCastState?: () => string;
      endCurrentSession?: (stopCasting: boolean) => void;
      requestSession: () => Promise<void>;
    }
    interface CastWindow extends Window {
      __gCastReady?: boolean;
      cast?: {
        framework?: {
          CastContext: { getInstance: () => CastContextLike };
          CastContextEventType: {
            SESSION_STATE_CHANGED: string;
            CAST_STATE_CHANGED?: string;
          };
          CastState?: {
            NO_DEVICES_AVAILABLE: string;
            NOT_CONNECTED: string;
            CONNECTING: string;
            CONNECTED: string;
          };
          SessionState: {
            SESSION_STARTED: string;
            SESSION_RESUMED: string;
            SESSION_ENDED: string;
          };
        };
      };
      chrome?: {
        cast?: {
          AutoJoinPolicy: { ORIGIN_SCOPED: string; TAB_AND_ORIGIN_SCOPED?: string };
        };
      };
    }
    const cw = window as CastWindow;
    let castContext: CastContextLike | null = null;
    let castConnecting = false;
    let presConn: { send: (msg: string) => void; close: () => void; onclose: (() => void) | null } | null = null;

    const setCastUiActive = (active: boolean, send?: (msg: string) => void) => {
      castConnecting = false;
      castBtn.classList.toggle('active', active);
      castLabel.textContent = active ? 'Casting' : 'Cast';
      actions.onCastActiveChange?.(active, send);
    };

    const initCastSender = () => {
      const fw = cw.cast?.framework;
      if (!fw?.CastContext || castContext) return;
      const ctx = fw.CastContext.getInstance();
      ctx.setOptions({
        receiverApplicationId: CAST_APP_ID,
        autoJoinPolicy:
          cw.chrome?.cast?.AutoJoinPolicy.TAB_AND_ORIGIN_SCOPED ??
          cw.chrome?.cast?.AutoJoinPolicy.ORIGIN_SCOPED,
        resumeSavedSession: false,
      });
      ctx.addEventListener(fw.CastContextEventType.SESSION_STATE_CHANGED, (ev) => {
        const s = ev.sessionState;
        if (s === fw.SessionState.SESSION_STARTED || s === fw.SessionState.SESSION_RESUMED) {
          const session = ctx.getCurrentSession();
          setCastUiActive(true, (raw) => {
            if (!session) return;
            try {
              session.sendMessage(CAST_NAMESPACE, JSON.parse(raw)).catch(() => undefined);
            } catch {
              session.sendMessage(CAST_NAMESPACE, raw).catch(() => undefined);
            }
          });
        } else if (s === fw.SessionState.SESSION_ENDED) {
          setCastUiActive(false);
        }
      });
      if (fw.CastContextEventType.CAST_STATE_CHANGED && fw.CastState) {
        const cs = fw.CastState;
        ctx.addEventListener(fw.CastContextEventType.CAST_STATE_CHANGED, (ev) => {
          if (ev.castState === cs.CONNECTING) {
            castConnecting = true;
            castLabel.textContent = 'Connecting…';
          } else if (ev.castState === cs.NOT_CONNECTED || ev.castState === cs.NO_DEVICES_AVAILABLE) {
            if (castConnecting || castBtn.classList.contains('active')) {
              setCastUiActive(false);
            }
          }
        });
      }
      castContext = ctx;
    };

    if (cw.cast?.framework?.CastContext || cw.__gCastReady) {
      initCastSender();
    }
    window.addEventListener('gcast-ready', () => initCastSender());

    castBtn.addEventListener('click', async () => {
      if (!castContext && cw.cast?.framework?.CastContext) initCastSender();
      if (castContext) {
        const activeSession = castContext.getCurrentSession();
        if (activeSession || castConnecting) {
          try {
            activeSession?.endSession(true);
            castContext.endCurrentSession?.(true);
          } catch {
            // ignore
          }
          setCastUiActive(false);
          return;
        }
        castConnecting = true;
        castLabel.textContent = 'Connecting…';
        try {
          await Promise.race([
            castContext.requestSession(),
            new Promise<never>((_, reject) =>
              window.setTimeout(() => reject({ code: 'timeout' }), 20000)
            ),
          ]);
        } catch (err) {
          const code = typeof err === 'string' ? err : (err as { code?: string })?.code;
          setCastUiActive(false);
          if (code && code !== 'cancel') {
            liveStatus.textContent =
              code === 'timeout' ? 'Cast timed out — try again' : `Cast unavailable (${code})`;
          }
        }
        return;
      }

      if (presConn) {
        presConn.close();
        presConn = null;
        setCastUiActive(false);
        return;
      }

      const PresReq = (
        window as unknown as {
          PresentationRequest?: new (url: string) => {
            start: () => Promise<{ send: (msg: string) => void; close: () => void; onclose: (() => void) | null }>;
          };
        }
      ).PresentationRequest;
      if (PresReq && actions.getCastUrl) {
        try {
          const req = new PresReq(actions.getCastUrl());
          const conn = await req.start();
          presConn = conn;
          conn.onclose = () => {
            presConn = null;
            setCastUiActive(false);
          };
          setCastUiActive(true, (msg) => conn.send(msg));
        } catch {
          // User dismissed picker or no presentation display available
        }
      } else {
        liveStatus.textContent = 'Open in Chrome to cast to TV';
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

  const presetBar = document.createElement('nav');
  presetBar.className = 'preset-bar glass';
  const presetButtons = new Map<string, HTMLButtonElement>();
  for (const p of presets) {
    const btn = document.createElement('button');
    btn.className = 'preset-btn';
    btn.type = 'button';
    btn.textContent = p.label;
    btn.addEventListener('click', () => {
      setActivePreset(p.id);
      actions.onPresetSelect(p);
    });
    presetBar.appendChild(btn);
    presetButtons.set(p.id, btn);
  }
  root.appendChild(presetBar);

  const setActivePreset = (presetId: string) => {
    presetButtons.forEach((btn, id) => btn.classList.toggle('active', id === presetId));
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

    let best: HTMLElement | null = null;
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
        dPrimary = tx - cx;
        dPerp = r.bottom < cur.top ? cur.top - r.bottom : r.top > cur.bottom ? r.top - cur.bottom : 0;
      } else if (dir === 'ArrowLeft') {
        if (tx >= cx - 2) continue;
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

      const score = dPrimary + dPerp * 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (best) {
      ev.preventDefault();
      best.focus();
      best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  window.addEventListener('keydown', (ev) => {
    if (
      ev.key === 'ArrowUp' ||
      ev.key === 'ArrowDown' ||
      ev.key === 'ArrowLeft' ||
      ev.key === 'ArrowRight'
    ) {
      moveFocusSpatial(ev.key, ev);
      return;
    }
    if (ev.key === 'Select' || ev.keyCode === 23) {
      const active = document.activeElement as HTMLElement | null;
      if (active && root.contains(active)) {
        ev.preventDefault();
        active.click();
      }
    }
  });

  return {
    updatePoiPositions: (camera: THREE.Camera) => {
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
    setChristmasActive: (active: boolean) => {
      christmasActive = active;
      christmasBtn.classList.toggle('active', active);
      document.body.classList.toggle('christmas-mode', active);
    },
    setChristmasAvailable: (available: boolean) => {
      christmasBtn.style.display = available ? '' : 'none';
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
