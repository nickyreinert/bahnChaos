// Erzeugt die statischen Datendateien und kopiert Vendor-Bibliotheken.
// (Bahnhöfe, Abschnitte und Fahrplan: tools/build-network.mjs)
// - data/germany.json: Umriss Deutschlands (Natural Earth 1:50m via npm: world-atlas)
// - assets/vendor/leaflet/: Leaflet-Distribution
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import { feature } from 'topojson-client';

const require = createRequire(import.meta.url);
const root = new URL('..', import.meta.url).pathname;

mkdirSync(`${root}data`, { recursive: true });

// ISO 3166-1 numerisch: Deutschland = 276
const topo = JSON.parse(readFileSync(require.resolve('world-atlas/countries-50m.json'), 'utf8'));
const germany = feature(topo, topo.objects.countries).features.find((f) => f.id === '276');
if (!germany) throw new Error('Deutschland nicht in world-atlas gefunden');
writeFileSync(`${root}data/germany.json`, JSON.stringify(germany) + '\n');

mkdirSync(`${root}assets/vendor/leaflet`, { recursive: true });
cpSync(require.resolve('leaflet/dist/leaflet.js'), `${root}assets/vendor/leaflet/leaflet.js`);
cpSync(require.resolve('leaflet/dist/leaflet.css'), `${root}assets/vendor/leaflet/leaflet.css`);
cpSync(require.resolve('leaflet/LICENSE'), `${root}assets/vendor/leaflet/LICENSE`);

console.log('Deutschland-Umriss und Leaflet geschrieben.');
