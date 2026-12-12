/*
 * Kept — the "today" line's weather (spec 2026-12-12 §3.3).
 * Pure: builds the Open-Meteo URLs (coordinates rounded to ~1 km), parses the current
 * conditions and the city lookup, maps WMO weather codes to calm words, and picks a
 * unit from the browser locale. No network here — the board's broker fetches.
 */
(function (root) {
  'use strict';

  const round2 = (n) => Math.round(n * 100) / 100;
  const FAHRENHEIT_REGIONS = new Set(['US', 'LR', 'MM']);

  function parse(json) {
    const c = json && json.current;
    if (!c || !Number.isFinite(c.temperature_2m) || !Number.isFinite(c.weather_code)) return null;
    return { temp: Math.round(c.temperature_2m), code: c.weather_code };
  }

  function describe(code) {
    if (code === 0) return 'clear';
    if (code >= 1 && code <= 3) return 'partly cloudy';
    if (code === 45 || code === 48) return 'fog';
    if (code >= 51 && code <= 57) return 'drizzle';
    if (code === 61 || code === 66) return 'light rain';
    if ((code >= 62 && code <= 65) || code === 67) return 'rain';
    if (code >= 71 && code <= 77) return 'snow';
    if (code >= 80 && code <= 82) return 'showers';
    if (code === 85 || code === 86) return 'snow';
    if (code >= 95 && code <= 99) return 'thunderstorm';
    return '';
  }

  function defaultUnit(locale) {
    const region = String(locale || '').split(/[-_]/)[1];
    return region && FAHRENHEIT_REGIONS.has(region.toUpperCase()) ? 'fahrenheit' : 'celsius';
  }

  function line(w) {
    if (!w) return '';
    const words = describe(w.code);
    return words ? `${w.temp}° ${words}` : `${w.temp}°`;
  }

  function forecastUrl({ lat, lon, unit }) {
    return `https://api.open-meteo.com/v1/forecast?latitude=${round2(lat)}&longitude=${round2(lon)}&current=temperature_2m,weather_code&temperature_unit=${unit === 'fahrenheit' ? 'fahrenheit' : 'celsius'}`;
  }

  function geocodeUrl(city) {
    return `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(String(city || '').trim())}&count=1`;
  }

  function parseGeocode(json) {
    const r = json && Array.isArray(json.results) && json.results[0];
    if (!r || !Number.isFinite(r.latitude) || !Number.isFinite(r.longitude)) return null;
    return { city: r.name || '', lat: round2(r.latitude), lon: round2(r.longitude) };
  }

  const api = { parse, describe, defaultUnit, line, forecastUrl, geocodeUrl, parseGeocode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { weather: api });
})(typeof self !== 'undefined' ? self : globalThis);
