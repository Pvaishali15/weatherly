// =============================================================
// Weatherly — Configuration
// =============================================================
// Keyless live weather, geocoding & air quality via Open-Meteo:
//   Forecast:    https://api.open-meteo.com/v1/forecast
//   Geocoding:   https://geocoding-api.open-meteo.com/v1/search
//   Air Quality: https://air-quality-api.open-meteo.com/v1/air-quality
// =============================================================

const CONFIG = {
  FORECAST_BASE_URL: 'https://api.open-meteo.com/v1/forecast',
  GEO_BASE_URL: 'https://geocoding-api.open-meteo.com/v1/search',
  AQI_BASE_URL: 'https://air-quality-api.open-meteo.com/v1/air-quality',
  DEFAULT_LOCATION: {
    name: 'Ujjain',
    admin1: 'Madhya Pradesh',
    country: 'India',
    countryCode: 'IN',
    lat: 23.1765,
    lon: 75.7885,
  },
  QUICK_CITIES: [
    { name: 'Ujjain', admin1: 'Madhya Pradesh', country: 'India', countryCode: 'IN', lat: 23.1765, lon: 75.7885 },
    { name: 'Indore', admin1: 'Madhya Pradesh', country: 'India', countryCode: 'IN', lat: 22.7196, lon: 75.8577 },
    { name: 'Bhopal', admin1: 'Madhya Pradesh', country: 'India', countryCode: 'IN', lat: 23.2599, lon: 77.4126 },
    { name: 'Mumbai', admin1: 'Maharashtra', country: 'India', countryCode: 'IN', lat: 19.0760, lon: 72.8777 },
    { name: 'New Delhi', admin1: 'Delhi', country: 'India', countryCode: 'IN', lat: 28.6139, lon: 77.2090 },
  ],
  DEFAULT_UNIT: 'metric', // 'metric' = Celsius, 'imperial' = Fahrenheit
};
