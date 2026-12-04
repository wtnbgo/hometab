import type { AppLanguage } from "./schemas";

export interface WeatherCodeInfo {
  label: string;
  icon: string;
  needsUmbrella: boolean;
}

export function describeWeatherCode(code: number, lang: AppLanguage = "ja"): WeatherCodeInfo {
  const isEn = lang === "en";
  if (code === 0) return { label: isEn ? "Clear sky" : "快晴", icon: "☀️", needsUmbrella: false };
  if (code === 1) return { label: isEn ? "Mostly clear" : "晴れ", icon: "🌤️", needsUmbrella: false };
  if (code === 2) return { label: isEn ? "Partly cloudy" : "くもり時々晴れ", icon: "⛅", needsUmbrella: false };
  if (code === 3) return { label: isEn ? "Cloudy" : "くもり", icon: "☁️", needsUmbrella: false };
  if (code === 45 || code === 48) return { label: isEn ? "Fog" : "霧", icon: "🌫️", needsUmbrella: false };
  if (code >= 51 && code <= 57) return { label: isEn ? "Drizzle" : "きりさめ", icon: "🌦️", needsUmbrella: true };
  if (code >= 61 && code <= 67) return { label: isEn ? "Rain" : "雨", icon: "🌧️", needsUmbrella: true };
  if (code >= 71 && code <= 77) return { label: isEn ? "Snow" : "雪", icon: "❄️", needsUmbrella: true };
  if (code >= 80 && code <= 82) return { label: isEn ? "Showers" : "にわか雨", icon: "🌦️", needsUmbrella: true };
  if (code >= 85 && code <= 86) return { label: isEn ? "Snow showers" : "雪のしゅう雨", icon: "🌨️", needsUmbrella: true };
  if (code >= 95) return { label: isEn ? "Thunderstorm" : "雷雨", icon: "⛈️", needsUmbrella: true };
  return { label: isEn ? "Cloudy" : "くもり", icon: "☁️", needsUmbrella: false };
}

export function buildWeatherAdvice(
  tempMax: number,
  tempMin: number,
  precipProb: number,
  weatherCode: number,
  lang: AppLanguage = "ja"
): string {
  const isEn = lang === "en";
  const info = describeWeatherCode(weatherCode, lang);
  const tips: string[] = [];
  if (info.needsUmbrella || precipProb >= 50) {
    tips.push(isEn ? "Bring an umbrella if going out" : "お出かけには傘があると安心です");
  }
  if (tempMax >= 30) {
    tips.push(isEn ? "It will be hot—stay hydrated" : "暑くなります。こまめに水分補給を");
  } else if (tempMax <= 10 || tempMin <= 3) {
    tips.push(isEn ? "Chilly today—dress warmly" : "冷え込みます。暖かくしてお過ごしください");
  } else if (tempMax - tempMin >= 10) {
    tips.push(isEn ? "Big temperature swing today" : "朝晩の寒暖差にご注意ください");
  }
  if (tips.length === 0) {
    tips.push(isEn ? "Looks like a pleasant day" : "過ごしやすい一日になりそうです");
  }
  return tips.join(isEn ? ". " : "。");
}

export const JAPAN_CITY_PRESETS = [
  { name: "札幌市", enName: "Sapporo", lat: 43.0618, lon: 141.3545 },
  { name: "仙台市", enName: "Sendai", lat: 38.2682, lon: 140.8694 },
  { name: "東京都", enName: "Tokyo", lat: 35.6895, lon: 139.6917 },
  { name: "横浜市", enName: "Yokohama", lat: 35.4437, lon: 139.638 },
  { name: "名古屋市", enName: "Nagoya", lat: 35.1815, lon: 136.9066 },
  { name: "大阪市", enName: "Osaka", lat: 34.6937, lon: 135.5023 },
  { name: "広島市", enName: "Hiroshima", lat: 34.3853, lon: 132.4553 },
  { name: "福岡市", enName: "Fukuoka", lat: 33.5902, lon: 130.4017 },
  { name: "那覇市", enName: "Naha", lat: 26.2124, lon: 127.6809 },
] as const;
