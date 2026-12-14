/* =============================================================
   Weatherly — Main Application Logic
   app.js (Open-Meteo Keyless Weather, Geocoding & AQI Edition)
   ============================================================= */

'use strict';

// ── Page display labels for Floating Assistant "← Back to [Page]" ──
const PAGE_LABELS = {
  home: 'Home',
  forecast: 'Forecast',
  maps: 'Maps & Alerts',
  cities: 'My Cities',
};

// ── State ──
const savedLocationRaw = localStorage.getItem('weatherly-last-location');
let initialLocation = CONFIG.DEFAULT_LOCATION;
if (savedLocationRaw) {
  try {
    const parsed = JSON.parse(savedLocationRaw);
    if (parsed && typeof parsed.lat === 'number' && typeof parsed.lon === 'number') {
      initialLocation = parsed;
    }
  } catch (_) {
    initialLocation = CONFIG.DEFAULT_LOCATION;
  }
}

const state = {
  unit: localStorage.getItem('weatherly-unit') || CONFIG.DEFAULT_UNIT,
  theme: localStorage.getItem('weatherly-theme') || 'auto',
  currentPage: 'home',
  currentCity: initialLocation.name || CONFIG.DEFAULT_LOCATION.name,
  currentLocation: initialLocation,
  currentWeather: null,
  currentForecast: null,
  currentAQI: null,
  savedCities: normalizeSavedCities(JSON.parse(localStorage.getItem('weatherly-cities') || '[]')),
  recentSearches: JSON.parse(localStorage.getItem('weatherly-recent') || '[]'),
  selectedMetric: 'temp',
  selectedPeriod: '24h',
  forecastChart: null,
  leafletMap: null,
  leafletMarker: null,
  compareCities: new Set(),
  assistantOpen: false,
};

function normalizeSavedCities(list) {
  if (!Array.isArray(list)) return [];
  return list.map(city => {
    if (typeof city.tempC === 'number') return city;
    // Migrate legacy OpenWeatherMap saved city into canonical Celsius / km/h
    const wasImperial = city.fetchedUnit === 'imperial';
    const toC = v => (wasImperial ? ((v - 32) * 5) / 9 : v);
    const toKmh = v => (wasImperial ? v * 1.60934 : v * 3.6);
    return {
      ...city,
      tempC: typeof city.temp === 'number' ? toC(city.temp) : 0,
      highC: typeof city.high === 'number' ? toC(city.high) : 0,
      lowC: typeof city.low === 'number' ? toC(city.low) : 0,
      windKmh: typeof city.wind === 'number' ? toKmh(city.wind) : 0,
    };
  });
}

// ── Keyless Open-Meteo API Helpers ──
async function geocodeCities(query, count = 6) {
  const url = new URL(CONFIG.GEO_BASE_URL);
  url.searchParams.set('name', query);
  url.searchParams.set('count', String(count));
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`Geocoding HTTP ${res.status}`);
  const data = await res.json();
  return data.results || [];
}

async function fetchOpenMeteoForecast(lat, lon) {
  const url = new URL(CONFIG.FORECAST_BASE_URL);
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lon));
  url.searchParams.set(
    'current',
    'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,surface_pressure,wind_speed_10m,visibility,uv_index'
  );
  url.searchParams.set(
    'hourly',
    'temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m,surface_pressure,visibility,uv_index'
  );
  url.searchParams.set(
    'daily',
    'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max,wind_speed_10m_max'
  );
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('timeformat', 'unixtime');
  url.searchParams.set('forecast_days', '6');

  const res = await fetch(url.toString());
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.reason || `Forecast HTTP ${res.status}`);
  }
  return res.json();
}

async function fetchOpenMeteoAQI(lat, lon) {
  const url = new URL(CONFIG.AQI_BASE_URL);
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lon));
  url.searchParams.set('current', 'us_aqi,pm2_5,pm10');
  url.searchParams.set('timezone', 'auto');

  const res = await fetch(url.toString());
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.reason || `AQI HTTP ${res.status}`);
  }
  return res.json();
}

// ── Unit helpers ──
function tempUnit() { return state.unit === 'metric' ? '°C' : '°F'; }
function windUnitLabel() { return state.unit === 'metric' ? 'km/h' : 'mph'; }
function convertTemp(tempC) {
  if (tempC === null || tempC === undefined || Number.isNaN(tempC)) return 0;
  return state.unit === 'imperial' ? (tempC * 9) / 5 + 32 : tempC;
}
function convertWind(windKmh) {
  if (windKmh === null || windKmh === undefined || Number.isNaN(windKmh)) return 0;
  return state.unit === 'imperial' ? windKmh * 0.621371 : windKmh;
}

// ── WMO Weather Code Mapping (Open-Meteo) ──
function wmoWeatherInfo(wmoCode, isDay = 1) {
  const code = Number(wmoCode);
  const map = {
    0: { description: 'clear sky', emoji: isDay ? '☀️' : '🌙', gradient: 'linear-gradient(135deg,#f59e0b,#f97316)' },
    1: { description: 'mainly clear', emoji: isDay ? '🌤' : '🌙', gradient: 'linear-gradient(135deg,#3b82f6,#6366f1)' },
    2: { description: 'partly cloudy', emoji: '⛅', gradient: 'linear-gradient(135deg,#3b82f6,#6366f1)' },
    3: { description: 'overcast clouds', emoji: '☁️', gradient: 'linear-gradient(135deg,#475569,#64748b)' },
    45: { description: 'foggy', emoji: '🌫', gradient: 'linear-gradient(135deg,#718096,#a0aec0)' },
    48: { description: 'depositing rime fog', emoji: '🌫', gradient: 'linear-gradient(135deg,#718096,#a0aec0)' },
    51: { description: 'light drizzle', emoji: '🌦', gradient: 'linear-gradient(135deg,#1e3a5f,#3b82f6)' },
    53: { description: 'moderate drizzle', emoji: '🌦', gradient: 'linear-gradient(135deg,#1e3a5f,#3b82f6)' },
    55: { description: 'dense drizzle', emoji: '🌧', gradient: 'linear-gradient(135deg,#1e3a5f,#2563eb)' },
    56: { description: 'light freezing drizzle', emoji: '🌨', gradient: 'linear-gradient(135deg,#4a5568,#90cdf4)' },
    57: { description: 'freezing drizzle', emoji: '🌨', gradient: 'linear-gradient(135deg,#4a5568,#90cdf4)' },
    61: { description: 'slight rain', emoji: '🌧', gradient: 'linear-gradient(135deg,#1e3a5f,#2563eb)' },
    63: { description: 'moderate rain', emoji: '🌧', gradient: 'linear-gradient(135deg,#1e3a5f,#2563eb)' },
    65: { description: 'heavy rain', emoji: '🌧', gradient: 'linear-gradient(135deg,#1e3a5f,#1d4ed8)' },
    66: { description: 'freezing rain', emoji: '🌨', gradient: 'linear-gradient(135deg,#4a5568,#90cdf4)' },
    67: { description: 'heavy freezing rain', emoji: '🌨', gradient: 'linear-gradient(135deg,#4a5568,#90cdf4)' },
    71: { description: 'slight snowfall', emoji: '❄️', gradient: 'linear-gradient(135deg,#4a5568,#90cdf4)' },
    73: { description: 'moderate snowfall', emoji: '❄️', gradient: 'linear-gradient(135deg,#4a5568,#90cdf4)' },
    75: { description: 'heavy snowfall', emoji: '❄️', gradient: 'linear-gradient(135deg,#4a5568,#90cdf4)' },
    77: { description: 'snow grains', emoji: '❄️', gradient: 'linear-gradient(135deg,#4a5568,#90cdf4)' },
    80: { description: 'slight rain showers', emoji: '🌦', gradient: 'linear-gradient(135deg,#1e3a5f,#2563eb)' },
    81: { description: 'moderate rain showers', emoji: '🌧', gradient: 'linear-gradient(135deg,#1e3a5f,#2563eb)' },
    82: { description: 'violent rain showers', emoji: '🌧', gradient: 'linear-gradient(135deg,#1e3a5f,#1d4ed8)' },
    85: { description: 'slight snow showers', emoji: '❄️', gradient: 'linear-gradient(135deg,#4a5568,#90cdf4)' },
    86: { description: 'heavy snow showers', emoji: '❄️', gradient: 'linear-gradient(135deg,#4a5568,#90cdf4)' },
    95: { description: 'thunderstorm', emoji: '⛈', gradient: 'linear-gradient(135deg,#4b1d7c,#312e81)' },
    96: { description: 'thunderstorm with hail', emoji: '⛈', gradient: 'linear-gradient(135deg,#4b1d7c,#312e81)' },
    99: { description: 'severe thunderstorm with hail', emoji: '⛈', gradient: 'linear-gradient(135deg,#4b1d7c,#312e81)' },
  };
  return map[code] || { description: 'partly cloudy', emoji: '⛅', gradient: null };
}

// ── Weather icon emoji (supports both WMO and legacy OWM icon ids) ──
function weatherEmoji(code) {
  if (code === null || code === undefined) return '🌡';
  const id = parseInt(code, 10);
  if (id <= 99) return wmoWeatherInfo(id).emoji;
  if (id >= 200 && id < 300) return '⛈';
  if (id >= 300 && id < 400) return '🌦';
  if (id >= 500 && id < 504) return '🌧';
  if (id === 511) return '🌨';
  if (id >= 520 && id < 600) return '🌧';
  if (id >= 600 && id < 700) return '❄️';
  if (id >= 700 && id < 800) return '🌫';
  if (id === 800) return '☀️';
  if (id === 801) return '🌤';
  if (id === 802) return '⛅';
  if (id === 803 || id === 804) return '☁️';
  return '🌡';
}

// ── Toast ──
function toast(msg, type = 'info', duration = 3000) {
  const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${icons[type] || 'ℹ️'}</span><span>${msg}</span>`;
  document.getElementById('toast-container').appendChild(el);
  setTimeout(() => {
    el.classList.add('toast-exit');
    setTimeout(() => el.remove(), 400);
  }, duration);
}

// ── Format UTC timestamp + offset ──
function formatDateTime(dt, offset) {
  const localMs = (dt + offset) * 1000;
  const d = new Date(localMs);
  const opts = { weekday: 'long', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' };
  return new Intl.DateTimeFormat('en-US', opts).format(d);
}

function formatTime(dt, offset) {
  const localMs = (dt + offset) * 1000;
  const d = new Date(localMs);
  return new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(d);
}

function formatWeekdayHour(dt, offset) {
  const localMs = (dt + offset) * 1000;
  const d = new Date(localMs);
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: '2-digit', timeZone: 'UTC' }).format(d);
}

function formatWeekdayTime(dt, offset) {
  const localMs = (dt + offset) * 1000;
  const d = new Date(localMs);
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(d);
}

// ── Persist recent searches ──
function addRecentSearch(city) {
  state.recentSearches = [city, ...state.recentSearches.filter(c => c.toLowerCase() !== city.toLowerCase())].slice(0, 8);
  localStorage.setItem('weatherly-recent', JSON.stringify(state.recentSearches));
  renderRecentChips();
}

// ── Navigation ──
function navigateTo(pageId) {
  // Close mobile menu
  document.getElementById('nav-hamburger').classList.remove('open');
  document.getElementById('nav-mobile-menu').classList.remove('open');
  document.getElementById('nav-hamburger').setAttribute('aria-expanded', 'false');

  // Switch pages
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  const target = document.getElementById(`page-${pageId}`);
  if (target) {
    target.classList.add('active');
    state.currentPage = pageId;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Update nav links
  document.querySelectorAll('.nav-link').forEach(l => {
    l.classList.toggle('active', l.dataset.page === pageId);
  });

  // Update dynamic "← Back to [Page]" label
  updateAssistantBackButton();

  // Page-specific init
  if (pageId === 'maps') initMap();
  if (pageId === 'forecast' && state.currentForecast) renderForecastPage();
}

// Attach nav click handlers
document.querySelectorAll('[data-page]').forEach(el => {
  el.addEventListener('click', e => {
    e.preventDefault();
    navigateTo(el.dataset.page);
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigateTo(el.dataset.page); }
  });
});

// Mobile hamburger
document.getElementById('nav-hamburger').addEventListener('click', () => {
  const ham = document.getElementById('nav-hamburger');
  const menu = document.getElementById('nav-mobile-menu');
  const isOpen = ham.classList.toggle('open');
  menu.classList.toggle('open', isOpen);
  ham.setAttribute('aria-expanded', String(isOpen));
});

// ══════════════════════════════════════════════════════════════
// THEME SYSTEM
// ══════════════════════════════════════════════════════════════
function applyTheme(theme) {
  const isDark = theme === 'dark' || (theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');

  // Update both toggles
  document.querySelectorAll('.theme-toggle').forEach(toggle => {
    toggle.classList.toggle('dark', isDark);
  });
  document.querySelectorAll('.theme-toggle-thumb').forEach(thumb => {
    thumb.textContent = isDark ? '🌙' : '☀️';
  });

  // Update chart colors if chart exists
  if (state.forecastChart) {
    updateChartTheme();
  }
}

function toggleTheme() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const next = isDark ? 'light' : 'dark';
  state.theme = next;
  localStorage.setItem('weatherly-theme', next);
  applyTheme(next);
}

document.getElementById('theme-toggle').addEventListener('click', toggleTheme);
document.getElementById('theme-toggle-mobile').addEventListener('click', toggleTheme);

// Listen for OS theme changes
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (state.theme === 'auto') applyTheme('auto');
});

// ── Unit toggle ──
function setUnit(unit) {
  state.unit = unit;
  localStorage.setItem('weatherly-unit', unit);
  document.querySelectorAll('.unit-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.unit === unit);
  });
  // Dynamically convert & re-render across Home, Forecast, Chart.js, Maps, My Cities, and Floating Assistant
  if (state.currentWeather) renderHomeWeather(state.currentWeather, state.currentForecast);
  if (state.currentForecast) renderForecastPage();
  if (state.currentWeather && state.leafletMap) {
    updateMapMarker(state.currentWeather.coord.lat, state.currentWeather.coord.lon);
  }
  renderDynamicAlerts();
  refreshCityCards();
  updateFloatingAssistantMeta();
}

document.querySelectorAll('.unit-btn').forEach(btn => {
  btn.addEventListener('click', () => setUnit(btn.dataset.unit));
});

// ══════════════════════════════════════════════════════════════
// NORMALIZE OPEN-METEO DATA & FETCH WEATHER + AQI
// ══════════════════════════════════════════════════════════════
function normalizeOpenMeteoWeather(omData, location) {
  const cur = omData.current || {};
  const hourly = omData.hourly || {};
  const daily = omData.daily || {};
  const offset = omData.utc_offset_seconds || 0;
  const nowSec = Math.floor(Date.now() / 1000);

  // Find current/upcoming hour index in hourly.time
  const hourlyTimes = hourly.time || [];
  let startIdx = hourlyTimes.findIndex(t => t >= (cur.time || nowSec) - 1800);
  if (startIdx < 0) startIdx = 0;

  const currentHourRainProb = hourly.precipitation_probability?.[startIdx] ?? daily.precipitation_probability_max?.[0] ?? 0;
  const currentUv = cur.uv_index ?? hourly.uv_index?.[startIdx] ?? 0;
  const currentVisM = cur.visibility ?? hourly.visibility?.[startIdx] ?? 10000;
  const currentInfo = wmoWeatherInfo(cur.weather_code, cur.is_day ?? 1);

  const weather = {
    name: location.name,
    admin1: location.admin1 || '',
    country: location.country || location.countryCode || '',
    coord: { lat: location.lat, lon: location.lon },
    dt: nowSec,
    timezone: offset,
    wmoCode: cur.weather_code,
    isDay: cur.is_day ?? 1,
    emoji: currentInfo.emoji,
    condition: capitalize(currentInfo.description),
    gradient: currentInfo.gradient,
    tempC: cur.temperature_2m,
    feelsLikeC: cur.apparent_temperature ?? cur.temperature_2m,
    tempMinC: daily.temperature_2m_min?.[0] ?? cur.temperature_2m,
    tempMaxC: daily.temperature_2m_max?.[0] ?? cur.temperature_2m,
    humidity: Math.round(cur.relative_humidity_2m ?? 0),
    pressure: Math.round(cur.surface_pressure ?? 1013),
    windKmh: cur.wind_speed_10m ?? 0,
    visibilityKm: currentVisM / 1000,
    uvIndex: currentUv,
    precipMm: cur.precipitation ?? 0,
    rainProb: Math.round(currentHourRainProb),
    sunrise: daily.sunrise?.[0] ?? nowSec - 21600,
    sunset: daily.sunset?.[0] ?? nowSec + 21600,
  };

  // Build hourly list starting from current hour (up to 120 hours for 5 days)
  const hourlyList = [];
  for (let i = startIdx; i < hourlyTimes.length && hourlyList.length < 120; i++) {
    const wmo = hourly.weather_code?.[i] ?? cur.weather_code ?? 0;
    const info = wmoWeatherInfo(wmo, 1);
    hourlyList.push({
      dt: hourlyTimes[i],
      tempC: hourly.temperature_2m?.[i] ?? cur.temperature_2m,
      humidity: Math.round(hourly.relative_humidity_2m?.[i] ?? 0),
      windKmh: hourly.wind_speed_10m?.[i] ?? 0,
      rainProb: Math.round(hourly.precipitation_probability?.[i] ?? 0),
      precipMm: hourly.precipitation?.[i] ?? 0,
      pressure: Math.round(hourly.surface_pressure?.[i] ?? weather.pressure),
      visibilityKm: (hourly.visibility?.[i] ?? 10000) / 1000,
      uvIndex: hourly.uv_index?.[i] ?? 0,
      wmoCode: wmo,
      emoji: info.emoji,
      condition: capitalize(info.description),
    });
  }

  // Build 5-day daily list
  const dailyList = (daily.time || []).slice(0, 5).map((dt, idx) => {
    const wmo = daily.weather_code?.[idx] ?? 0;
    const info = wmoWeatherInfo(wmo, 1);
    return {
      dt,
      tempMaxC: daily.temperature_2m_max?.[idx] ?? 0,
      tempMinC: daily.temperature_2m_min?.[idx] ?? 0,
      wmoCode: wmo,
      emoji: info.emoji,
      condition: capitalize(info.description),
      uvMax: daily.uv_index_max?.[idx] ?? 0,
      rainProbMax: Math.round(daily.precipitation_probability_max?.[idx] ?? 0),
      windMaxKmh: daily.wind_speed_10m_max?.[idx] ?? 0,
      sunrise: daily.sunrise?.[idx],
      sunset: daily.sunset?.[idx],
    };
  });

  return {
    weather,
    forecast: {
      timezone: offset,
      hourly: hourlyList,
      daily: dailyList,
      city: { name: location.name, country: location.country || '' },
    },
  };
}

function classifyAQI(usAqi) {
  const val = Number(usAqi);
  if (Number.isNaN(val)) {
    return {
      category: 'Unavailable',
      cssClass: 'aqi-moderate',
      advice: 'Live air quality data is temporarily unavailable for this location.',
    };
  }
  if (val <= 50) {
    return {
      category: 'Good',
      cssClass: 'aqi-good',
      advice: 'Air quality is clean and safe — ideal for all outdoor activities.',
    };
  }
  if (val <= 100) {
    return {
      category: 'Moderate',
      cssClass: 'aqi-moderate',
      advice: 'Air quality is acceptable; unusually sensitive individuals should limit prolonged outdoor exertion.',
    };
  }
  if (val <= 150) {
    return {
      category: 'Moderate-High',
      cssClass: 'aqi-moderate-high',
      advice: 'Sensitive groups (asthma, children, elderly) should reduce heavy outdoor activity.',
    };
  }
  return {
    category: 'Unhealthy',
    cssClass: 'aqi-unhealthy',
    advice: 'Air quality is unhealthy — limit prolonged outdoor exertion and consider wearing a mask.',
  };
}

async function loadWeatherForLocation(location) {
  showHomeState('loading');
  try {
    const [forecastRes, aqiRes] = await Promise.allSettled([
      fetchOpenMeteoForecast(location.lat, location.lon),
      fetchOpenMeteoAQI(location.lat, location.lon),
    ]);

    if (forecastRes.status !== 'fulfilled') {
      throw forecastRes.reason || new Error('Could not fetch weather forecast');
    }

    const normalized = normalizeOpenMeteoWeather(forecastRes.value, location);
    state.currentLocation = location;
    state.currentWeather = normalized.weather;
    state.currentForecast = normalized.forecast;
    state.currentCity = location.name;

    localStorage.setItem('weatherly-last-city', location.name);
    localStorage.setItem('weatherly-last-location', JSON.stringify(location));
    addRecentSearch(location.name);

    if (aqiRes.status === 'fulfilled' && aqiRes.value?.current) {
      const aqiCur = aqiRes.value.current;
      const usAqi = aqiCur.us_aqi ?? null;
      const pm25 = aqiCur.pm2_5 ?? null;
      const pm10 = aqiCur.pm10 ?? null;
      const info = classifyAQI(usAqi);
      state.currentAQI = {
        us_aqi: usAqi,
        pm2_5: pm25,
        pm10: pm10,
        ...info,
      };
    } else {
      state.currentAQI = {
        us_aqi: null,
        pm2_5: null,
        pm10: null,
        ...classifyAQI(NaN),
      };
    }

    showHomeState('content');
    renderHomeWeather(state.currentWeather, state.currentForecast);
    renderAQICard();
    renderQuickCityChips();
    renderCityCards();
    renderForecastPage();
    renderDynamicAlerts();
    updateFloatingAssistantMeta();

    if (state.leafletMap) {
      state.leafletMap.setView([location.lat, location.lon], 10);
      updateMapMarker(location.lat, location.lon);
    }
  } catch (err) {
    showHomeState('error');
    document.getElementById('home-error-msg').textContent = `Error: ${err.message}`;
    toast('Failed to load weather data', 'error');
  }
}

// ── Keyless fetchWeather & fetchWeatherByCoords (Open-Meteo) ──
async function fetchWeather(cityQuery) {
  const cleaned = cityQuery.trim();
  if (!cleaned) return;

  // Match quick-select cities first (handles "Ujjain" or "Ujjain, India" cleanly)
  const firstToken = cleaned.split(',')[0].trim().toLowerCase();
  const quickMatch = CONFIG.QUICK_CITIES.find(
    c => c.name.toLowerCase() === cleaned.toLowerCase() || c.name.toLowerCase() === firstToken
  );
  if (quickMatch && (cleaned.toLowerCase() === quickMatch.name.toLowerCase() || cleaned.toLowerCase().includes('india'))) {
    await loadWeatherForLocation(quickMatch);
    return;
  }

  showHomeState('loading');
  try {
    const results = await geocodeCities(firstToken || cleaned, 1);
    if (!results.length) {
      showHomeState('error');
      document.getElementById('home-error-msg').textContent = `City "${cleaned}" not found. Please check the spelling or pick a city from the autocomplete dropdown.`;
      toast('City not found', 'error');
      return;
    }
    const r = results[0];
    await loadWeatherForLocation({
      name: r.name,
      admin1: r.admin1 || '',
      country: r.country || r.country_code || '',
      countryCode: r.country_code || '',
      lat: r.latitude,
      lon: r.longitude,
    });
  } catch (err) {
    showHomeState('error');
    document.getElementById('home-error-msg').textContent = `Error: ${err.message}`;
    toast('Failed to load weather data', 'error');
  }
}

async function fetchWeatherByCoords(lat, lon) {
  let loc = {
    name: `Location (${lat.toFixed(2)}°, ${lon.toFixed(2)}°)`,
    admin1: '',
    country: 'Coordinates',
    countryCode: '',
    lat,
    lon,
  };

  try {
    const rev = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}`);
    if (rev.ok) {
      const data = await rev.json();
      const addr = data.address || {};
      const cityName = addr.city || addr.town || addr.village || addr.county || addr.state_district;
      if (cityName) {
        loc = {
          name: cityName,
          admin1: addr.state || '',
          country: addr.country || '',
          countryCode: (addr.country_code || '').toUpperCase(),
          lat,
          lon,
        };
      }
    }
  } catch (_) {
    // Fallback to coordinate label
  }

  await loadWeatherForLocation(loc);
}

function showHomeState(s) {
  document.getElementById('home-loading').style.display = s === 'loading' ? 'flex' : 'none';
  document.getElementById('home-error').style.display = s === 'error' ? 'flex' : 'none';
  document.getElementById('home-content').style.display = s === 'content' ? 'block' : 'none';
}

// ══════════════════════════════════════════════════════════════
// QUICK-SELECT CITY CHIPS & LIVE SEARCH AUTOCOMPLETE
// ══════════════════════════════════════════════════════════════
function renderQuickCityChips() {
  const container = document.getElementById('quick-city-chips');
  if (!container) return;
  container.innerHTML = '';

  CONFIG.QUICK_CITIES.forEach(city => {
    const isActive = state.currentLocation?.name?.toLowerCase() === city.name.toLowerCase();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `quick-city-chip${isActive ? ' active' : ''}`;
    btn.textContent = `📍 ${city.name}`;
    btn.setAttribute('aria-pressed', String(isActive));
    btn.addEventListener('click', () => {
      document.getElementById('home-search-input').value = `${city.name}, ${city.country}`;
      hideAutocomplete();
      loadWeatherForLocation(city);
    });
    container.appendChild(btn);
  });
}

const autocompleteControllers = [];

function hideAllAutocompletes() {
  autocompleteControllers.forEach(ctrl => ctrl.hide());
}

function hideAutocomplete() {
  hideAllAutocompletes();
}

function setupCityAutocomplete({ inputEl, dropdownEl, onSelect }) {
  if (!inputEl || !dropdownEl) return null;

  let timer = null;
  let results = [];
  let activeIdx = -1;

  function hide() {
    dropdownEl.style.display = 'none';
    dropdownEl.innerHTML = '';
    results = [];
    activeIdx = -1;
  }

  function highlight() {
    const items = dropdownEl.querySelectorAll('.autocomplete-item');
    items.forEach((el, idx) => el.classList.toggle('active', idx === activeIdx));
  }

  function selectItem(item) {
    const loc = {
      name: item.name,
      admin1: item.admin1 || '',
      country: item.country || item.country_code || '',
      countryCode: item.country_code || '',
      lat: item.latitude,
      lon: item.longitude,
    };
    hide();
    onSelect(loc, item);
  }

  function render(list) {
    results = list;
    activeIdx = -1;

    if (!results.length) {
      dropdownEl.innerHTML = '<div class="autocomplete-empty">No matching cities found.</div>';
      dropdownEl.style.display = 'block';
      return;
    }

    dropdownEl.innerHTML = '';
    results.forEach((item, idx) => {
      const regionText = [item.admin1, item.country].filter(Boolean).join(', ');
      const coordsText = `${item.latitude.toFixed(2)}°, ${item.longitude.toFixed(2)}°`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'autocomplete-item';
      btn.setAttribute('role', 'option');
      btn.dataset.index = String(idx);
      btn.innerHTML = `
        <div class="autocomplete-main">
          <span class="autocomplete-city">${escapeHtml(item.name)}</span>
          <span class="autocomplete-region">${escapeHtml(regionText || 'Unknown region')}</span>
        </div>
        <span class="autocomplete-coords">${coordsText}</span>
      `;
      btn.addEventListener('click', () => selectItem(item));
      dropdownEl.appendChild(btn);
    });

    dropdownEl.style.display = 'block';
  }

  inputEl.addEventListener('input', e => {
    const q = e.target.value.trim();
    clearTimeout(timer);
    if (q.length < 2) {
      hide();
      return;
    }
    timer = setTimeout(async () => {
      try {
        const list = await geocodeCities(q, 6);
        if (inputEl.value.trim().length >= 2) {
          render(list);
        }
      } catch (_) {
        hide();
      }
    }, 250);
  });

  inputEl.addEventListener('keydown', e => {
    if (!results.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % results.length;
      highlight();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + results.length) % results.length;
      highlight();
    } else if (e.key === 'Enter' && activeIdx >= 0) {
      e.preventDefault();
      selectItem(results[activeIdx]);
    } else if (e.key === 'Escape') {
      hide();
    }
  });

  const controller = { hide };
  autocompleteControllers.push(controller);
  return controller;
}

// 1) Home page search autocomplete
const homeSearchInput = document.getElementById('home-search-input');
setupCityAutocomplete({
  inputEl: homeSearchInput,
  dropdownEl: document.getElementById('search-autocomplete'),
  onSelect(loc) {
    homeSearchInput.value = [loc.name, loc.admin1, loc.country].filter(Boolean).join(', ');
    loadWeatherForLocation(loc);
  },
});

// 2) Maps & Alerts search autocomplete (stays on Maps & Alerts)
const mapsSearchInput = document.getElementById('maps-search-input');
setupCityAutocomplete({
  inputEl: mapsSearchInput,
  dropdownEl: document.getElementById('maps-search-autocomplete'),
  async onSelect(loc) {
    mapsSearchInput.value = [loc.name, loc.admin1, loc.country].filter(Boolean).join(', ');
    await loadWeatherForLocation(loc);
    toast(`Updated map & alerts for ${loc.name} ✅`, 'success');
  },
});

// 3) My Cities add-city search autocomplete (adds exact city without leaving My Cities)
const cityAddInput = document.getElementById('city-add-input');
setupCityAutocomplete({
  inputEl: cityAddInput,
  dropdownEl: document.getElementById('cities-search-autocomplete'),
  async onSelect(loc) {
    cityAddInput.value = '';
    await addCityFromLocation(loc);
  },
});

document.addEventListener('click', e => {
  if (!e.target.closest('.search-wrapper')) {
    hideAllAutocompletes();
  }
});

// ══════════════════════════════════════════════════════════════
// HOME PAGE & AQI RENDERING
// ══════════════════════════════════════════════════════════════
function renderHomeWeather(w, forecast) {
  const unit = tempUnit();
  const cityLabel = [w.name, w.admin1, w.country].filter((v, i, arr) => v && arr.indexOf(v) === i).slice(0, 2).join(', ');

  // Hero card
  document.getElementById('hero-city').textContent = cityLabel || w.name;
  document.getElementById('hero-datetime').textContent = formatDateTime(w.dt, w.timezone);
  document.getElementById('hero-temp').textContent = Math.round(convertTemp(w.tempC)) + unit;
  document.getElementById('hero-condition').textContent = w.condition;
  document.getElementById('hero-feels').textContent = `Feels like ${Math.round(convertTemp(w.feelsLikeC))}${unit}`;
  document.getElementById('hero-high').textContent = `↑ ${Math.round(convertTemp(w.tempMaxC))}${unit}`;
  document.getElementById('hero-low').textContent = `↓ ${Math.round(convertTemp(w.tempMinC))}${unit}`;
  document.getElementById('hero-icon').textContent = w.emoji || weatherEmoji(w.wmoCode);

  // Dynamic hero background
  if (w.gradient) document.getElementById('hero-card').style.background = w.gradient;

  // Detail cards
  document.getElementById('detail-humidity').textContent = w.humidity;
  document.getElementById('detail-wind').textContent = Math.round(convertWind(w.windKmh));
  document.getElementById('detail-wind-unit').textContent = windUnitLabel();
  document.getElementById('detail-pressure').textContent = w.pressure;
  document.getElementById('detail-visibility').textContent = w.visibilityKm ? w.visibilityKm.toFixed(1) : '—';

  // Env metrics (Maps & Alerts page)
  const uv = w.uvIndex ?? 0;
  const uvDesc = uv < 3 ? 'Low' : uv < 6 ? 'Moderate' : uv < 8 ? 'High' : uv < 11 ? 'Very High' : 'Extreme';
  document.getElementById('env-uv').textContent = uv.toFixed(1);
  document.getElementById('env-uv-desc').textContent = uvDesc;
  document.getElementById('env-vis').textContent = w.visibilityKm ? w.visibilityKm.toFixed(1) : '—';
  document.getElementById('env-pres').textContent = w.pressure;
  document.getElementById('env-rain').textContent = `${(w.precipMm || 0).toFixed(1)} mm · ${w.rainProb}%`;
  const rainDescEl = document.getElementById('env-rain-desc');
  if (rainDescEl) rainDescEl.textContent = 'precip · rain prob';

  // Sun
  document.getElementById('sun-rise').textContent = formatTime(w.sunrise, w.timezone);
  document.getElementById('sun-set').textContent = formatTime(w.sunset, w.timezone);

  // Maps city
  document.getElementById('maps-city-name').textContent = cityLabel || w.name;

  // Hourly strip (next 24 hours)
  renderHourlyStrip(forecast, w.timezone);
}

function renderAQICard() {
  const aqi = state.currentAQI;
  const card = document.getElementById('aqi-card');
  const valEl = document.getElementById('aqi-value');
  const catEl = document.getElementById('aqi-category');
  const pm25El = document.getElementById('aqi-pm25');
  const pm10El = document.getElementById('aqi-pm10');
  const adviceEl = document.getElementById('aqi-advice');

  if (!card || !aqi) return;

  card.classList.remove('aqi-good', 'aqi-moderate', 'aqi-moderate-high', 'aqi-unhealthy');
  card.classList.add(aqi.cssClass);

  const hasNum = aqi.us_aqi !== null && aqi.us_aqi !== undefined;
  valEl.textContent = hasNum ? Math.round(aqi.us_aqi) : '—';
  catEl.textContent = aqi.category;
  pm25El.textContent = `PM2.5: ${aqi.pm2_5 !== null && aqi.pm2_5 !== undefined ? aqi.pm2_5.toFixed(1) : '—'} µg/m³`;
  pm10El.textContent = `PM10: ${aqi.pm10 !== null && aqi.pm10 !== undefined ? aqi.pm10.toFixed(1) : '—'} µg/m³`;
  adviceEl.textContent = aqi.advice;

  // Sync Maps & Alerts Environmental AQI card
  const envAqi = document.getElementById('env-aqi');
  const envAqiDesc = document.getElementById('env-aqi-desc');
  if (envAqi) envAqi.textContent = hasNum ? Math.round(aqi.us_aqi) : '—';
  if (envAqiDesc) envAqiDesc.textContent = aqi.category;
}

function renderHourlyStrip(forecast, offset) {
  const strip = document.getElementById('hourly-strip');
  strip.innerHTML = '';
  const items = (forecast?.hourly || []).slice(0, 24);

  items.forEach((item, i) => {
    const isCurrent = i === 0;
    const time = isCurrent ? 'Now' : formatTime(item.dt, offset);
    const div = document.createElement('div');
    div.className = `hourly-item${isCurrent ? ' current' : ''}`;
    div.role = 'listitem';
    div.innerHTML = `
      <span class="hourly-time">${time}</span>
      <span class="hourly-icon">${item.emoji || weatherEmoji(item.wmoCode)}</span>
      <span class="hourly-temp">${Math.round(convertTemp(item.tempC))}${tempUnit()}</span>
    `;
    strip.appendChild(div);
  });
}

// ══════════════════════════════════════════════════════════════
// FORECAST PAGE
// ══════════════════════════════════════════════════════════════
function renderForecastPage() {
  if (!state.currentForecast || !state.currentWeather) return;

  const w = state.currentWeather;
  document.getElementById('forecast-subtitle').textContent =
    `${w.name}${w.country ? ', ' + w.country : ''} · Updated ${new Date().toLocaleTimeString()}`;

  renderChart();
  renderFiveDayCards();
  renderHourlyTable();
}

function getChartData() {
  const f = state.currentForecast;
  if (!f || !f.hourly?.length) return null;

  const offset = f.timezone || 0;
  // 24h: next 24 hourly points; 5d: sample every 3 hours across up to 120 hours (40 points)
  const items = state.selectedPeriod === '24h'
    ? f.hourly.slice(0, 24)
    : f.hourly.filter((_, idx) => idx % 3 === 0).slice(0, 40);

  const labels = items.map(item => {
    if (state.selectedPeriod === '5d') {
      return formatWeekdayHour(item.dt, offset);
    }
    return formatTime(item.dt, offset);
  });

  let data, label, unit, color;
  switch (state.selectedMetric) {
    case 'humidity':
      data = items.map(i => i.humidity);
      label = 'Humidity'; unit = '%'; color = '#06b6d4'; break;
    case 'wind':
      data = items.map(i => Math.round(convertWind(i.windKmh)));
      label = 'Wind Speed'; unit = windUnitLabel(); color = '#6366f1'; break;
    case 'rain':
      data = items.map(i => i.rainProb);
      label = 'Rain Probability'; unit = '%'; color = '#3b82f6'; break;
    default: // temp
      data = items.map(i => Math.round(convertTemp(i.tempC)));
      label = 'Temperature'; unit = tempUnit(); color = '#f97316'; break;
  }
  return { labels, data, label, unit, color };
}

function renderChart() {
  const chartData = getChartData();
  const canvas = document.getElementById('forecast-chart');
  const emptyEl = document.getElementById('chart-empty');
  const loadingEl = document.getElementById('chart-loading');

  if (!chartData) {
    canvas.style.display = 'none';
    emptyEl.style.display = 'flex';
    return;
  }

  canvas.style.display = 'block';
  emptyEl.style.display = 'none';
  loadingEl.style.display = 'flex';

  // Update summary KPI pills (Min / Avg / Max)
  const vals = chartData.data;
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const avgVal = Math.round(vals.reduce((sum, v) => sum + v, 0) / vals.length);
  const minEl = document.getElementById('chart-stat-min');
  const avgEl = document.getElementById('chart-stat-avg');
  const maxEl = document.getElementById('chart-stat-max');
  if (minEl) minEl.textContent = `${minVal}${chartData.unit}`;
  if (avgEl) avgEl.textContent = `${avgVal}${chartData.unit}`;
  if (maxEl) maxEl.textContent = `${maxVal}${chartData.unit}`;

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const gridColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(99,102,241,0.08)';
  const textColor = isDark ? '#94a3b8' : '#64748b';

  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, 260);
  gradient.addColorStop(0, chartData.color + '40');
  gradient.addColorStop(1, chartData.color + '00');

  if (state.forecastChart) {
    state.forecastChart.destroy();
    state.forecastChart = null;
  }

  state.forecastChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: chartData.labels,
      datasets: [{
        label: chartData.label,
        data: chartData.data,
        borderColor: chartData.color,
        backgroundColor: gradient,
        fill: true,
        tension: 0.45,
        pointBackgroundColor: chartData.color,
        pointBorderColor: isDark ? '#1a2235' : '#ffffff',
        pointBorderWidth: 3,
        pointRadius: 0,
        pointHoverRadius: 6,
        pointHitRadius: 16,
        borderWidth: 3,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      animation: { duration: 500, easing: 'easeInOutQuart' },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: isDark ? '#1a2235' : '#ffffff',
          borderColor: isDark ? '#334155' : '#e2e8f0',
          borderWidth: 1,
          titleColor: isDark ? '#f1f5f9' : '#0f172a',
          bodyColor: isDark ? '#94a3b8' : '#475569',
          padding: 12,
          cornerRadius: 10,
          displayColors: false,
          callbacks: {
            label: c => `${chartData.label}: ${c.parsed.y} ${chartData.unit}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: {
            color: textColor,
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: state.selectedPeriod === '24h' ? 8 : 9,
            font: { size: 11 },
          },
        },
        y: {
          grid: { color: gridColor, tickLength: 0 },
          border: { display: false, dash: [4, 4] },
          ticks: {
            color: textColor,
            padding: 8,
            maxTicksLimit: 5,
            font: { size: 11 },
            callback: v => `${v}${chartData.unit}`,
          },
        },
      },
    },
  });

  loadingEl.style.display = 'none';
  document.getElementById('chart-title').textContent = `${chartData.label} Trend`;
  const legendEl = document.getElementById('chart-legend');
  if (legendEl) {
    legendEl.textContent = `${state.selectedPeriod === '24h' ? 'Next 24 Hours' : '5-Day Outlook'} · Live Curve`;
  }
}

function updateChartTheme() {
  if (state.currentForecast) renderChart();
}

function renderFiveDayCards() {
  const f = state.currentForecast;
  const container = document.getElementById('forecast-5day');
  container.innerHTML = '';

  const offset = f.timezone || 0;
  const unit = tempUnit();

  (f.daily || []).slice(0, 5).forEach((day, idx) => {
    const localMs = (day.dt + offset) * 1000;
    const d = new Date(localMs);
    const dayName = idx === 0
      ? 'Today'
      : new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d);

    const high = Math.round(convertTemp(day.tempMaxC));
    const low = Math.round(convertTemp(day.tempMinC));

    const card = document.createElement('div');
    card.className = `forecast-day-card${idx === 0 ? ' today' : ''}`;
    card.innerHTML = `
      <div class="day-name">${dayName}</div>
      <div class="day-icon">${day.emoji || weatherEmoji(day.wmoCode)}</div>
      <div class="day-condition">${day.condition}</div>
      <div class="day-hl">
        <span class="day-high">${high}${unit}</span>
        <span class="day-low">${low}${unit}</span>
      </div>
    `;
    container.appendChild(card);
  });
}

function renderHourlyTable() {
  const f = state.currentForecast;
  const tbody = document.getElementById('hourly-table-body');
  tbody.innerHTML = '';
  const offset = f.timezone || 0;

  (f.hourly || []).slice(0, 24).forEach(item => {
    const time = formatWeekdayTime(item.dt, offset);
    const tr = document.createElement('tr');
    tr.style.borderBottom = '1px solid var(--border-card)';
    tr.innerHTML = `
      <td style="padding:10px 8px;">${time}</td>
      <td style="text-align:center;padding:10px 8px;font-size:1.25rem;">${item.emoji || weatherEmoji(item.wmoCode)}</td>
      <td style="text-align:center;padding:10px 8px;font-weight:700;">${Math.round(convertTemp(item.tempC))}${tempUnit()}</td>
      <td style="text-align:center;padding:10px 8px;color:var(--text-secondary);">${item.humidity}%</td>
      <td style="text-align:center;padding:10px 8px;color:var(--text-secondary);">${Math.round(convertWind(item.windKmh))} ${windUnitLabel()}</td>
      <td style="text-align:center;padding:10px 8px;color:var(--text-secondary);">${item.rainProb}%</td>
    `;
    tbody.appendChild(tr);
  });
}

// Metric & period tab event handlers
document.querySelectorAll('[data-metric]').forEach(btn => {
  btn.addEventListener('click', () => {
    state.selectedMetric = btn.dataset.metric;
    document.querySelectorAll('[data-metric]').forEach(b => b.classList.toggle('active', b.dataset.metric === state.selectedMetric));
    renderChart();
  });
});
document.querySelectorAll('[data-period]').forEach(btn => {
  btn.addEventListener('click', () => {
    state.selectedPeriod = btn.dataset.period;
    document.querySelectorAll('[data-period]').forEach(b => b.classList.toggle('active', b.dataset.period === state.selectedPeriod));
    renderChart();
  });
});

// ══════════════════════════════════════════════════════════════
// MAP PAGE & DYNAMIC WEATHER ALERTS
// ══════════════════════════════════════════════════════════════
function initMap() {
  if (state.leafletMap) {
    setTimeout(() => state.leafletMap.invalidateSize(), 150);
    if (state.currentWeather) {
      const { lat, lon } = state.currentWeather.coord;
      state.leafletMap.setView([lat, lon], 10);
      updateMapMarker(lat, lon);
    }
    return;
  }

  // Default centre: Ujjain, India (23.1765, 75.7885)
  const lat = state.currentWeather?.coord?.lat || CONFIG.DEFAULT_LOCATION.lat;
  const lon = state.currentWeather?.coord?.lon || CONFIG.DEFAULT_LOCATION.lon;

  state.leafletMap = L.map('weather-map').setView([lat, lon], 10);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 18,
  }).addTo(state.leafletMap);

  if (state.currentWeather) {
    updateMapMarker(lat, lon);
  }

  // Click to get weather directly on Maps & Alerts (stays on current page)
  state.leafletMap.on('click', async e => {
    const { lat: clickLat, lng: clickLon } = e.latlng;
    toast('Updating map & alerts for selected point…', 'info');
    await fetchWeatherByCoords(clickLat, clickLon);
  });
}

function updateMapMarker(lat, lon) {
  if (!state.leafletMap) return;
  if (state.leafletMarker) state.leafletMarker.remove();
  const w = state.currentWeather;
  const popup = w
    ? `<b>${escapeHtml(w.name)}</b><br>${w.emoji} ${Math.round(convertTemp(w.tempC))}${tempUnit()}<br>${escapeHtml(w.condition)}`
    : 'Selected location';

  state.leafletMarker = L.marker([lat, lon])
    .addTo(state.leafletMap)
    .bindPopup(popup)
    .openPopup();
}

function renderDynamicAlerts() {
  const container = document.getElementById('alerts-container');
  const homeBanner = document.getElementById('alert-banner');
  const homeTitle = document.getElementById('alert-title');
  const homeDesc = document.getElementById('alert-desc');

  const w = state.currentWeather;
  if (!container || !w) return;

  const alerts = [];
  const uv = Number(w.uvIndex || 0);
  const rainProb = Number(w.rainProb || 0);
  const windKmh = Number(w.windKmh || 0);

  if (uv >= 7) {
    alerts.push({
      icon: '☀️',
      severity: uv >= 11 ? 'EXTREME' : 'SEVERE',
      severityClass: uv >= 11 ? 'severity-extreme' : 'severity-severe',
      title: `High UV Index Warning (UV ${uv.toFixed(1)})`,
      desc: `UV Index in ${w.name} has reached ${uv.toFixed(1)} (>= 7). Apply SPF 30+ sunscreen, wear UV sunglasses, and limit direct midday sun exposure.`,
    });
  }

  if (rainProb >= 60) {
    alerts.push({
      icon: '🌧',
      severity: rainProb >= 80 ? 'SEVERE' : 'MODERATE',
      severityClass: rainProb >= 80 ? 'severity-severe' : 'severity-moderate',
      title: `Rain Probability Warning (${rainProb}%)`,
      desc: `Rain probability in ${w.name} is ${rainProb}% (>= 60%). Carry an umbrella or raincoat and plan outdoor travel carefully.`,
    });
  }

  if (windKmh >= 30) {
    const displayWind = `${Math.round(convertWind(windKmh))} ${windUnitLabel()}`;
    alerts.push({
      icon: '💨',
      severity: windKmh >= 50 ? 'SEVERE' : 'MODERATE',
      severityClass: windKmh >= 50 ? 'severity-severe' : 'severity-moderate',
      title: `Strong Wind Warning (${Math.round(windKmh)} km/h)`,
      desc: `Wind speed in ${w.name} is ${Math.round(windKmh)} km/h (${displayWind}, >= 30 km/h). Secure loose items and exercise caution outdoors.`,
    });
  }

  if (!alerts.length) {
    container.innerHTML = `
      <div class="card state-empty" style="padding:var(--space-xl);">
        <div class="state-icon">✅</div>
        <p>No active weather warnings for <strong>${escapeHtml(w.name)}</strong> right now.</p>
        <p style="font-size:0.8rem;color:var(--text-muted);">
          Live checks: UV Index ${uv.toFixed(1)} (&lt; 7) · Rain Prob ${rainProb}% (&lt; 60%) · Wind ${Math.round(windKmh)} km/h (&lt; 30 km/h)
        </p>
      </div>
    `;
    if (homeBanner) homeBanner.style.display = 'none';
    return;
  }

  container.innerHTML = alerts.map(a => `
    <div class="alert-card anim-fade-in">
      <div style="font-size:1.75rem;flex-shrink:0;">${a.icon}</div>
      <div style="flex:1;">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
          <span style="font-weight:700;font-size:1rem;">${escapeHtml(a.title)}</span>
          <span class="alert-severity ${a.severityClass}">${a.severity}</span>
        </div>
        <p style="font-size:0.9rem;color:var(--text-secondary);">${escapeHtml(a.desc)}</p>
      </div>
    </div>
  `).join('');

  if (homeBanner && homeTitle && homeDesc) {
    homeTitle.textContent = alerts.length === 1 ? alerts[0].title : `${alerts.length} Active Weather Warnings`;
    homeDesc.textContent = alerts.map(a => a.title).join(' · ');
    homeBanner.style.display = 'flex';
  }
}

// Maps search form (updates Maps & Alerts in place without redirecting to Home)
document.getElementById('maps-search-form').addEventListener('submit', async e => {
  e.preventDefault();
  const city = document.getElementById('maps-search-input').value.trim();
  hideAllAutocompletes();
  if (!city) return;
  await fetchWeather(city);
  if (state.currentWeather) {
    toast(`Updated map & alerts for ${state.currentWeather.name} ✅`, 'success');
  }
});

// ══════════════════════════════════════════════════════════════
// FLOATING WEATHER ASSISTANT (CHATBOT)
// ══════════════════════════════════════════════════════════════
const CHAT_RULES = [
  {
    patterns: ['aqi', 'air quality', 'pollution', 'pm2', 'pm10', 'breath', 'smog'],
    response(w) {
      const aqi = state.currentAQI;
      if (!aqi || aqi.us_aqi === null || aqi.us_aqi === undefined) {
        return `🌬 Live AQI data is not available for **${w.name}** right now.`;
      }
      return `🌬 **Air Quality in ${w.name}**: US AQI is **${Math.round(aqi.us_aqi)} (${aqi.category})** · PM2.5: **${aqi.pm2_5?.toFixed(1) ?? '—'} µg/m³** · PM10: **${aqi.pm10?.toFixed(1) ?? '—'} µg/m³**. ${aqi.advice}`;
    },
  },
  {
    patterns: ['outfit', 'wear', 'cloth', 'dress', 'jacket', 'coat', 'sweater'],
    response(w) {
      const tC = w.tempC;
      const tDisplay = `${Math.round(convertTemp(tC))}${tempUnit()}`;
      const tips = [];
      if (tC >= 30) tips.push('light, breathable cotton or linen clothing');
      else if (tC >= 20) tips.push('comfortable casual wear (t-shirt or light shirt)');
      else if (tC >= 12) tips.push('a light jacket, hoodie, or layered long sleeves');
      else tips.push('a warm coat, sweater, and layered winter wear');

      if (w.rainProb >= 50 || (w.wmoCode >= 51 && w.wmoCode <= 82) || w.wmoCode >= 95) {
        tips.push('a waterproof jacket or umbrella');
      }
      if (w.uvIndex >= 6) {
        tips.push('sunglasses, a cap, and SPF 30+ sunscreen');
      }
      if (w.windKmh >= 25) {
        tips.push('a windbreaker for gusty winds');
      }
      if (state.currentAQI?.us_aqi > 150) {
        tips.push('an N95/protective mask due to unhealthy AQI');
      } 
      return `👕 **Outfit Advice for ${w.name}** (${tDisplay}, ${w.condition}): Wear ${tips.join(', ')}.`;
    },
  },
  {
    patterns: ['rain', 'umbrella', 'precipitation', 'wet', 'chance', 'shower'],
    response(w, f) {
      const chance = w.rainProb ?? 0;
      const nextPeak = Math.max(chance, ...((f?.hourly || []).slice(0, 6).map(h => h.rainProb || 0)));
      const isRaining = (w.wmoCode >= 51 && w.wmoCode <= 67) || (w.wmoCode >= 80 && w.wmoCode <= 82) || w.wmoCode >= 95;
      if (isRaining) return `🌧 Yes! It's currently experiencing **${w.condition.toLowerCase()}** in **${w.name}** (${w.precipMm.toFixed(1)} mm). Definitely carry an umbrella!`;
      if (nextPeak >= 60) return `☂ There is a **${nextPeak}% chance** of rain over the next few hours in **${w.name}**. Definitely take an umbrella!`;
      if (nextPeak >= 30) return `🌦 Moderate **${nextPeak}% chance** of rain in **${w.name}** soon. Carrying an umbrella is a smart precaution.`;
      return `✅ Rain chances in **${w.name}** are low (**${nextPeak}%** over the next 6 hours). You likely won't need an umbrella today.`;
    },
  },
  {
    patterns: ['live weather', 'live', 'current weather', 'condition', 'weather', 'like outside', 'how is'],
    response(w) {
      const u = tempUnit();
      const t = Math.round(convertTemp(w.tempC));
      const feels = Math.round(convertTemp(w.feelsLikeC));
      const wind = Math.round(convertWind(w.windKmh));
      const aqiTxt = state.currentAQI?.us_aqi != null ? ` · AQI **${Math.round(state.currentAQI.us_aqi)} (${state.currentAQI.category})**` : '';
      return `${w.emoji} **Live Weather in ${w.name}**: **${t}${u}** (feels like ${feels}${u}), ${w.condition} · Humidity **${w.humidity}%** · Wind **${wind} ${windUnitLabel()}** · Rain chance **${w.rainProb}%**${aqiTxt}.`;
    },
  },
  {
    patterns: ['temperature', 'temp', 'hot', 'cold', 'warm', 'cool', 'degrees'],
    response(w) {
      const t = Math.round(convertTemp(w.tempC));
      const feels = Math.round(convertTemp(w.feelsLikeC));
      const u = tempUnit();
      let feel = 'Comfortable temperature. 😊';
      if (w.tempC > 32) feel = 'Quite hot — stay hydrated! ☀️';
      else if (w.tempC < 8) feel = 'Chilly — dress warmly! 🧥';
      return `🌡 The current temperature in **${w.name}** is **${t}${u}**, feeling like **${feels}${u}** (High ${Math.round(convertTemp(w.tempMaxC))}${u} / Low ${Math.round(convertTemp(w.tempMinC))}${u}). ${feel}`;
    },
  },
  {
    patterns: ['wind', 'windy', 'breeze', 'gust'],
    response(w) {
      const kmh = w.windKmh;
      const speed = Math.round(convertWind(kmh));
      let desc = 'calm';
      if (kmh >= 30) desc = 'strong & gusty — caution outdoors!';
      else if (kmh >= 20) desc = 'quite breezy';
      else if (kmh >= 10) desc = 'a moderate breeze';
      else if (kmh >= 4) desc = 'a light breeze';
      return `💨 Winds in **${w.name}** are **${desc}** at **${speed} ${windUnitLabel()}** (${Math.round(kmh)} km/h).`;
    },
  },
  {
    patterns: ['humidity', 'humid', 'dry', 'moisture'],
    response(w) {
      const h = w.humidity;
      let feel = 'Comfortable humidity. 😊';
      if (h > 80) feel = 'Very humid — it may feel muggy. 💧';
      else if (h > 60) feel = 'Moderately humid.';
      else if (h < 30) feel = 'Quite dry — drink plenty of water! 🥤';
      return `💧 Humidity in **${w.name}** is **${h}%**. ${feel}`;
    },
  },
  {
    patterns: ['pressure', 'barometric'],
    response(w) {
      return `🌡 Atmospheric pressure in **${w.name}** is **${w.pressure} hPa**.`;
    },
  },
  {
    patterns: ['visibility', 'fog', 'foggy', 'see'],
    response(w) {
      const vis = w.visibilityKm?.toFixed(1);
      if (!vis) return `👁 Visibility data is not available for ${w.name}.`;
      return `👁 Visibility in **${w.name}** is **${vis} km**. ${parseFloat(vis) < 1 ? 'Very low visibility — drive carefully!' : parseFloat(vis) < 5 ? 'Reduced visibility.' : 'Clear visibility conditions. ✅'}`;
    },
  },
  {
    patterns: ['outside', 'outdoor', 'go out', 'walk', 'exercise'],
    response(w) {
      const badRain = w.rainProb >= 60 || w.wmoCode >= 61;
      const badAqi = state.currentAQI?.us_aqi > 150;
      const hot = w.tempC > 36;
      const cold = w.tempC < 2;
      if (badRain) return `⚠️ High rain risk (${w.rainProb}%) in ${w.name} — not ideal for outdoor workouts without rain gear.`;
      if (badAqi) return `⚠️ Air quality is Unhealthy (AQI ${Math.round(state.currentAQI.us_aqi)}) in ${w.name} — consider indoor exercise today.`;
      if (hot) return `☀️ Very warm in ${w.name} (${Math.round(convertTemp(w.tempC))}${tempUnit()}). Avoid peak afternoon sun and stay hydrated.`;
      if (cold) return `🥶 Cold in ${w.name}! Bundle up warmly if heading outside.`;
      return `✅ Great conditions in **${w.name}** (${Math.round(convertTemp(w.tempC))}${tempUnit()}, ${w.condition}) — a good time to go outside!`;
    },
  },
  {
    patterns: ['tomorrow', 'forecast', 'next day'],
    response(w, f) {
      const tom = f?.daily?.[1];
      if (!tom) return `📅 Tomorrow's forecast is not loaded yet for ${w.name}.`;
      const u = tempUnit();
      return `📅 **Tomorrow in ${w.name}**: ${tom.emoji} ${tom.condition}, High **${Math.round(convertTemp(tom.tempMaxC))}${u}** / Low **${Math.round(convertTemp(tom.tempMinC))}${u}**, Rain probability **${tom.rainProbMax}%**.`;
    },
  },
  {
    patterns: ['sunrise', 'sunset', 'sun'],
    response(w) {
      return `🌅 In **${w.name}**: Sunrise at **${formatTime(w.sunrise, w.timezone)}** and sunset at **${formatTime(w.sunset, w.timezone)}**.`;
    },
  },
  {
    patterns: ['uv', 'sunburn', 'sunscreen'],
    response(w) {
      const uv = w.uvIndex ?? 0;
      return `☀️ Live UV Index in **${w.name}**: **${uv.toFixed(1)}**. ${uv >= 7 ? 'High UV (>= 7)! Use SPF 30+ sunscreen and wear sunglasses.' : uv >= 3 ? 'Moderate UV — sunscreen recommended.' : 'Low UV right now.'}`;
    },
  },
  {
    patterns: ['hello', 'hi', 'hey', 'good morning', 'good afternoon', 'greet'],
    response(w) {
      const hour = new Date().getHours();
      const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
      return `${greeting}!  Ask me about live weather, AQI air quality, rain chances, or outfit advice for **${w?.name || 'your city'}**.`;
    },
  },
  {
    patterns: ['help', 'what can you do', 'capabilities'],
    response() {
      return `🤖 I can help with:\n• Live weather & temperature\n• Live US AQI, PM2.5 & PM10 health advice\n• Rain chances & umbrella advice\n• Outfit & clothing recommendations\n• Wind, UV index & tomorrow's forecast`;
    },
  },
];

function matchChatRule(input) {
  const lower = input.toLowerCase();
  for (const rule of CHAT_RULES) {
    if (rule.patterns.some(p => lower.includes(p))) return rule;
  }
  return null;
}

function chatRespond(userInput) {
  const w = state.currentWeather;
  const f = state.currentForecast;

  if (!w) {
    return '🔍 Weather data is still loading. Please select a city on the Home page first!';
  }

  const rule = matchChatRule(userInput);
  if (rule) {
    return rule.response(w, f).replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
  }

  return `💭🤔 I can answer questions about <strong>live weather</strong>, <strong>AQI air quality</strong>, <strong>rain chances</strong>, <strong>outfit advice</strong>, wind, UV index, or tomorrow's forecast in <strong>${escapeHtml(w.name)}</strong>.`;
}

function appendFloatingMessage(role, content, isHtml = true) {
  const container = document.getElementById('floating-chat-messages');
  if (!container) return;
  const div = document.createElement('div');
  div.className = `message ${role} anim-fade-in`;
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const avatar = role === 'user' ? '👤' : '🤖';
  const safeContent = isHtml ? content : escapeHtml(content);
  div.innerHTML = `
    <span class="message-avatar">${avatar}</span>
    <div>
      <div class="message-bubble">${safeContent}</div>
      <div class="message-time">${time}</div>
    </div>
  `;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

function showFloatingTyping() {
  const container = document.getElementById('floating-chat-messages');
  if (!container) return;
  const div = document.createElement('div');
  div.className = 'message assistant';
  div.id = 'floating-typing-indicator';
  div.innerHTML = `
    <span class="message-avatar">🤖</span>
    <div class="message-bubble">
      <div class="typing-indicator">
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
      </div>
    </div>
  `;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

function removeFloatingTyping() {
  const el = document.getElementById('floating-typing-indicator');
  if (el) el.remove();
}

function sendFloatingChatMessage(text) {
  const clean = text.trim();
  if (!clean) return;
  appendFloatingMessage('user', clean, false);
  const input = document.getElementById('floating-chat-input');
  if (input) input.value = '';
  showFloatingTyping();

  setTimeout(() => {
    removeFloatingTyping();
    const response = chatRespond(clean);
    appendFloatingMessage('assistant', response, true);
  }, 350 + Math.random() * 350);
}

function updateAssistantBackButton() {
  const backBtn = document.getElementById('assistant-back-btn');
  if (!backBtn) return;
  const pageName = PAGE_LABELS[state.currentPage] || 'Home';
  backBtn.textContent = `← Back to ${pageName}`;
  backBtn.setAttribute('aria-label', `Back to ${pageName}`);
}

function updateFloatingAssistantMeta() {
  const meta = document.getElementById('floating-chat-meta');
  if (!meta) return;
  const w = state.currentWeather;
  if (!w) {
    meta.textContent = 'Ready · Loading city…';
    return;
  }
  const t = Math.round(convertTemp(w.tempC)) + tempUnit();
  const aqiTxt = state.currentAQI?.us_aqi != null ? ` · AQI ${Math.round(state.currentAQI.us_aqi)}` : '';
  meta.textContent = `${w.name} · ${t}${aqiTxt}`;
}

function openFloatingAssistant() {
  const popup = document.getElementById('floating-assistant-popup');
  const fab = document.getElementById('floating-assistant-btn');
  if (!popup || !fab) return;
  state.assistantOpen = true;
  updateAssistantBackButton();
  updateFloatingAssistantMeta();
  popup.classList.add('open');
  popup.setAttribute('aria-hidden', 'false');
  fab.classList.add('hidden');
  fab.setAttribute('aria-expanded', 'true');
  setTimeout(() => document.getElementById('floating-chat-input')?.focus(), 180);
}

function closeFloatingAssistant() {
  const popup = document.getElementById('floating-assistant-popup');
  const fab = document.getElementById('floating-assistant-btn');
  if (!popup || !fab) return;
  state.assistantOpen = false;
  popup.classList.remove('open');
  popup.setAttribute('aria-hidden', 'true');
  fab.classList.remove('hidden');
  fab.setAttribute('aria-expanded', 'false');
}

document.getElementById('floating-assistant-btn')?.addEventListener('click', openFloatingAssistant);
document.getElementById('assistant-back-btn')?.addEventListener('click', closeFloatingAssistant);
document.getElementById('floating-chat-send-btn')?.addEventListener('click', () => {
  sendFloatingChatMessage(document.getElementById('floating-chat-input').value);
});
document.getElementById('floating-chat-input')?.addEventListener('keydown', e => {
  if (e.key === 'Enter') sendFloatingChatMessage(e.target.value);
  if (e.key === 'Escape') closeFloatingAssistant();
});
document.getElementById('floating-clear-chat-btn')?.addEventListener('click', () => {
  const container = document.getElementById('floating-chat-messages');
  if (!container) return;
  container.innerHTML = `
    <div class="message assistant anim-fade-in">
      <span class="message-avatar">🤖</span>
      <div>
        <div class="message-bubble">Chat cleared. Ask me about live weather, AQI air quality, rain chances, or outfit advice! 🌤</div>
        <div class="message-time">${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
      </div>
    </div>`;
});
document.querySelectorAll('.floating-chip').forEach(chip => {
  chip.addEventListener('click', () => sendFloatingChatMessage(chip.dataset.q || chip.textContent));
});
document.getElementById('home-open-assistant')?.addEventListener('click', openFloatingAssistant);
document.getElementById('home-open-assistant')?.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFloatingAssistant(); }
});

// ══════════════════════════════════════════════════════════════
// MY CITIES
// ══════════════════════════════════════════════════════════════
function saveCitiesToStorage() {
  localStorage.setItem('weatherly-cities', JSON.stringify(state.savedCities));
}

async function addCityFromLocation(loc) {
  if (!loc || !loc.name) return;
  if (state.savedCities.find(c => c.name?.toLowerCase() === loc.name.toLowerCase())) {
    toast(`${loc.name} is already saved`, 'warning');
    return;
  }

  try {
    const omData = await fetchOpenMeteoForecast(loc.lat, loc.lon);
    const { weather } = normalizeOpenMeteoWeather(omData, loc);

    state.savedCities.push({
      name: weather.name,
      admin1: weather.admin1,
      country: weather.country,
      lat: loc.lat,
      lon: loc.lon,
      tempC: weather.tempC,
      highC: weather.tempMaxC,
      lowC: weather.tempMinC,
      windKmh: weather.windKmh,
      humidity: weather.humidity,
      condition: weather.condition,
      icon: weather.wmoCode,
      favorite: false,
    });
    saveCitiesToStorage();
    addRecentSearch(weather.name);
    renderCityCards();
    toast(`${weather.name} added to My Cities ✅`, 'success');
  } catch (err) {
    toast(`Could not add "${loc.name}": ${err.message}`, 'error');
  }
}

async function addCity(cityName) {
  const clean = cityName.trim();
  if (!clean) return;
  const firstToken = clean.split(',')[0].trim();
  if (state.savedCities.find(c => c.name?.toLowerCase() === firstToken.toLowerCase())) {
    toast(`${firstToken} is already saved`, 'warning');
    return;
  }

  try {
    const results = await geocodeCities(firstToken || clean, 1);
    if (!results.length) {
      toast(`Could not find "${clean}"`, 'error');
      return;
    }
    const r = results[0];
    await addCityFromLocation({
      name: r.name,
      admin1: r.admin1 || '',
      country: r.country || r.country_code || '',
      countryCode: r.country_code || '',
      lat: r.latitude,
      lon: r.longitude,
    });
  } catch (err) {
    toast(`Could not add "${clean}": ${err.message}`, 'error');
  }
}

function removeCity(name) {
  state.savedCities = state.savedCities.filter(c => c.name !== name);
  state.compareCities.delete(name);
  saveCitiesToStorage();
  renderCityCards();
  renderComparePanel();
  toast(`${name} removed`, 'info');
}

function toggleFavorite(name) {
  const city = state.savedCities.find(c => c.name === name);
  if (!city) return;
  city.favorite = !city.favorite;
  saveCitiesToStorage();
  renderCityCards();
  toast(city.favorite ? `${name} added to favorites ⭐` : `${name} removed from favorites`, 'info');
}

function toggleCompare(name) {
  if (state.compareCities.has(name)) {
    state.compareCities.delete(name);
  } else {
    if (state.compareCities.size >= 4) { toast('Select up to 4 cities to compare', 'warning'); return; }
    state.compareCities.add(name);
  }
  renderCityCards();
  renderComparePanel();
}

function renderCityCards() {
  const grid = document.getElementById('cities-grid');
  const emptyEl = document.getElementById('cities-empty');
  grid.innerHTML = '';

  const sorted = [...state.savedCities].sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0));

  if (!sorted.length) {
    emptyEl.style.display = 'flex';
    return;
  }
  emptyEl.style.display = 'none';

  sorted.forEach(city => {
    const u = tempUnit();
    const isSelected = state.compareCities.has(city.name);
    const isActiveCity = state.currentLocation?.name?.toLowerCase() === city.name?.toLowerCase();
    const card = document.createElement('div');
    card.className = `city-card${isSelected ? ' selected' : ''}${isActiveCity ? ' active-city' : ''}`;
    card.setAttribute('role', 'article');
    card.setAttribute('aria-label', `${city.name} weather card`);
    card.innerHTML = `
      <div class="city-card-top">
        <div>
          <div class="city-name">
            ${escapeHtml(city.name)}
            ${isActiveCity ? '<span class="city-active-badge">● Active</span>' : ''}
          </div>
          <div class="city-country">${escapeHtml(city.country || '')}</div>
        </div>
        <div class="city-card-actions">
          <button class="city-fav-btn${city.favorite ? ' active' : ''}" data-name="${escapeHtml(city.name)}" title="${city.favorite ? 'Remove favorite' : 'Add favorite'}" aria-label="Toggle favorite">⭐</button>
          <button class="city-remove-btn" data-name="${escapeHtml(city.name)}" title="Remove city" aria-label="Remove ${escapeHtml(city.name)}">✕</button>
        </div>
      </div>
      <div class="city-temp-row">
        <div class="city-temp">${Math.round(convertTemp(city.tempC))}${u}</div>
        <div class="city-icon">${weatherEmoji(city.icon)}</div>
      </div>
      <div class="city-condition">${escapeHtml(city.condition || '')}</div>
      <div class="city-details">
        <div class="city-hl">
          <span class="city-high">↑${Math.round(convertTemp(city.highC))}${u}</span>
          <span class="city-low">↓${Math.round(convertTemp(city.lowC))}${u}</span>
        </div>
        <span>💧 ${city.humidity}%</span>
        <span>💨 ${Math.round(convertWind(city.windKmh))} ${windUnitLabel()}</span>
      </div>
      <div class="city-card-footer">
        <button class="btn btn-ghost btn-sm" data-compare="${escapeHtml(city.name)}">
          ${isSelected ? '✓ Comparing' : '+ Compare'}
        </button>
        <button class="btn btn-primary btn-sm" data-view-home="${escapeHtml(city.name)}">
          View Home →
        </button>
      </div>
    `;

    async function selectCityWeather() {
      if (typeof city.lat === 'number' && typeof city.lon === 'number') {
        await loadWeatherForLocation({
          name: city.name,
          admin1: city.admin1 || '',
          country: city.country || '',
          countryCode: '',
          lat: city.lat,
          lon: city.lon,
        });
      } else {
        await fetchWeather(city.name);
      }
    }

    card.querySelector('.city-fav-btn').addEventListener('click', e => { e.stopPropagation(); toggleFavorite(city.name); });
    card.querySelector('.city-remove-btn').addEventListener('click', e => { e.stopPropagation(); removeCity(city.name); });
    card.querySelector('[data-compare]').addEventListener('click', e => { e.stopPropagation(); toggleCompare(city.name); });
    card.querySelector('[data-view-home]').addEventListener('click', async e => {
      e.stopPropagation();
      await selectCityWeather();
      navigateTo('home');
    });
    card.addEventListener('click', async () => {
      await selectCityWeather();
      toast(`Active city switched to ${city.name} ✅`, 'success');
    });

    grid.appendChild(card);
  });
}

function renderComparePanel() {
  const panel = document.getElementById('compare-panel');
  const row = document.getElementById('compare-row');
  const selected = state.savedCities.filter(c => state.compareCities.has(c.name));

  if (selected.length < 2) { panel.style.display = 'none'; return; }
  panel.style.display = 'block';

  const cols = selected.length;
  row.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  row.innerHTML = selected.map(c => {
    const u = tempUnit();
    return `
      <div class="card" style="text-align:center;">
        <div style="font-size:2.5rem;margin-bottom:8px;">${weatherEmoji(c.icon)}</div>
        <div style="font-family:var(--font-display);font-size:1.1rem;font-weight:700;">${escapeHtml(c.name)}</div>
        <div style="font-family:var(--font-display);font-size:2.5rem;font-weight:800;margin:8px 0;">${Math.round(convertTemp(c.tempC))}${u}</div>
        <div style="color:var(--text-secondary);font-size:0.85rem;">${escapeHtml(c.condition || '')}</div>
        <div style="display:flex;justify-content:center;gap:12px;margin-top:8px;font-size:0.8rem;color:var(--text-muted);">
          <span>↑${Math.round(convertTemp(c.highC))}${u}</span><span>↓${Math.round(convertTemp(c.lowC))}${u}</span>
        </div>
        <div style="display:flex;justify-content:center;gap:12px;margin-top:6px;font-size:0.8rem;color:var(--text-muted);">
          <span>💧${c.humidity}%</span><span>💨${Math.round(convertWind(c.windKmh))} ${windUnitLabel()}</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderRecentChips() {
  const container = document.getElementById('recent-chips');
  if (!container) return;
  container.innerHTML = '';
  if (!state.recentSearches.length) {
    const recent = document.getElementById('recent-section');
    if (recent) recent.style.display = 'none';
    return;
  }
  const recent = document.getElementById('recent-section');
  if (recent) recent.style.display = 'block';

  state.recentSearches.forEach(city => {
    const chip = document.createElement('button');
    chip.className = 'recent-chip';
    chip.textContent = city;
    chip.addEventListener('click', async () => {
      await fetchWeather(city);
      toast(`Active city switched to ${city} ✅`, 'success');
    });
    container.appendChild(chip);
  });
}

// City add controls
document.getElementById('city-add-btn').addEventListener('click', () => {
  hideAllAutocompletes();
  addCity(document.getElementById('city-add-input').value.trim());
  document.getElementById('city-add-input').value = '';
});
document.getElementById('city-add-input').addEventListener('keydown', e => {
  if (e.defaultPrevented) return;
  if (e.key === 'Enter') {
    hideAllAutocompletes();
    addCity(e.target.value.trim());
    e.target.value = '';
  }
});

// ══════════════════════════════════════════════════════════════
// HOME SEARCH & GEOLOCATION
// ══════════════════════════════════════════════════════════════
document.getElementById('home-search-form').addEventListener('submit', e => {
  e.preventDefault();
  const val = document.getElementById('home-search-input').value.trim();
  hideAutocomplete();
  if (val) fetchWeather(val);
});

document.getElementById('location-btn').addEventListener('click', () => {
  if (!navigator.geolocation) { toast('Geolocation is not supported by your browser', 'error'); return; }
  toast('Requesting your location…', 'info');
  navigator.geolocation.getCurrentPosition(
    pos => fetchWeatherByCoords(pos.coords.latitude, pos.coords.longitude),
    err => toast(`Location access denied: ${err.message}`, 'error'),
    { timeout: 10000 }
  );
});

// ── Refresh city cards when unit changes ──
function refreshCityCards() {
  // Instantly re-render with converted canonical Celsius/kmh values
  renderCityCards();
  renderComparePanel();
}

// ── Utility ──
function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ══════════════════════════════════════════════════════════════
// INITIALISATION
// ══════════════════════════════════════════════════════════════
function init() {
  applyTheme(state.theme);

  document.querySelectorAll('.unit-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.unit === state.unit);
  });

  renderQuickCityChips();
  renderCityCards();
  renderRecentChips();
  updateAssistantBackButton();

  // Load live weather + AQI for default city (Ujjain, India) or last selected city
  loadWeatherForLocation(state.currentLocation);
}

// Auto-refresh every 10 minutes
setInterval(() => {
  if (state.currentLocation) {
    loadWeatherForLocation(state.currentLocation);
  }
}, 10 * 60 * 1000);

// Start
init();
