import type { UserProfile } from "./authService.js";

export interface ContextInfo {
  city: string;
  local_time: string;
  time_of_day: string;
  weather_available: boolean;
  temperature_c: number | null;
  weather_condition: string | null;
  is_rainy: boolean;
  suggestion_hint: string;
  starter_prompts: string[];
}

interface WeatherCacheEntry {
  fetchedAt: number;
  temperature_c: number;
  weather_condition: string;
  is_rainy: boolean;
}

const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
const weatherCache = new Map<string, WeatherCacheEntry>();

function describeWmoCode(code: number): { label: string; isRainy: boolean } {
  if (code === 0) return { label: "Clear", isRainy: false };
  if (code <= 2) return { label: "Partly Cloudy", isRainy: false };
  if (code === 3) return { label: "Overcast", isRainy: false };
  if (code === 45 || code === 48) return { label: "Foggy", isRainy: false };
  if (code >= 51 && code <= 67) return { label: "Rainy", isRainy: true };
  if (code >= 71 && code <= 77) return { label: "Snowy", isRainy: false };
  if (code >= 80 && code <= 82) return { label: "Showers", isRainy: true };
  if (code >= 95) return { label: "Thunderstorm", isRainy: true };
  return { label: "Mild", isRainy: false };
}

function getIstTimeSlot(now = new Date()): {
  localTime: string;
  slot: string;
  hour: number;
} {
  const formatter = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  const hourFormatter = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hour12: false,
  });
  const hour = Number(hourFormatter.format(now)) % 24;
  let slot = "Dinner";
  if (hour >= 5 && hour < 11) slot = "Morning";
  else if (hour >= 11 && hour < 15) slot = "Lunch";
  else if (hour >= 15 && hour < 17) slot = "Afternoon";
  else if (hour >= 17 && hour < 20) slot = "Evening Snacks";
  else if (hour >= 20 && hour < 23) slot = "Dinner";
  else slot = "Late Night";

  return { localTime: `${formatter.format(now)} IST`, slot, hour };
}

async function fetchWeather(
  city: string,
  lat: number,
  lng: number
): Promise<WeatherCacheEntry | null> {
  const cacheKey = city.toLowerCase();
  const cached = weatherCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < WEATHER_CACHE_TTL_MS) {
    return cached;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const url =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${encodeURIComponent(lat)}` +
      `&longitude=${encodeURIComponent(lng)}` +
      `&current=temperature_2m,weather_code`;
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const temp = data.current?.temperature_2m;
    const code = data.current?.weather_code;
    if (typeof temp !== "number" || typeof code !== "number") return null;

    const desc = describeWmoCode(code);
    const entry: WeatherCacheEntry = {
      fetchedAt: Date.now(),
      temperature_c: Math.round(temp),
      weather_condition: desc.label,
      is_rainy: desc.isRainy,
    };
    weatherCache.set(cacheKey, entry);
    return entry;
  } catch {
    return cached ?? null;
  }
}

export async function getContextualSuggestions(
  user: UserProfile
): Promise<ContextInfo> {
  const { localTime, slot } = getIstTimeSlot();
  const weather = await fetchWeather(user.city, user.lat, user.lng);

  let suggestionHint = `It's ${slot.toLowerCase()} in ${user.city}`;
  let contextPrompt = `Suggest something good for ${slot.toLowerCase()} under ₹${user.default_budget}`;

  if (weather?.is_rainy) {
    suggestionHint = `${weather.weather_condition} & ${weather.temperature_c}°C in ${user.city} — put warm, spicy comfort food on top.`;
    contextPrompt = `Suggest something hot and tasty under ₹${user.default_budget}`;
  } else if (weather && weather.temperature_c >= 31) {
    suggestionHint = `Warm (${weather.temperature_c}°C ${weather.weather_condition}) in ${user.city} — put lighter bowls or desserts on top.`;
    contextPrompt = `Suggest something light and refreshing under ₹${user.default_budget}`;
  } else if (weather && weather.temperature_c <= 20) {
    suggestionHint = `Cool (${weather.temperature_c}°C ${weather.weather_condition}) in ${user.city} — put cozy hot meals on top.`;
    contextPrompt = `Suggest a cozy warm meal under ₹${user.default_budget}`;
  } else if (slot === "Morning") {
    suggestionHint = `Morning in ${user.city} — put South Indian breakfast (dosa, idli, upma) on top.`;
    contextPrompt = `Suggest a quick breakfast under ₹${user.default_budget}`;
  } else if (slot === "Evening Snacks") {
    suggestionHint = `Evening snack time in ${user.city} — put crispy Street Food or light bites on top.`;
    contextPrompt = `Suggest an evening snack under ₹250`;
  } else if (slot === "Late Night") {
    suggestionHint = `Late night in ${user.city} — put comforting biryanis, curries, or quick bites still open on top.`;
    contextPrompt = `Suggest something comforting open right now`;
  }

  return {
    city: user.city,
    local_time: localTime,
    time_of_day: slot,
    weather_available: Boolean(weather),
    temperature_c: weather?.temperature_c ?? null,
    weather_condition: weather?.weather_condition ?? null,
    is_rainy: weather?.is_rainy ?? false,
    suggestion_hint: suggestionHint,
    starter_prompts: [
      contextPrompt,
      `Kuch spicy ₹300 ke andar dikhao`,
      `Order something under ₹300 in 30 min`,
      `Show my past orders`,
    ],
  };
}
