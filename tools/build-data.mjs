// Erzeugt die statischen Datendateien und kopiert Vendor-Bibliotheken.
// - data/stations.json: Bahnhöfe mit Koordinaten aus den DB-Stationsdaten (npm: db-stations)
// - data/germany.json: Umriss Deutschlands (Natural Earth 1:50m via npm: world-atlas)
// - assets/vendor/leaflet/: Leaflet-Distribution
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import { feature } from 'topojson-client';

const require = createRequire(import.meta.url);
const root = new URL('..', import.meta.url).pathname;

// Auswahl über RIL100-Kürzel (Betriebsstellen-Code der DB).
const RIL100 = [
  'AK', 'AN', 'AL', 'AH', 'AHAR', 'ALBG', 'HU', 'HB', 'HOLD', 'WS', 'WR', 'WW', 'WNT',
  'HH', 'HHI', 'HBS', 'HWOB', 'HM', 'HO', 'HG', 'LS',
  'BSPA', 'BHBF', 'BPAF', 'BFP', 'BCS',
  'LW', 'LBT', 'LL', 'LH', 'LM', 'DR', 'DH', 'DC',
  'UE', 'UEI', 'FFU', 'FKW', 'EPD', 'EHM', 'EBIL', 'EMST',
  'EDO', 'EBO', 'EE', 'EDG', 'KD', 'KW', 'EHG', 'KK', 'KA', 'KB', 'KSIB', 'FMT', 'KKO',
  'STR', 'SSH', 'SKL', 'FMZ', 'FFLF', 'FF', 'FH', 'FG', 'NAH', 'NWH', 'FD',
  'RM', 'RH', 'RK', 'RBR', 'TV', 'TS', 'TU', 'MA', 'MH', 'MIH', 'NN', 'NBA',
  'NRH', 'NPA', 'MLA', 'MRO', 'RO', 'RF'
];

const all = require('db-stations/full.json');
const byRil = new Map(all.map((s) => [s.ril100, s]));
const stations = RIL100.map((code) => {
  const s = byRil.get(code);
  if (!s) throw new Error(`RIL100 ${code} nicht in db-stations gefunden`);
  return {
    id: code,
    name: s.name,
    lat: s.location.latitude,
    lon: s.location.longitude,
    category: s.category
  };
});
mkdirSync(`${root}data`, { recursive: true });
writeFileSync(`${root}data/stations.json`, JSON.stringify(stations, null, 2) + '\n');

// ISO 3166-1 numerisch: Deutschland = 276
const topo = JSON.parse(readFileSync(require.resolve('world-atlas/countries-50m.json'), 'utf8'));
const germany = feature(topo, topo.objects.countries).features.find((f) => f.id === '276');
if (!germany) throw new Error('Deutschland nicht in world-atlas gefunden');
writeFileSync(`${root}data/germany.json`, JSON.stringify(germany) + '\n');

mkdirSync(`${root}assets/vendor/leaflet`, { recursive: true });
cpSync(require.resolve('leaflet/dist/leaflet.js'), `${root}assets/vendor/leaflet/leaflet.js`);
cpSync(require.resolve('leaflet/dist/leaflet.css'), `${root}assets/vendor/leaflet/leaflet.css`);
cpSync(require.resolve('leaflet/LICENSE'), `${root}assets/vendor/leaflet/LICENSE`);

console.log(`${stations.length} Bahnhöfe, Deutschland-Umriss und Leaflet geschrieben.`);
