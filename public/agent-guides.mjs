// Executable examples available to every caller, including WebMCP clients
// that cannot read external MCP resources or documentation files.
const calibration={
  "version": 2,
  "name": "Calibrate telemetry",
  "parameters": {"gain": 0.5},
  "functions": {
    "calibrate": {"params": ["raw", "gain"], "formula": "max(0, raw * gain)"},
    "powerRow": {"params": ["row", "factor"], "value": {
      "seconds": {"$ref": "row.seconds"},
      "watts": {"$call": "calibrate", "args": [{"$ref": "row.raw"}, {"$ref": "factor"}]}
    }}
  },
  "steps": [
    {"id": "source", "tool": "of_design", "wait": true, "args": {
      "sources": [{"id": "telemetry", "dataset": {
        "version": 1,
        "columns": [{"id": "seconds", "unit": "s"}, {"id": "raw", "unit": "1"}],
        "rows": [[0, 8], [1, null], [2, 12], [3, 14]]
      }}],
      "spec": {"version": 1}
    }},
    {"id": "page", "tool": "of_results", "args": {"job": {"$ref": "source.data.id"}, "count": 100},
      "assert": {"$op": "eq", "args": [{"$ref": "response.data.next"}, null]},
      "message": "The table has more pages. Increase count or process it with of_transform."},
    {"id": "valid", "value": {"$op": "filter", "args": [
      {"$ref": "page.data.rows"}, {"$op": "isFinite", "args": [{"$ref": "item.raw"}]}
    ]}},
    {"id": "series", "value": {"$op": "map", "args": [
      {"$ref": "valid.data"}, {"$call": "powerRow", "args": [{"$ref": "item"}, {"$ref": "parameters.gain"}]}
    ]}},
    {"id": "check", "value": {"$op": "reduce", "args": [
      {"$ref": "series.data"}, 0, {"$op": "add", "args": [{"$ref": "acc"}, {"$ref": "item.watts"}]}
    ]}},
    {"id": "plot", "tool": "of_design", "wait": true, "args": {
      "sources": [{"id": "calibrated", "dataset": {
        "version": 1,
        "columns": [{"id": "seconds", "unit": "s"}, {"id": "watts", "unit": "W"}],
        "rows": {"$ref": "series.data"}
      }}],
      "spec": {"version": 1},
      "view": {"name": "Calibrated power", "x": "seconds", "series": ["watts"], "columns": {"watts": {"stroke": "points"}}}
    }}
  ]
};
import {behaviorGuide,pythonGuide} from './behavior-library.mjs';
export function guides(){
  return [
    behaviorGuide(),
    pythonGuide(),
    {id:'science',title:'Create a reusable custom analysis',
      steps:['Call of_catalog section science for typed bindings, a NumPy fit and a workflow v2 example. Prefer a native solver, then a declarative transform.',
        'Use of_custom capture for datasets and define for reusable analyses. Preview then commit at the same revision. Verify IDs before running the example in an empty project.',
        'Run by ID with wait:true in workflows. Inspect checks, retain the completed job and open named outputs using a saved runId. Save the private project for replay.',
        'Do not send approval arguments. Python requires fresh operator review. External Python is available only through the local SDK.']},
    {id:'mission',title:'Build, change and analyze a live mission',
      steps:['Start with of_status compact:true for grants, revision, clock, selection and visible windows. Request of_live only for additional view details or changes since sequence. Inspect the project with of_catalog section objects.',
        'Find an executable document in section examples. For a new mission use of_new with its scenario and a current revision only when requested.',
        'For new calculations inspect operations, kinds, commands, units and extension with of_catalog. Use of_commands mode preview, then commit at the same revision. Re-read if stale.',
        'Use of_run previewRows:5 for one-call results. For running jobs use of_wait with previewRows. Read more with of_results at preview.next. Explain units and assumptions. Verify with of_validate and of_precision.']},
    {id:'pointing',title:'Sensor behavior, conditional target tracking, nadir fallback and slew limits',
      steps:['Search of_catalog section examples for sensor pointing. To attach to an existing satellite, use insert kind device with parent and target IDs. Inspect kind device for units.',
        'Use law for the fallback and pointingRules for first-match behavior. Use @visible for geometric visibility or supply an independent condition or interval ID. Each rule selects a law or an independent command vector. Availability only gates service.',
        'Choose rateDegS, acceleration, limitFrame and stepSeconds explicitly. Preview with of_commands. For an existing sensor inspect it, then editProperties with patch.settings. Supply the complete rule list.',
        'Compare <id>-rule (0 fallback), <id>-command-error, <id>-mount-rate and <id>-mount-acceleration with actual access <id> in a report. Use of_view with objectId and timeSec to show the realized beam.']},
    {id:'formulas',title:'Custom functions, conditional filtering, row mapping, reduction and a plottable output',
      steps:['Validate then start this synthetic example with of_workflow. Use mode status until complete. Mode result with step check returns 17. Step plot returns a job ID.',
        'For calibrated data, use of_view window plot with the final jobId, x seconds and series [watts]. For persistent quantities use of_publish with a UTC series or a single constant.',
        'For large data prefer of_transform to moving all rows through workflow values. Check data quality and page boundaries.'],
      example:{mode:'validate',document:structuredClone(calibration)}},
    {id:'figures',title:'Show results and customize 2D, 3D, graphs, tables and dashboards',
      steps:['Inspect of_results summary.table.columns on a completed job. Choose compatible units for multi-series plots.',
        'For full-data charts, request of_catalog section charts with an optional id, e.g. boxplot. Run its source via of_design, wait, then use example with the returned jobId. Reuse chart in of_view, of_design.view, of_render plot views and of_stream.figure for SVG.',
        'Use of_view for a live pane with Follow enabled. Choose window 2d or 3d and optionally an objectId and viewId. Use of_catalog section layers and configureWorkspace for persistent layers.',
        'Each result opens in a new tab. Keep its tabId. Use of_live.windows for IDs and of_windows to activate, compare (id and otherId), expand, reorder (move with index), float, dock or close. To add a result beside a previous tab, set placement compare and its tabId in of_view. Export session results before disconnecting.',
        'To arrange the visible workspace, read of_live.windows including hidden panels. Use a supported action from that window’s actions array with its full ID in of_windows. Try minimize, restore or dock with side right. For move or float use rect [x,y,width,height] in viewport fractions. Reset with an ID restores just that target. Omit the ID only when asked to reset all UI panels.',
        'Use of_design with view.map for geolocated data, of_coverage for grids, or of_render for a custom multi-panel layout. See sections figure, map and transform.'],
      example:{window:'dashboard',x:'seconds',series:['watts'],fields:['seconds','watts'],styles:{watts:{color:'#72dce6',stroke:'both'}}}},
    {id:'export',title:'Condition, compare, validate and export',
      steps:['Use of_design with datasets, existing jobs or live requests. Use of_transform for joins, filters, grouping, sorting and conversions. Use of_query for statistics and of_validate for checks.',
        'Use of_export kind table and preset for paged values and styling. For complete files use of_stream mode start (csv, jsonl or svg) or of_render mode start (png, apng or webm).',
        'Wait for completion. of_stream mode file gives a descriptor. The human can save it from Connect AI. If external bytes are requested, read of_transfer in order, verify the SHA-256 and close the transfer. Respect the export permission.']},
  ];
}
