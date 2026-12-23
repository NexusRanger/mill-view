import type { Season, WeatherCondition, WeatherState } from './types';

export const DEFAULT_WEATHER: WeatherState = {
  condition: 'partly_cloudy',
  cloudCover: 0.28,
  windSpeedKmh: 9,
  precipIntensity: 0,
  isSnow: false,
  fogBoost: 0.10,
  label: 'Crisp Dusk',
  isLiveNow: false,
};

export const PRESET_WEATHERS: Record<'sun' | 'clear' | 'mist' | 'rain' | 'snow', WeatherState> = {
  sun: {
    condition: 'clear',
    cloudCover: 0.02,
    windSpeedKmh: 7,
    precipIntensity: 0,
    isSnow: false,
    isSunny: true,
    fogBoost: 0.0,
    label: 'Sunny',
    isLiveNow: false,
  },
  clear: {
    condition: 'clear',
    cloudCover: 0.08,
    windSpeedKmh: 8,
    precipIntensity: 0,
    isSnow: false,
    isSunny: false,
    fogBoost: 0.02,
    label: 'Clear',
    isLiveNow: false,
  },
  mist: {
    condition: 'fog',
    cloudCover: 0.62,
    windSpeedKmh: 6,
    precipIntensity: 0,
    isSnow: false,
    fogBoost: 0.96,
    label: 'Valley Mist',
    isLiveNow: false,
  },
  rain: {
    condition: 'rain',
    cloudCover: 0.92,
    windSpeedKmh: 22,
    precipIntensity: 0.65,
    isSnow: false,
    fogBoost: 0.45,
    label: 'Rain',
    isLiveNow: false,
  },
  snow: {
    condition: 'snow',
    cloudCover: 0.85,
    windSpeedKmh: 12,
    precipIntensity: 0.62,
    isSnow: true,
    fogBoost: 0.42,
    label: 'Snow',
    isLiveNow: false,
  },
};

export function getUkNowTimeAndSeason(): {
  hour: number;
  timeStr: string;
  season: Season;
} {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: '2-digit',
    minute: '2-digit',
    month: 'numeric',
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  let hh = get('hour');
  if (hh === 24) hh = 0;
  const mm = get('minute');
  const month = get('month');

  const season: Season =
    month === 12 || month <= 2
      ? 'winter'
      : month <= 5
      ? 'spring'
      : month <= 8
      ? 'summer'
      : 'autumn';

  const hour = hh + mm / 60;
  const timeStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  return { hour, timeStr, season };
}

/** UK calendar date (Europe/London) used for seasonal Christmas availability. */
export function getUkMonthDay(): { month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date());
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { month: get('month'), day: get('day') };
}

/** Christmas button is available 18 Dec – 1 Jan (gone from 2 Jan). */
export function isChristmasSeason(): boolean {
  const { month, day } = getUkMonthDay();
  return (month === 12 && day >= 18) || (month === 1 && day <= 1);
}

/** Christmas mode switches on by default 24 – 28 Dec. */
export function isChristmasDefaultOn(): boolean {
  const { month, day } = getUkMonthDay();
  return month === 12 && day >= 24 && day <= 28;
}

function mapWmoCode(
  code: number,
  cloudPct: number,
  rainMm: number,
  snowCm: number
): { condition: WeatherCondition; desc: string; precipIntensity: number; isSnow: boolean; fogBoost: number } {
  if (code >= 95) {
    return {
      condition: 'storm',
      desc: 'Thunderstorm',
      precipIntensity: 0.95,
      isSnow: false,
      fogBoost: 0.55,
    };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86 || snowCm > 0.05) {
    const heavy = code === 75 || code === 86 || snowCm > 0.4;
    return {
      condition: 'snow',
      desc: heavy ? 'Heavy Snow' : 'Snow',
      precipIntensity: heavy ? 0.85 : 0.52,
      isSnow: true,
      fogBoost: 0.45,
    };
  }
  if (
    (code >= 51 && code <= 67) ||
    (code >= 80 && code <= 82) ||
    rainMm > 0.05
  ) {
    const heavy = code === 65 || code === 82 || rainMm >= 2.0;
    const light = code <= 55 || (code === 61 && rainMm < 0.8);
    return {
      condition: heavy ? 'heavy_rain' : 'rain',
      desc: heavy ? 'Heavy Rain' : light ? 'Light Rain' : 'Rain',
      precipIntensity: heavy ? 0.92 : light ? 0.42 : 0.68,
      isSnow: false,
      fogBoost: heavy ? 0.55 : 0.38,
    };
  }
  if (code === 45 || code === 48) {
    return {
      condition: 'fog',
      desc: 'Valley Fog',
      precipIntensity: 0,
      isSnow: false,
      fogBoost: 0.82,
    };
  }
  if (code === 3 || cloudPct >= 78) {
    return {
      condition: 'overcast',
      desc: 'Overcast',
      precipIntensity: 0,
      isSnow: false,
      fogBoost: 0.24,
    };
  }
  if (code === 1 || code === 2 || cloudPct >= 25) {
    return {
      condition: 'partly_cloudy',
      desc: 'Partly Cloudy',
      precipIntensity: 0,
      isSnow: false,
      fogBoost: 0.14,
    };
  }
  return {
    condition: 'clear',
    desc: 'Clear',
    precipIntensity: 0,
    isSnow: false,
    fogBoost: 0.1,
  };
}

let lastKnownTempC: number | undefined;
let lastKnownOutlook: string | undefined;

function buildDayOutlook(
  isRainingNow: boolean,
  isSnowNow: boolean,
  cloudCover: number,
  hourly: { time?: string[]; precipitation?: number[]; precipitation_probability?: number[]; weather_code?: number[] } | undefined,
  currentIso: string | undefined
): string {
  const times = hourly?.time;
  const precips = hourly?.precipitation;
  const probs = hourly?.precipitation_probability;
  const codes = hourly?.weather_code;
  const { hour } = getUkNowTimeAndSeason();
  const isNightLookahead = hour >= 16.5 || hour < 6.0;
  const clearDryLabel = isNightLookahead ? 'Dry & clear' : 'Dry & bright';
  if (!Array.isArray(times) || times.length === 0) {
    return isSnowNow ? 'Snowy conditions' : isRainingNow ? 'Rainy conditions' : cloudCover < 0.35 ? clearDryLabel : 'Dry now';
  }

  const curPrefix = typeof currentIso === 'string' ? currentIso.slice(0, 13) : '';
  let startIdx = curPrefix ? times.findIndex((t) => t.startsWith(curPrefix)) : -1;
  if (startIdx < 0) startIdx = 0;

  const horizon = 7; // next ~6-7 hours
  let wetHours = 0;
  let snowHours = 0;
  let firstWetOffset = -1;
  let sunnyHours = 0;

  for (let i = 1; i <= horizon && startIdx + i < times.length; i++) {
    const idx = startIdx + i;
    const p = Number(precips?.[idx] ?? 0);
    const pr = Number(probs?.[idx] ?? 0);
    const c = Number(codes?.[idx] ?? 1);
    const isSnowCode = (c >= 71 && c <= 77) || c === 85 || c === 86;
    const isRainCode = (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95;
    const isWet = p >= 0.15 || pr >= 55 || isRainCode || isSnowCode;
    if (isSnowCode) snowHours++;
    if (isWet) {
      wetHours++;
      if (firstWetOffset < 0) firstWetOffset = i;
    } else if (c <= 1) {
      sunnyHours++;
    }
  }

  if (isSnowNow || snowHours >= 2) {
    return wetHours <= 2 ? 'Snow, clearing later' : 'Wintry / snow ahead';
  }
  if (isRainingNow) {
    if (wetHours <= 2) return 'Rain, dry soon';
    if (wetHours >= 5) return 'Wet day ahead';
    return 'Showery for a while';
  }
  if (wetHours === 0) {
    return sunnyHours >= 3 || cloudCover < 0.35 ? clearDryLabel : 'Dry for hours';
  }
  if (firstWetOffset >= 1 && firstWetOffset <= 2) {
    return wetHours >= 4 ? 'Rain soon, wet spell' : 'Rain arriving soon';
  }
  return wetHours >= 4 ? 'Dry now, wet later' : 'Dry now, rain later';
}

export async function fetchLiveWeatherAtDunkirk(): Promise<{
  weather: WeatherState;
  hour: number;
  season: Season;
  timeStr: string;
}> {
  const { hour, timeStr, season } = getUkNowTimeAndSeason();
  const url =
    'https://api.open-meteo.com/v1/forecast?latitude=51.7032&longitude=-2.2259' +
    '&current=temperature_2m,relative_humidity_2m,precipitation,rain,snowfall,weather_code,cloud_cover,wind_speed_10m' +
    '&hourly=precipitation,precipitation_probability,weather_code&forecast_days=2' +
    '&timezone=Europe%2FLondon';

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const hasAbort = typeof AbortController !== 'undefined';
      const controller = hasAbort && attempt === 0 ? new AbortController() : null;
      const timer = controller ? window.setTimeout(() => controller.abort(), 15000) : null;
      const resp = await fetch(url, controller ? { signal: controller.signal } : undefined);
      if (timer !== null) window.clearTimeout(timer);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const cur = data.current ?? {};
      const code = Number(cur.weather_code ?? 1);
      const cloudPct = Number(cur.cloud_cover ?? 40);
      const windKmh = Number(cur.wind_speed_10m ?? 10);
      const tempC = Number(cur.temperature_2m ?? 10);
      const rainMm = Number(cur.rain ?? cur.precipitation ?? 0);
      const snowCm = Number(cur.snowfall ?? 0);
      const humidity = Number(cur.relative_humidity_2m ?? 75);

      lastKnownTempC = tempC;
      const mapped = mapWmoCode(code, cloudPct, rainMm, snowCm);
      const humFog = humidity >= 92 ? 0.12 : 0;
      const windMph = Math.round(windKmh * 0.621371);
      const outlook = buildDayOutlook(
        mapped.precipIntensity > 0.05 && !mapped.isSnow,
        mapped.isSnow,
        cloudPct / 100,
        data.hourly,
        cur.time
      );
      lastKnownOutlook = outlook;

      return {
        hour,
        timeStr,
        season,
        weather: {
          condition: mapped.condition,
          cloudCover: Math.max(0, Math.min(1, cloudPct / 100)),
          windSpeedKmh: windKmh,
          precipIntensity: mapped.precipIntensity,
          isSnow: mapped.isSnow,
          fogBoost: Math.min(1, mapped.fogBoost + humFog),
          tempC,
          outlook,
          label: `${mapped.desc} · ${tempC.toFixed(1)}°C · ${windMph} mph`,
          isLiveNow: true,
        },
      };
    } catch {
      if (attempt === 0) {
        await new Promise((r) => window.setTimeout(r, 1200));
      }
    }
  }

  // Backup fallback for older devices if Open-Meteo is blocked or fails TLS
  try {
    const resp = await fetch('https://wttr.in/Nailsworth,UK?format=j1');
    if (resp.ok) {
      const data = await resp.json();
      const cur = data?.current_condition?.[0];
      if (cur) {
        const tempC = Number(cur.temp_C);
        const windKmh = Number(cur.windspeedKmph ?? 12);
        const cloudPct = Number(cur.cloudcover ?? 40);
        if (Number.isFinite(tempC)) {
          lastKnownTempC = tempC;
          const windMph = Math.round(windKmh * 0.621371);
          return {
            hour,
            timeStr,
            season,
            weather: {
              condition: cloudPct > 65 ? 'overcast' : 'partly_cloudy',
              cloudCover: Math.max(0, Math.min(1, cloudPct / 100)),
              windSpeedKmh: Number.isFinite(windKmh) ? windKmh : 12,
              precipIntensity: 0,
              isSnow: false,
              fogBoost: 0.15,
              tempC,
              label: `Live · ${tempC.toFixed(1)}°C · ${windMph} mph`,
              isLiveNow: true,
            },
          };
        }
      }
    }
  } catch {
    // Fall through to offline fallback
  }

  return {
    hour,
    timeStr,
    season,
    weather: {
      condition: 'partly_cloudy',
      cloudCover: 0.45,
      windSpeedKmh: 12,
      precipIntensity: 0,
      isSnow: false,
      fogBoost: 0.2,
      tempC: lastKnownTempC,
      outlook: lastKnownOutlook,
      label:
        lastKnownTempC !== undefined
          ? `Live clock · ${lastKnownTempC.toFixed(1)}°C`
          : 'Live clock (weather offline)',
      isLiveNow: true,
    },
  };
}
