# Reusable report transforms

The designer and agents use the same JSON definition. Retrieve the schema with `of_catalog` using `{"section":"transform"}` or import [transformSchema](public/report-transform-schema.mjs). Resolve channel IDs from the input table metadata before defining calculations. A visible title can change without changing a field ID.

## Run a comparison in a browser worker

```js
import {describeTransform, transformReport} from '/report-transform.mjs';

const trajectory = (id, unit, rows) => ({
  id, revision: id + '-run-1', time: 'time', epoch: 0,
  columns: [{id:'time',type:'time'}, {id:'range',unit}], rows
});
const sources = [
  trajectory('candidate','m', [[500,1800],[1500,2300]]),
  trajectory('baseline','km', [[0,1],[1000,2],[2000,3]])
];
const spec = {
  version:1, align:{mode:'linear',maxGapMs:1000,join:'left'},
  derive:[{id:'delta',formula:'a-b',refs:{a:'range',b:'baseline.range'},unit:'m'}],
  select:[{column:'time'},{column:'delta',name:'Range residual',unit:'km'}]
};
const preview = describeTransform(sources,spec);
const controller = new AbortController();
for await (const page of transformReport(sources,spec,{pageSize:1,signal:controller.signal})) {
  console.log(page.offset,page.rows,page.quality);
}
```

The two residuals are 0.3 km and −0.2 km. `describeTransform` checks the definition, compatible units, frames and field references without opening the row iterators. The transform computes in the caller's browser context. Use a worker for large inputs.

## Inputs, quality and timing

- A source declares a unique `id`, stable `revision`, ordered `columns` and exactly one of `rows` or `pages`. A page contains `rows` and optionally `quality`. Rows can be arrays in column order or objects by ID. Both collections accept synchronous iterables, asynchronous iterables or factories returning them. Plain never-replayed generators must be reopened to rerun a report.
- Columns use `{id,name?,type?,unit?,frame?}`. Types are `number` (default), `scalar` (numeric alias), `text`, `boolean` and `time`. Numeric columns default to dimensionless `1` when no unit is supplied. Unknown unit strings can be retained verbatim. Unit conversion and formulas require recognized Studio units. No coordinate transforms are inferred.
- Supply a parallel `quality` array of objects or arrays with `valid`, `missing` or `excluded` for each flagged cell. A numeric column may instead specify `qualityColumn:'state'` referencing a declared text column. Flags override stored values, including sentinel numbers. Conflicting flags fail validation. An unmarked null is missing. Nonfinite numbers and implicit type coercions are rejected. The output has nulls and parallel sparse flags. An excluded input takes precedence when an expression or aggregate has no value and both kinds of unavailability are present.
- The primary source uses unqualified IDs. All additional sources use `sourceId.columnId`. For multiple sources declare `time` on every source and an explicit `align.mode`. Times must be unique and increasing in each consumed stream. Provide UTC Unix milliseconds or UTC ISO strings with seconds and a trailing Z. Output timestamps are Unix milliseconds.
- `exact` matches only coincident samples. `previous` and `nearest` need `maxGapMs` and bound the selected sample's distance. Ties choose the earlier sample. `linear` bounds the **entire bracket** with `maxGapMs`. It interpolates numeric fields between valid endpoints and retains identical categorical values. A field's `interpolation` can instead specify `hold`, `previous`, `nearest` or `exact` within that bracket. Matched sample times are retained for previous and nearest, while linear uses the target time.
- No mode extrapolates beyond the source range. The default `left` join emits unmatched primary rows with missing secondary values. `inner` requires every source to match in time. Cell quality remains separate from time matching.
- `reportSource(result,{id,run})` adapts a Workbench report or spatial grid without CSV. Its `pages` iterable emits up to 512 rows at a time. It unpacks vectors as `.x`, `.y` and `.z`, retains event samples as zero or one and preserves gated exclusions. Supply the captured run and its revision to avoid a fingerprint pass over standalone data.

## Processing order

1. Align times, then compute `derive` entries in order. Formulas use the checked Studio grammar, with SI scaling and angles in degrees. An earlier derived field may be referenced by a later expression. `t` is elapsed seconds from the primary source's `epoch`. Explicit time expressions require that epoch and a time field.
2. Require every filter. Comparisons accept `gt`, `ge`, `lt`, `le`, `eq` and `ne`, with a typed value and optional numeric threshold unit. Nulls satisfy none of them. Use `missing`, `excluded` or `present` for quality tests.
3. Optionally group by one or more keys. Grouped rows are in ascending key order. Distinct missing and excluded keys stay separate. Within a group first and last follow source order. `count` has no column and counts all retained rows. `valid`, `missing` and `excluded` count the indicated column statuses. Other operations are `first`, `last`, `min`, `max`, compensated `sum` and `mean`, population `stddev` and scaled `rms`. The default missing policy is `skip`. Use `propagate` to make any unavailable sample invalidate the aggregate. No valid samples produce null, including an empty sum. A global aggregate over no rows still emits a zero count. Grouped empty data produces no groups.
4. Apply ordered stable sort keys before projection. Nulls are last in either direction. `select` changes names and units and can project a field more than once with distinct `as` IDs. Selectable columns after grouping are group keys and aggregate outputs only.

## Resources, provenance and limitations

Each page contains `columns,rows,quality,offset,next,total,revision,provenance`. A nonfinal page has a numeric next offset and unknown total. A final page has `next:null` and total row count, including zero. The accepted run inputs, source revisions, settings and spec travel with the result. The UI fingerprint omits a run's capture timestamp. Its correctness depends on each source changing its own revision when data changes. Keep snapshots immutable while evaluating.

The evaluator pulls one row ahead. Default `pageSize` is 512. Unsorted, ungrouped reports need only the output page, source pages, metadata and adjacent samples. Global reductions hold one accumulator per output. Grouping and global sort buffer up to `runRows` rows each (default 4,096), then spill to local IndexedDB. Stable merges hold at most three temporary pages of up to 512 rows per active sort and logarithmic run metadata. Actual memory depends on row width, source buffering and whether the consumer retains emitted pages. Disk use grows with the data and intermediate merges. Browser storage quotas apply. If IndexedDB is inaccessible, larger sorts fail explicitly. Increasing `runRows` is an option when RAM permits.

Pass `onProgress` for read, group, sort, emit and complete events. Pass an AbortSignal or close the iterator to cancel. Normal completion, errors, cancellation and iterator closure remove temporary storage. With Web Locks and database enumeration, a later spill reclaims abandoned storage after forced worker termination. An insecure LAN browser without those capabilities can retain abandoned data until site storage is cleared. Raw page offsets address **saved output**, not a checkpoint into an intermediate sort. Restarting an unpersisted transform requires replaying its original source snapshots.

Run `node --test tests/report-transform.test.mjs` and `node tests/report-transform.browser.mjs`. The [browser evidence](output/Report-transforms/worker.json) records independent checks over a streamed 100,003-row dataset, stable sorting, cancellation, forced termination and cleanup. Timings describe that browser run only.

## From a table to a figure

See [Report outputs](REPORT-OUTPUTS.md) for live requests, frozen results, saved designs, full-resolution SVG plots and resumable file transfers. The [Kite analysis](output/Automation/graph-acceptance/README.md) joins sampled results from three spacecraft, checks the range difference and compares every plot vertex to the source data.
