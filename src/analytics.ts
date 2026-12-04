/**
 * analytics.ts — Isolated, fail-silent visitor telemetry for Mill View.
 * Logs visits to the same private Supabase analytics backend used by
 * the Weather Dashboard admin console (filtered under env = "mill-view").
 */

const SUPABASE_URL = 'https://kfxvxehzbtdiflwjcpmo.supabase.co';
const SUPABASE_KEY = 'sb_publishable_uLs2WDllT95YH15WEzjqFw_O9_nkT8v';
const VISITOR_KEY = 'ambient_visitor_id';
const OWNER_KEY = 'ambient_analytics_owner';

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, val: string): void {
  try {
    window.localStorage.setItem(key, val);
  } catch {
    // ignore storage errors
  }
}

function generateUuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // fallback below
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function handleOwnerParam(): void {
  try {
    const params = new URLSearchParams(window.location.search || '');
    if (!params.has('owner')) return;
    const val = (params.get('owner') || '').toLowerCase().trim();
    if (val === '1' || val === 'true') {
      safeSet(OWNER_KEY, 'true');
    } else if (val === '0' || val === 'false') {
      window.localStorage.removeItem(OWNER_KEY);
    }
    params.delete('owner');
    const nextQuery = params.toString();
    const nextUrl =
      window.location.pathname +
      (nextQuery ? '?' + nextQuery : '') +
      (window.location.hash || '');
    window.history.replaceState(window.history.state, '', nextUrl);
  } catch {
    // ignore
  }
}

function isOwnerDevice(): boolean {
  return (
    safeGet(OWNER_KEY) === 'true' ||
    safeGet('ambient_admin_unlocked') === 'true'
  );
}

function detectEnv(): string {
  try {
    const proto = window.location.protocol || '';
    const host = (window.location.hostname || '').toLowerCase();
    if (
      proto === 'file:' ||
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      /^192\.168\./.test(host) ||
      /^10\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return 'local';
    }
    return 'mill-view';
  } catch {
    return 'mill-view';
  }
}

function detectDevice(isCastTv: boolean) {
  const uaRaw = navigator.userAgent || '';
  const ua = uaRaw.toLowerCase();
  const isTv =
    isCastTv ||
    /shield|android tv|googletv|smarttv|smart-tv|bravia|apple tv|webos|tizen|plex/i.test(uaRaw);
  const touchPoints = Number(navigator.maxTouchPoints || 0);
  const minScreen = Math.min(window.screen?.width || 0, window.screen?.height || 0);
  const isIpad = ua.includes('ipad') || (ua.includes('macintosh') && touchPoints > 1);
  const isTablet =
    isIpad ||
    (ua.includes('android') && !ua.includes('mobile') && minScreen >= 600) ||
    ua.includes('tablet');
  const isMobile =
    !isTablet &&
    (ua.includes('iphone') ||
      ua.includes('ipod') ||
      (ua.includes('android') && ua.includes('mobile')) ||
      ua.includes('mobile'));

  const deviceType = isCastTv
    ? 'cast_receiver'
    : isTv
    ? 'tv'
    : isTablet
    ? 'tablet'
    : isMobile
    ? 'mobile'
    : 'desktop';

  let deviceOs = 'Other';
  if (isCastTv && !ua.includes('android')) deviceOs = 'CastOS';
  else if (ua.includes('iphone') || ua.includes('ipod')) deviceOs = 'iOS';
  else if (isIpad) deviceOs = 'iPadOS';
  else if (isTv && ua.includes('android')) deviceOs = 'Android TV';
  else if (ua.includes('tizen')) deviceOs = 'Tizen';
  else if (ua.includes('webos')) deviceOs = 'webOS';
  else if (ua.includes('android')) deviceOs = 'Android';
  else if (ua.includes('windows')) deviceOs = 'Windows';
  else if (ua.includes('mac os')) deviceOs = 'macOS';
  else if (ua.includes('linux')) deviceOs = 'Linux';

  let deviceBrowser = 'Other';
  if (ua.includes('edg/')) deviceBrowser = 'Edge';
  else if (ua.includes('chrome/') || ua.includes('crios/')) deviceBrowser = 'Chrome';
  else if (ua.includes('firefox/') || ua.includes('fxios/')) deviceBrowser = 'Firefox';
  else if (ua.includes('safari/')) deviceBrowser = 'Safari';

  const screenRes =
    window.screen && window.screen.width && window.screen.height
      ? `${window.screen.width}x${window.screen.height}`
      : null;

  return {
    deviceType,
    deviceOs,
    deviceBrowser,
    deviceModel: null as string | null,
    isPwa: window.matchMedia?.('(display-mode: standalone)').matches ?? false,
    isTvLayout: isTv,
    screenRes,
  };
}

function callRpc(fnName: string, body: Record<string, unknown>, useKeepalive = false): Promise<void> {
  try {
    const opts: RequestInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
      },
      body: JSON.stringify(body),
    };
    if (useKeepalive) opts.keepalive = true;
    return fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, opts)
      .then(() => undefined)
      .catch(() => undefined);
  } catch {
    return Promise.resolve();
  }
}

export function initAnalytics(isCastTv: boolean): void {
  try {
    handleOwnerParam();

    let visitorId = safeGet(VISITOR_KEY);
    if (!visitorId) {
      visitorId = generateUuid();
      safeSet(VISITOR_KEY, visitorId);
    }
    const sessionId = generateUuid();
    const env = detectEnv();
    const dev = detectDevice(isCastTv);

    let referrer: string | null = null;
    try {
      if (document.referrer) {
        const u = new URL(document.referrer);
        if (u.hostname && u.hostname !== window.location.hostname) {
          referrer = u.hostname.slice(0, 120);
        }
      }
    } catch {
      // ignore
    }

    let timezone: string | null = null;
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
      // ignore
    }

    let visitLogged = false;
    let visibleSince: number | null = document.visibilityState === 'visible' ? Date.now() : null;
    let accumulatedMs = 0;
    let lastReportedDuration = 0;

    const getActiveDurationSec = () => {
      const liveMs = visibleSince !== null ? Math.max(0, Date.now() - visibleSince) : 0;
      return Math.round((accumulatedMs + liveMs) / 1000);
    };

    const sendUpdate = (fields: Record<string, unknown>, useKeepalive = false) => {
      if (!visitLogged) return;
      void callRpc(
        'update_analytics_session',
        {
          p_session_id: sessionId,
          p_visitor_id: visitorId,
          p_is_owner: isOwnerDevice(),
          ...fields,
        },
        useKeepalive
      );
    };

    void callRpc('log_analytics_visit', {
      p_session_id: sessionId,
      p_visitor_id: visitorId,
      p_env: env,
      p_app_version: 'mill-view',
      p_is_owner: isOwnerDevice(),
      p_device_type: dev.deviceType,
      p_device_os: dev.deviceOs,
      p_device_browser: dev.deviceBrowser,
      p_device_model: dev.deviceModel,
      p_is_pwa: dev.isPwa,
      p_is_tv_layout: dev.isTvLayout,
      p_screen_res: dev.screenRes,
      p_referrer: referrer,
      p_timezone: timezone,
      p_language: navigator.language ? String(navigator.language).slice(0, 30) : null,
      p_geo_country: null,
      p_geo_country_code: null,
      p_geo_region: null,
      p_geo_city: null,
      p_loc_name: 'Dunkirk Mills (3D)',
      p_loc_postcode: 'GL5 5HH',
      p_loc_lat: 51.7037,
      p_loc_lon: -2.2266,
      p_loc_locked: false,
      p_used_cast: isCastTv,
      p_cast_mode: isCastTv ? 'receiver' : null,
    }).then(() => {
      visitLogged = true;
    });

    window.setInterval(() => {
      if (document.visibilityState !== 'visible' || !visitLogged) return;
      const sec = getActiveDurationSec();
      if (sec > lastReportedDuration && sec <= 86400) {
        lastReportedDuration = sec;
        sendUpdate({ p_duration_sec: sec });
      }
    }, 60000);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (visibleSince !== null) {
          accumulatedMs += Math.max(0, Date.now() - visibleSince);
          visibleSince = null;
        }
        const sec = getActiveDurationSec();
        if (sec > lastReportedDuration || sec > 0) {
          lastReportedDuration = Math.max(lastReportedDuration, sec);
          sendUpdate({ p_duration_sec: sec }, true);
        }
      } else if (document.visibilityState === 'visible') {
        if (visibleSince === null) visibleSince = Date.now();
      }
    });

    window.addEventListener('pagehide', () => {
      const sec = getActiveDurationSec();
      if (sec > 0 || visitLogged) {
        sendUpdate({ p_duration_sec: sec }, true);
      }
    });
  } catch {
    // fail-silent
  }
}
