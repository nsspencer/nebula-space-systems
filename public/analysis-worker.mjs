import * as satellite from '/assets/satellite.mjs';
import { computeOrbitAnalysis, sampleDraftOrbit } from './orbit-analysis.mjs';

self.onmessage = ({ data: { record, observer, time, minElevation, end, preview } }) => {
  try {
    if (preview) return self.postMessage({ result:sampleDraftOrbit(record,satellite) });
    self.postMessage({ result: computeOrbitAnalysis(record, observer, time, minElevation, satellite, end) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
