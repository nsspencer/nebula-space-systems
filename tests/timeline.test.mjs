import assert from 'node:assert/strict';
import test from 'node:test';
import { parseJump, timelineTicks, timelineWindow, intervalAt, nextBoundary } from '../public/timeline.mjs';

const start = Date.UTC(2026, 10, 1, 1, 30, 15);
const day = 86400000;

test('UTC jump never applies the device timezone and respects subsecond scenario boundaries', () => {
  const range = { start: start + 250, end: start + 60000 };
  assert.equal(parseJump('2026-11-01T01:30:15'), start);
  assert.equal(parseJump('2026-11-01T01:30:15', range), range.start);
  assert.equal(parseJump('2026-11-01T01:31', range), start + 45000);
  assert.throws(() => parseJump('2026-11-01T01:31:16', range), /inside/);
  assert.throws(() => parseJump('2026-11-01T01:30:14', range), /inside/);
  assert.throws(() => parseJump('', range), /valid/);
});

test('a live axis stays fixed while scrubbing and a scenario always owns the whole axis', () => {
  const live = timelineWindow(null, null, start);
  assert.deepEqual(live, { start, end: start + day });
  assert.equal(timelineWindow(null, live, start + day / 2), live);
  const earlier = timelineWindow(null, live, start - 60000);
  assert.ok(earlier.start < start - 60000 && earlier.end > start - 60000);
  const project = { start: start - day, end: start + 2 * day };
  assert.deepEqual(timelineWindow(project, live, start), project);
});

test('short windows show seconds and long windows show the date on every tick', () => {
  const ticks = timelineTicks({ start, end: start + 60000 });
  assert.deepEqual(ticks.map(t => t.time - start), [0, 15000, 30000, 45000, 60000]);
  assert.equal(ticks[1].label, '01:30:30');
  const week = timelineTicks({ start, end: start + 7 * day });
  assert.equal(week[2].label, '11-04 13:30');
  const year=timelineTicks({start,end:start+365*day});
  assert.equal(year[4].label,'2027-11-01');
});

test('dense event strips preserve exact half-open boundaries and navigation in either direction',()=>{
  const rows=Array.from({length:100000},(_,i)=>({start:start+i*1000,end:start+i*1000+300}));
  for(const index of [0,123,87654,99999]){
    const row=rows[index];
    assert.equal(intervalAt(rows,row.start-1),null);
    assert.equal(intervalAt(rows,row.start),row);
    assert.equal(intervalAt(rows,row.end),null);
    assert.equal(nextBoundary(rows,row.start,1),row.end);
    assert.equal(nextBoundary(rows,row.end,-1),row.start);
    assert.equal(nextBoundary(rows,row.start,-1),rows[index-1]?.end);
    assert.equal(nextBoundary(rows,row.end,1),rows[index+1]?.start);
  }
});
