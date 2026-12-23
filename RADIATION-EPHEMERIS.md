# Run a Studio trajectory through AE9 and AP9

Use this workflow to evaluate the same trajectory in the [AFRL Windows release](https://www.vdl.afrl.af.mil/programs/ae9ap9/downloads.php) and Studio. Studio prepares the trajectory locally, the separate AFRL program calculates the mean environment, and Studio imports those results for shielding and device studies. No trajectory upload or server computation is involved.

## What a browser build still needs

AFRL supplies the public Windows executable separately from the source needed for a WebAssembly port. Its [distribution page](https://www.vdl.afrl.af.mil/programs/ae9ap9/downloads.php) directs source requests to **AFRL.RVBXR.AE9.AP9.Org.Mbx@us.af.mil** and prohibits redistribution of the source. This project has no copy of the official source or model databases. The following is a draft for the project owner. It has not been sent.

> Subject — Request for IRENE source and model data for a local WebAssembly evaluation
>
> I’m developing Nebula Space Systems, a browser-based spacecraft engineering and mission analysis application. I would like to evaluate a client-side WebAssembly build of the AE9 and AP9 models, initially using serial mean differential flux along a supplied trajectory. Could you provide the current authorized source distribution, matching runtime databases, build instructions, reference runs and license terms? Please clarify any conditions on compiling for WebAssembly, serving the compiled module and data on a private network, and distributing a compiled web application in the future. The project would keep your source private.

Before bundling any build, verify the applicable binary, model-data and naming terms with AFRL. The [official build instructions](https://www.vdl.afrl.af.mil/programs/ae9ap9/files/package/IRENE_Build_Instructions.pdf) and [C API](https://www.vdl.afrl.af.mil/programs/ae9ap9/files/package/IRENE_C_API.pdf) are the starting points. A first release would need matched native and browser comparisons of time histories, energy channels, integrated fluences and dose for each species. The current ZIP workflow tests do not cover such a port.

## Prepare the mission

1. In **Analysis → Radiation environment → Mission**, select the primary spacecraft and set the exposure start, span and sample interval. Choose **Prepare IRENE files** and extract the ZIP into a fresh working directory. Keep the orbit file, both input files and instructions together, with the original filenames. CmdLineIrene overwrites results sharing an output prefix.
2. Verify the UTC dates and sample count. The export spans the actual sampled arc. A three-year lifetime applied to a one-day arc exports **one day**. The external spectra are never scaled on import. To analyze three years directly, supply three years of valid trajectory and export that span.
3. Choose enough samples for belt crossings. The [v1.58.001 User’s Guide, p. 40](https://www.vdl.afrl.af.mil/programs/ae9ap9/files/package/IRENE_Users_Guide.pdf#page=40) recommends 10 s for high-inclination LEO and typically 60 s for other LEO. The guide advises against a cadence below 10 s. Check convergence for your orbit. Studio preserves the chosen cadence, with a shorter final interval if necessary.

## Keep the trajectory attached

The export name includes an 80-bit prefix of the SHA-256 trajectory fingerprint. When loading both products together Studio checks the spacecraft ID, that prefix and each available time-tagged GEO position against the selected trajectory. The Earth-fixed position tolerance defaults to 0.1 km in **Particle sources**. A matched pair records the full trajectory and source fingerprints, sample count, maximum residual, interval and product metadata. A subsequent trajectory, exposure length or spectrum change blocks calculation. Keep the supplied file names and review the recorded dates. For a deliberate, unverified spectrum-only trade use **Detach pair**.

Previous Studio filenames have no digest. The available coordinates still undergo the position check. A Full product with only a terminal position cannot verify the intermediate path, and the result flags that limitation. Non-Studio files have no automatic association with an exported trajectory. Fingerprints detect inadvertent changes and do not authenticate a data source.

## Run the two external cases

Install the [AFRL distribution](https://www.vdl.afrl.af.mil/programs/ae9ap9/downloads.php) and keep its directory structure. Verify the installation first with the AP9 short example on [page 9](https://www.vdl.afrl.af.mil/programs/ae9ap9/files/package/IRENE_Users_Guide.pdf#page=9). In the working directory containing the three Studio files, adjust the first line below to the actual installation folder. These PowerShell settings last for the current session.

```powershell
$ireneHome = 'C:\Irene'
$env:IRENE_DB = (Resolve-Path -LiteralPath (Join-Path $ireneHome 'modelData')).Path
$program = (Resolve-Path -LiteralPath (Join-Path $ireneHome 'win64\bin\CmdLineIrene.exe')).Path
foreach ($model in 'AE9','AP9') {
    $files = @(Get-ChildItem -File -Filter "OF_*.$model.input.txt")
    if ($files.Count -ne 1) { throw "Expected one $model input file in this folder." }
    & $program -i $files[0].Name
    if ($LASTEXITCODE -ne 0) { throw "$model returned exit code $LASTEXITCODE." }
}
```

After the run, check both logs for warnings or coverage issues. Keep the orbit, inputs, output and installed model version together. In Studio choose **External mission fluence**, then **Particle sources → Load AE9 + AP9 pair…**. Select the files ending in `.AE9.output_mean_fluenceFull.txt` and `.AP9.output_mean_fluenceFull.txt` together for a consistency check. Record the modeled interval and model version. Each file should contain a single terminal spectrum. Individual electron and proton file inputs remain available for separate imports. See the [import guide](RADIATION-IRENE.md) for other supported products.

## What is in the files

- The trajectory is a comma-delimited ASCII `OrbitFile` with one comment line. Each numeric row gives standard UTC Modified Julian Date followed by geocentric Earth-fixed Cartesian X, Y, Z in km (`GEO`). The numeric epoch is 40587 at 1970-01-01 00:00 UTC. The guide limits the model to 1950–2049. Both endpoints are present. The one-day example with 60 s spacing has 1,441 rows.
- The exporter uses the same propagator, validity bounds and Earth orientation as Studio. Catalog propagation can use WebAssembly SGP4. A custom trajectory or sampled ephemeris retains its own orbit solution. The built-in trapped-belt integration samples midpoints, while the external file supplies vertices for CmdLineIrene’s own integration.
- The two parameter files request omnidirectional, differential, mean flux and full-period fluence. The resulting spectra are means without statistical confidence bounds. Only fluence is requested as ASCII output. No solar proton component is included.
- AE9 uses the 21 native energy nodes from 0.04 to 10 MeV. AP9 uses the 23 native nodes through 700 MeV plus a 1,000 MeV endpoint interpolated by the model. Studio transport ends at 1,000 MeV. Protons above that energy, up to the AP9 ceiling of 2,000 MeV, are excluded.

The file conventions follow the [AFRL guide](https://www.vdl.afrl.af.mil/programs/ae9ap9/files/package/IRENE_Users_Guide.pdf), pp. 12–26, 39, 44, 77, 81 and 87. [Automated checks](tests/radiation-ephemeris.test.mjs) cover timestamps, Earth-fixed positions, WebAssembly and JavaScript agreement, both input files and import of **synthetic** single-row output in the specified format. The AFRL executable was unavailable for a live round trip. Run the checks with `node --test tests/radiation-ephemeris.test.mjs`.
