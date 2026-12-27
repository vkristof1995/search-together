// Weather and sunset from Open-Meteo. The location is rounded to about 10 km before it is sent.
const cache = new Map();

export async function fetchWeather(lat, lng) {
  const key = `latitude=${lat.toFixed(1)}&longitude=${lng.toFixed(1)}`, hit = cache.get(key);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.data;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?${key}&current=temperature_2m,precipitation,wind_speed_10m`
      + '&daily=temperature_2m_min,sunrise,sunset&timezone=auto&forecast_days=2', { signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const { current, daily } = await r.json();
    const data = {
      temp: current.temperature_2m, rain: current.precipitation, wind: current.wind_speed_10m,
      min: daily.temperature_2m_min[1], sunrise: daily.sunrise[1].slice(11), sunset: daily.sunset[0].slice(11),
    };
    cache.set(key, { at: Date.now(), data });
    return data;
  } catch (e) {
    console.error('Weather unavailable:', e.message);
    return null;
  }
}
