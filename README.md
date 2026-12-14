# 🌤 Weatherly — Premium Weather Intelligence

A premium weather intelligence platform delivering real-time forecasts, interactive maps, and smart weather insights — beautifully designed and thoughtfully built.

---

## 📖 About the Project

Weatherly was built as a comprehensive, keyless weather intelligence web application powered by the **Open-Meteo Weather, Geocoding & Air Quality (AQI) APIs**. It presents live forecasts, hourly analytics, 5-day outlooks, US AQI health advisories, interactive maps, dynamic weather alerts, city comparisons, and a floating Weather Assistant accessible from every page.

---

## ✨ Main Features

- **🏠 Live Weather & AQI Dashboard**  
  Real-time temperature, humidity, wind, pressure, visibility, and live US AQI with PM2.5 / PM10 health advisories (`Good`, `Moderate`, `Moderate-High`, `Unhealthy`).
- **📈 Forecast & Analytics**  
  Interactive curved charts for temperature, humidity, wind, and precipitation over 24 hours or 5 days with min/avg/max insights.
- **🗺 Interactive Maps & Alerts**  
  Leaflet-powered map with city weather pins, environmental metrics, and dynamic UV Index (≥ 7), rain probability (≥ 60%), and wind speed (≥ 30 km/h) alert banners.
- **🤖 Floating Weather Assistant**  
  A rule-based floating assistant available across all pages for live weather, AQI air quality, rain chances, and outfit advice, complete with a dynamic `← Back to [Current Page]` header button.
- **🏙 My Cities**  
  Save multiple cities, mark favorites with local storage persistence, and compare conditions side by side.
- **🌙 Day / Night Mode**  
  Full theme switching across all pages with persistence and support for system preferences, plus dynamic **°C / °F** unit toggling.

---

## ⚙️ How It Works

1. **City Search & Autocomplete**  
   Pick a quick-select chip (`Ujjain`, `Indore`, `Bhopal`, `Mumbai`, `New Delhi`), type for live Open-Meteo geocoding suggestions across Home, Maps, and My Cities, or use GPS.
2. **Open-Meteo Weather & AQI APIs**  
   Weatherly queries the keyless Open-Meteo Forecast, Geocoding & Air Quality APIs for live weather, UV, and AQI data.
3. **Weather Information**  
   Parsed data is rendered into cards, AQI advisories, charts, maps, dynamic alerts, and assistant answers.

---

## 🛠 Technologies Used

| Technology | Role |
| --- | --- |
| **HTML5** | Semantic, accessible markup |
| **CSS3** | Custom properties, animations, grid |
| **JavaScript** | Vanilla ES6+, async/await, Fetch API |
| **Chart.js** | Smooth curved forecast graphs |
| **Leaflet.js** | Interactive weather map with OSM tiles |
| **Open-Meteo Weather & AQI APIs** | Keyless live forecast, geocoding & air quality engine |
| **Google Fonts** | Inter & Outfit typefaces |
| **LocalStorage** | Favorites, preferences & search history |

---

## ⚠️ Limitations

- Powered by Open-Meteo Weather, Geocoding, and Air Quality APIs — completely keyless with no API key required for non-commercial use.
- Real-time radar tile overlays are not included; the interactive map uses OpenStreetMap tiles with live city pins.
- The floating Weather Assistant is rule-based rather than an external LLM — every answer uses live fetched weather & AQI data.
- Dynamic alerts on Maps & Alerts are evaluated from live UV Index (`≥ 7`), rain probability (`≥ 60%`), and wind speed (`≥ 30 km/h`) thresholds.

---

## 🙏 Data Attribution

- **Data Engine:** Open-Meteo Weather & AQI APIs ([open-meteo.com](https://open-meteo.com)) — Forecast, Geocoding & Air Quality
- **Map Tiles:** OpenStreetMap contributors ([openstreetmap.org](https://www.openstreetmap.org/copyright))

---

## 👩‍💻 Developer

- **Vaishali N Prajapati (CSE)** — Developer · Frontend & Open-Meteo Weather / AQI Integration
- **Open-Meteo Weather & AQI APIs** — Keyless Live Data Engine
