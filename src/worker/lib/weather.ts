import type { AppLanguage } from "@shared/schemas";
import type { WeatherData } from "@shared/types";
import { buildWeatherAdvice, describeWeatherCode } from "@shared/weather";

interface CachedWeather {
  key: string;
  expiresAt: number;
  data: WeatherData;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
let memoryCache: CachedWeather | null = null;

interface OpenMeteoResponse {
  current?: {
    temperature_2m: number;
    weather_code: number;
    wind_speed_10m: number;
  };
  daily?: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: number[];
  };
}

export async function fetchWeather(
  locationName: string,
  lat: number,
  lon: number,
  timezone = "Asia/Tokyo",
  lang: AppLanguage = "ja"
): Promise<WeatherData | null> {
  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)},${timezone},${lang}`;
  const now = Date.now();
  if (memoryCache && memoryCache.key === cacheKey && memoryCache.expiresAt > now) {
    return { ...memoryCache.data, locationName };
  }

  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(lat));
  url.searchParams.set("longitude", String(lon));
  url.searchParams.set("current", "temperature_2m,weather_code,wind_speed_10m");
  url.searchParams.set(
    "daily",
    "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"
  );
  url.searchParams.set("timezone", timezone);
  url.searchParams.set("forecast_days", "4");

  try {
    const res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      return memoryCache && memoryCache.key === cacheKey ? { ...memoryCache.data, locationName } : null;
    }
    const raw = (await res.json()) as OpenMeteoResponse;
    if (!raw.current || !raw.daily) return null;

    const currentInfo = describeWeatherCode(raw.current.weather_code, lang);
    const daily = raw.daily.time.map((date, i) => {
      const code = raw.daily!.weather_code[i] ?? 3;
      const info = describeWeatherCode(code, lang);
      return {
        date,
        weatherCode: code,
        label: info.label,
        icon: info.icon,
        tempMax: Math.round(raw.daily!.temperature_2m_max[i] ?? 0),
        tempMin: Math.round(raw.daily!.temperature_2m_min[i] ?? 0),
        precipProbability: Math.round(raw.daily!.precipitation_probability_max[i] ?? 0),
      };
    });

    const today = daily[0];
    const advice = today
      ? buildWeatherAdvice(today.tempMax, today.tempMin, today.precipProbability, today.weatherCode, lang)
      : lang === "en"
        ? "Have a wonderful day"
        : "良い一日をお過ごしください";

    const data: WeatherData = {
      locationName,
      fetchedAt: new Date().toISOString(),
      current: {
        temperature: Math.round(raw.current.temperature_2m),
        weatherCode: raw.current.weather_code,
        label: currentInfo.label,
        icon: currentInfo.icon,
        windSpeed: Math.round(raw.current.wind_speed_10m),
      },
      advice,
      daily,
    };

    memoryCache = { key: cacheKey, expiresAt: now + CACHE_TTL_MS, data };
    return data;
  } catch {
    return memoryCache && memoryCache.key === cacheKey ? { ...memoryCache.data, locationName } : null;
  }
}
