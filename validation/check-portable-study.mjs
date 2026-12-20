// Compare a fresh execution of examples/replay-study.mjs on another runtime
// with the checked-in cold-launch report. No open browser session required.
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {compareStudy} from '../public/analysis-api.mjs';

const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const {recipe,scenario}=read(new URL('../examples/tidewatch-study.json',import.meta.url));
const windows=read(new URL('../output/Tidewatch-replay.json',import.meta.url));
const guest=read(process.argv[2]??new URL('../.orbital-cache/linux-replay.json',import.meta.url));
const reference={...windows,start:scenario.start,end:scenario.end,recipe};
assert.equal(guest.matches,true,'The second replay disagrees with the archived numbers.');
assert.equal(guest.inputSha256,windows.inputSha256,'Scenario inputs changed');
assert.deepEqual(guest.intervals,windows.intervals,'Interval edges differ');
assert.equal(guest.start,scenario.start);
assert.equal(guest.end,scenario.end);
const delta=compareStudy(reference,guest);
assert.equal(delta.matches,true,JSON.stringify(delta.differences));
const result={inputSha256:guest.inputSha256,intervalEdges:Object.values(guest.intervals).reduce((n,list)=>n+2*list.length,0),
  maxIntervalErrorMs:0,checks:delta.comparisons,peakError:delta.peakError,guestVsGui:guest.peakError};
if(process.argv.includes('--save'))writeFileSync(new URL('portable-study.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
console.log(result);
