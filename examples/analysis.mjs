// Run locally with node examples/analysis.mjs. No web server, network or file
// writes are needed. In your own script, loadScenario('my-study.json') reads
// a scenario exported from the app with its targets and definitions included.
import {
  createScenario, createVehicle, coverageDefinition, runStudy, runSweep,
  stateAt, sampleScalar, conditionIntervals, intersect, minDuration,
  exportReport, importReport, figureCsv,
} from '../analysis.mjs';

// Use UTC milliseconds, km, km/s and degrees. All intervals are [start, end).
const start = Date.parse('2026-03-20T12:00:00Z');
const end = start + 24 * 3600000;
const target = { id:'coast', label:'Coastal station', latitude:38, longitude:-77, heightKm:.1 };
const record = createVehicle('ideal', {
  id:'3000000001', name:'Demo 1', epoch:start,
  perigeeKm:420, inclination:51.6, raan:50, anomaly:70,
});
const definition = coverageDefinition({
  id:'contact', name:'Elevation trade',
  assetIds:[record[0]], targetIds:[target.id], settings:{ mask:10 },
  figures:[
    { metric:'contactS' },
    { metric:'longestGapS', statistic:'max' },
    { metric:'custom', name:'Data at 2 MB/s', expression:'contactS * 2', unit:'MB' },
  ],
  sweep:{ parameter:'mask', values:[0, 10, 20, 30] },
});
const project = createScenario({
  name:'One day over the coast', start, end, records:[record], targets:[target],
  coverageDefinitions:[definition],
});
const study = runStudy(project, 'contact');
console.log(figureCsv(study.result, study.definition.figures).trim());

// Callbacks run only in this local script. Keep them pure since the event
// finder evaluates intermediate times out of order. Nonnegative margins
// indicate a match. Use continuous margins to catch short grazing events.
const query = { record, target, start, end, stepSeconds:10 };
const high = conditionIntervals(query, s => s.look.elevation - 10);
const dark = conditionIntervals(query, s => -6 - s.look.sunElevation);
const sunlit = conditionIntervals(query, s => s.solarClearanceDeg - s.solarRadiusDeg);
const windows = minDuration(intersect(high, dark, sunlit), 60000);
console.log('At least one minute above 10°, fully sunlit, with local Sun below −6°');
console.table(windows.map(({start,end}) => ({
  startUTC:new Date(start).toISOString(), endUTC:new Date(end).toISOString(), seconds:(end - start) / 1000,
})));

const first = study.result.targets[0].intervals[0];
if (first) {
  const midway = stateAt(record, Math.floor((first.start + first.end) / 2), target);
  console.log('Midpass elevation (deg)', midway.look.elevation.toFixed(2), 'lighting', midway.light);
  const trace = sampleScalar({ ...query, ...first, stepSeconds:30 }, s => s.look.rangeRateKmS);
  console.table(trace.slice(0, 3).map(({time,value}) => ({ utc:new Date(time).toISOString(), rangeRateKmS:value })));
}

// A sweep yields one case at a time. Only retain the figures you need.
const rows = [];
for (const { value, figures } of runSweep(project)) {
  rows.push({ maskDeg:value, contactS:figures[0].value, longestGapS:figures[1].value, dataMB:figures[2].value });
}
console.table(rows);

// A report includes private coordinates and frozen spacecraft inputs. Write
// the JSON string to a local file only if you intend to include those inputs.
const json = exportReport(study.report, { includePrivate:true });
console.log('Reopened report', importReport(json).name);
