import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'csv-parse/sync';
import * as lib from 'satellite.js';
import { analysisCsv, analysisSource } from '../public/analysis-panel.mjs';
import { computeOrbitAnalysis } from '../public/orbit-analysis.mjs';

const epoch = Date.UTC(2026, 2, 20, 12);
const day = 86400000;
const observer = { latitude:38, longitude:-77, heightKm:.2 };
const catalog = ['1','Demo',epoch,15.5,.0001,51.6,50,0,70,0,0,0];
const custom = spec => ['3000000001', '=Demo, "Vehicle"', ...catalog.slice(2), 'payload', '', 'unknown', [], spec];
const rows = (report, record, lighting) => parse(analysisCsv(report, record, observer, lighting), { columns:true });

test('analysis CSV identifies the advanced terrestrial rotation for access and lighting',()=>{
  const record=custom({kind:'ideal',start:epoch,propagator:'advanced',forces:{iau:true}});
  const result=computeOrbitAnalysis(record,observer,epoch,0,lib,epoch+60000);
  for(const lighting of [false,true]){
    assert.match(rows(result,record,lighting)[0].earth_fixed,/IAU 2006\/2000A · assumed UT1 and pole constants/);
  }
});

test('catalog exports retain the NORAD and peak columns and include frame and source details', () => {
  const result = computeOrbitAnalysis(catalog, observer, epoch, 0, lib);
  const csv = analysisCsv(result, catalog, observer);
  assert.equal(csv.split('\r\n')[0].split(',')[11], 'peak_utc');
  assert.equal(csv.split('\r\n')[1].split(',')[11], new Date(result.access[0].peakTime).toISOString());
  const [row] = rows(result, catalog);
  assert.equal(row.norad_id,'1');
  assert.equal(row.reference_frame,'TEME');
  assert.equal(row.time_scale,'UTC');
  assert.equal(row.orbit_source,'omm');
  assert.match(row.propagator,/SGP4/);
  assert.equal(row.minimum_elevation_deg,'0');
  assert.equal(row.height_km,'0.2');
  assert.match(analysisSource(custom({ kind:'tle' }),epoch,epoch+day).title,/Project TLE/);
  assert.match(analysisSource(custom({ kind:'omm' }),epoch,epoch+day).title,/Project OMM/);
});

test('synthetic IDs remain distinct, formula-like names stay inert and an empty report retains its inputs', () => {
  const vehicle = custom({ kind:'ideal', start:epoch });
  const result = computeOrbitAnalysis(vehicle, observer, epoch, 89.99, lib, epoch + 60000);
  assert.equal(result.access.length, 0);
  const [row] = rows(result, vehicle);
  assert.equal(row.norad_id,undefined);
  assert.equal(row.project_satellite_id, vehicle[0]);
  assert.equal(row.satellite_name, "'" + vehicle[1]);
  assert.equal(row.event_type,'no_access');
  assert.equal(row.duration_s,'0');
  assert.equal(row.peak_utc,'');
  assert.equal(row.minimum_elevation_deg,'89.99');
  assert.match(row.propagator,/Kepler/);
  assert.match(analysisSource(vehicle,epoch,epoch+day).title,/elliptical/);
  vehicle[4] = 0;
  assert.match(analysisSource(vehicle,epoch,epoch+day).title,/circular/);
});

test('trajectory limits and insertion are explicit in labels and light exports without exporting target coordinates', () => {
  const start = epoch - 30000, end = epoch + 90000;
  const vehicle = custom({ kind:'ephemeris', insertion:epoch + 10000, samples:[
    [epoch,7000,0,0,0,7,0], [epoch + 30000,6996,210,0,-.2,7,0],
  ] });
  const source = analysisSource(vehicle, start, end);
  assert.match(source.title,/Sampled ephemeris/);
  assert.match(source.note,/Pre-insertion samples excluded/);
  assert.equal(source.available, true);
  assert.equal(source.clipped, true);
  assert.equal(analysisSource(vehicle, epoch + 30000, end).available, false);
  const result = computeOrbitAnalysis(vehicle, observer, start, 10, lib, end);
  const [row] = rows(result, vehicle, true);
  assert.equal(row.latitude_deg, undefined);
  assert.equal(row.longitude_deg, undefined);
  assert.equal(row.event_type, 'lighting');
  assert.equal(row.available_orbit_start_utc, row.insertion_utc);
  assert.equal(row.window_start_utc, row.insertion_utc);
  assert.equal(row.window_end_utc, row.available_orbit_end_utc);
  assert.equal(row.requested_start_utc, new Date(start).toISOString());
  assert.equal(row.requested_end_utc, new Date(end).toISOString());
  assert.match(row.propagator, /Hermite/);
  assert.doesNotMatch(row.propagator,/SGP4/);
  const departure = custom({ kind:'ideal', insertion:epoch + 1000, illustrative:true });
  assert.match(analysisSource(departure, epoch, end).note, /Illustrative departure excluded/);
});
