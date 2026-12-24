# Reusable scientific packages

**Custom analysis → Definition → Reusable package** holds a versioned library around a transform or browser Python program. Try **Package example** with sample observations. Review the source, typed input bindings, parameters, reference and checks. Lock the environment, review the generated digest and save.

Use **Library** to select a saved package, inspect tests and retained runs, run an example or test, review a result or apply a visualization template. Editing the data or code of a release calls for a new version. Studio records a digest of the complete normalized definition alongside the author-supplied version so different content using the same version stays distinguishable. The digest checks consistency. It does not authenticate the author.

## Sharing

Export a JSON envelope to share source, typed controls, bindings, tests, examples, references and templates. Review the entire document for private content, including literals and comments in source code. Bindings identify named inputs in the destination. The envelope does not package the actual dataset pages, previous results or execution permission. For a complete history, export the full private project and share only with authorized recipients. Importing a definition or opening a project does not run it.

## Agent procedure

1. Start from a normal version 1 analysis definition. Add a `library` field. For a transform set `modules` to an empty array. All array fields are required and can be empty. Examples and tests use the typed parameters of the host definition.
2. Submit `of_custom` mode `package` with the proposed definition and no lock. Inspect the returned definition, digest, history and compatible flag. This is a read-only proposal. Save the returned locked definition using `define` preview and commit.
3. Use `package` with a saved analysis id or retained runId to read back a revision. To check a received envelope, compare its version and digest with the normalized proposal before saving. A mismatch means stop and review. A runtime mismatch keeps old results readable. Review any proposed lock replacement as a new environment and rerun the controls.
4. Use `plan`, `estimate` or `run` with the saved id and optional `testId` or `exampleId`. These select explicit parameters. `of_wait` and `retain` preserve a result. Matching tests also apply to an ordinary run with the same complete parameter values. Only the corresponding checks apply. Studies use separate summary diagnostics.
5. Preview a `style` change using a template's settings and id `output/ANALYSIS/OUTPUT`. Commit with the current revision. These changes preserve numerical reuse.

Example library for an analysis with parameter gain and output power, column watts. The proposed lock comes from Studio.

```json
{
  "id":"calibration","version":"1.0.0",
  "documentation":"Multiply a 10 W control by the dimensionless gain.",
  "modules":[{"id":"scale","source":"def watts(gain):\n    return 10.0 * gain"}],
  "examples":[{"id":"half","name":"Half load","parameters":{"gain":0.5}}],
  "tests":[{"id":"nominal","name":"Double load","parameters":{"gain":2},
            "checks":[{"output":"power","column":"watts","expected":20,"atol":1e-10}]}],
  "references":[{"title":"Hand calculation","citation":"10 W multiplied by 2 equals 20 W"}],
  "templates":[{"id":"amber","name":"Amber power","output":"power","settings":{"color":"#ffaa33"}}]
}
```

```python
from nebula_package.scale import watts

def analyze(inputs, parameters):
    return {"power": watts(parameters["gain"])}
```

The program and its modules are supplied to the isolated browser interpreter only after local approval. Relative imports resolve within the package. A module's top-level statements run on import. Streams share one interpreter across pages. Separate cases or vector groups start fresh. Use the packaged Python dependencies supplied by Studio. A lock records interpreter and runtime identity plus resolved dependency versions. It cannot install extra packages.

Named control results are authored checks. Review them against independent evidence before making an engineering decision. History reports the original checks and whether the exact definition matches. Inspect a retained run for current numerical freshness and the assessment against edited checks.
