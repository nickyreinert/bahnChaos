// Führt den Szenarienvergleich außerhalb des UI-Threads aus.
import { runScenario } from './compare.js';

self.onmessage = ({ data }) => {
  const { base, configs, seeds, rate, manual } = data;
  const total = configs.length * seeds;
  const results = configs.map((config, i) =>
    runScenario(base, config, { seeds, rate, manual, onRun: (k) => self.postMessage({ progress: (i * seeds + k) / total }) })
  );
  self.postMessage({ results });
};
