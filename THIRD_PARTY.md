# Third-party files and services

| What | Where | License |
|---|---|---|
| MapLibre GL JS | `public/vendor/maplibre` | BSD-3-Clause, see `LICENSE.txt` there |
| Inter font | `public/vendor/fonts` | SIL OFL 1.1, see `LICENSE` there |
| qrcode-generator (Kazuhiko Arase) | `public/vendor/qrcode.js` | MIT |
| Lucide icons | `public/icons.svg` | ISC |

Loaded at runtime from outside:

| Service | Used for | Terms |
|---|---|---|
| OpenFreeMap (OpenMapTiles, © OpenStreetMap contributors) | map | free, attribution required |
| Esri World Imagery | satellite view | attribution required; **check Esri's terms before running a large public service** |
| Open-Meteo | weather; receives a location rounded to about 10 km | free for non-commercial use |
