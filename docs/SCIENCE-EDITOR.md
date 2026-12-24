# Editing and tracing a calculation

Open **Custom Analysis → Definition**. Use the window's Position control to dock the editor, float it or give it the full workspace. Focus code enlarges the editor. Use the line gutter for breakpoints, **Suggest** or Ctrl+Space for completions, and Tab to accept. The completion engine recognizes declared quantities and parameters as well as common Python names. Highlighting and bracket checks are lexical. The Python runtime checks grammar when the human approves execution.

Separate a program into cells with lines starting with `# %%`. The prefix operation starts a fresh interpreter with the approved inputs and parameters. It executes the source from the first line through the selected cell. It skips the automatic call to `analyze`. It never relies on the state of an earlier debugging session. Keep cell boundaries between complete statements.

For an ordinary batch Python definition, choose **Debug** and review the complete program and selected data. Debugging passes the requested variables and array slices to the trace, visible to a requesting agent. Treat them as output when deciding whether to allow a request. Each run is local and temporary. Step forward or backward through recorded events, skip to the next breakpoint, or jump to the indicated source line on an error. Line events show state before executing a statement. A final return or error event carries the final available values. A breakpoint marks a recorded snapshot. It does not suspend a live interpreter. Clear trace to forget it in Studio.

Streaming jobs and vector batches have different calling conventions. Make a separate single-case batch definition for inspection. Set the event count, variable names and slice bounds to keep a trace manageable. When a preview reaches its budget it reports truncation. Change code or parameters and rerun with new approval to inspect a different path. Use Compare source against a retained version, Dependencies for the linked calculations and Results for numerical comparisons.

## Through MCP

With a live connection, write permission and Follow enabled, call `of_custom` mode `show` with the saved analysis id, optional tab and a one-based line for Definition. Use `of_windows` with id `tool:science` to position the editor. Follow can be revoked at any time. Showing a saved calculation neither shares nor saves an operator's draft.

* Inspect code without executing it using `of_custom` mode `code` with id, definition, historical runId or source. Supply an optional UTF-16 cursor, highlight flag, or against text, otherId or otherRunId. The reply includes cells, diagnostics, completions and any requested highlighted spans or differences. Watch for diagnostics on large previews.
* Define or patch the `editor` settings to persist the layout, highlighting, font size, line numbers, completion preference, watches, breakpoints and trace bounds in the project. These are excluded from the calculation key.
* Call `of_custom` mode `debug` with id or a complete definition. Use `of_wait` then `of_results` and follow next until null. Trace columns are line, event, name, variables (JSON), message and file. Inspect the final event for a program error even if the trace job completed. Call `of_job` with action `forget` to release the job. Debugging creates no retained analysis, test outcome or project revision.

```json
{"mode":"debug","id":"calibration","debug":{"breakpoints":[6],"watches":["x","loss"],"offset":0,"count":12,"maxEvents":80}}
```

For a prefix ending at line 8 add `"through":8` to the debug options. A request cannot grant its own approval.
