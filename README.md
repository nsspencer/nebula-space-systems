# Nebula Space Systems

[Launch the web app](https://www.nebulaspacesystems.com/) · [Apache 2.0](LICENSE) · [Data and asset licenses](#license-and-attribution)

Fly alongside a spacecraft, design a constellation and see how orbit choices affect coverage, radiation dose and power. Analyze missions in your browser with Studio and replay them with scripts.

[Quick start](#quick-start) · [Coverage](#constellation-coverage) · [Spacecraft](#spacecraft-systems) · [Radiation](#radiation-and-shielding) · [Orbit design](#create-a-scenario) · [Custom analysis](#custom-analysis) · [Scripting](#scripts-and-trade-studies) · [Films](#film)

[![The International Space Station above Earth's blue horizon in Nebula Space Systems](docs/screenshots/iss-ride-along.jpg)](docs/screenshots/iss-ride-along.jpg)

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/crosswind-coverage.gif"><img src="docs/screenshots/crosswind-coverage.gif" alt="Camera orbiting a globe with an orange and violet coverage layer and three orbital planes" width="100%"></a>
      <br><strong>3D coverage</strong><br>Rotate the globe to find where the 12-satellite constellation offers the most coverage.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/crosswind-coverage-map.jpg"><img src="docs/screenshots/crosswind-coverage-map.jpg" alt="The same two-hour coverage result on a world map with three ground tracks" width="100%"></a>
      <br><strong>2D coverage</strong><br>Trace the same orbits on a flat map. Brighter areas have longer access.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/dose-comparison.jpg"><img src="docs/screenshots/dose-comparison.jpg" alt="Seven curves comparing total ionizing dose at increasing aluminum thicknesses" width="100%"></a>
      <br><strong>Radiation and shielding</strong><br>Compare total ionizing dose (TID) across seven orbits as you add aluminum shielding.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/meridian-hinge.gif"><img src="docs/screenshots/meridian-hinge.gif" alt="A solar panel rotates around its hinge as center of mass and GNSS clearance update" width="100%"></a>
      <br><strong>3D spacecraft geometry</strong><br>Sweep the solar array through its travel and watch the center of mass and antenna clearance change.
    </td>
  </tr>
</table>

Select any image for the full-size view. These captures use sample missions, bundled orbital elements and selected catalog subsets. The coverage animation moves the camera around a fixed two-hour result.

## Quick start

[Live Earth](https://www.nebulaspacesystems.com/) · [Analysis Studio](https://www.nebulaspacesystems.com/?mode=analysis) · [Connect AI](https://www.nebulaspacesystems.com/?mode=analysis&tool=agent) · [Codex in VS Code](https://www.nebulaspacesystems.com/?mode=analysis&tool=agent&client=vscode) · [Codex site tools](https://www.nebulaspacesystems.com/?mode=analysis&tool=agent&client=codex)

Use **Connect AI** on the Studio start screen or **Utilities → Connect AI** in a mission. [Collaborate live](CONNECT-AI.md), inspect a mission in Observe mode or review a separate branch. A compatible browser agent and an [existing model service](AI-PROVIDERS.md) each work without an extra local installation. Conventional MCP clients can use a [shared relay](relay/README.md) or the [optional local bridge](BRIDGE.md). A [disconnected site](DISCONNECTED.md) works with approved internal services.

**Using Codex in VS Code?** [Pair the extension with a Studio tab](BRIDGE.md#codex-in-vs-code) in your regular browser. Save one bridge file and copy the generated configuration into Codex settings. Supported VS Code builds run the bridge directly without the ChatGPT desktop app, a separate Codex CLI or a Node.js installation.

On Windows, [Portable Studio](DISCONNECTED.md#portable-studio-for-windows) opens the offline app and **Connect AI** under your normal user account. Extract the bundle and run **Start Nebula.exe**. Choose an existing local model or a trusted LAN service without installing Node or configuring a web server.

### Plan a study with an agent

Explore the [tool coverage and limits](docs/agent-platform/MCP-COVERAGE.md), [custom formulas](docs/agent-platform/FORMULAS.md), [MCP chart gallery](docs/agent-platform/PLOTTING.md) and [visual export examples](docs/agent-platform/VISUALS.md). Numerical reports and dashboards use a local copy of Apache ECharts. Coverage layers, ground tracks, the 2D map and the 3D globe keep Nebula’s geographic renderers.

Give the agent a question and the criteria a design must meet. Review its assumptions, compare alternatives on named branches and select the changes you want to keep. The [review guide](AGENT-REVIEW.md) covers local recovery and approval. The [Codex skill](skills/nebula-mission-analysis/SKILL.md) includes a reusable workflow. [Python and TypeScript](sdk/README.md) can also drive a private browser for unattended studies.

[![The coastal tracking study with a UTC cursor linking the orbital view and elevation report](docs/agent-platform/dashboard.png)](AI-PLATFORM.md)

[Reproduce the three mission checks](AI-PLATFORM.md) · [Build a dashboard or animation](AUTOMATION.md#query-validate-and-visualize-a-study) · [Start a notebook](sdk/notebook.py)

### Compare results in Studio

Open **Panel layout** with the split-panel icon or **Alt+Shift+L** in the live viewer or Studio. Choose a panel name to dock it, or select **Arrange on screen** to drag and resize panels. The arrow keys move a focused handle, and Shift moves it farther. Select **Done** to resume working. Minimized panels return from the shelf. Hidden panels stay in the list. **Reset all** restores the default panel layout for this screen size without altering the mission. Narrow and wide screens keep separate preferences in this browser.

Open **Window** to switch between Earth views, tools and reports. Search **Tabs** for an open result, drag a tab to reorder it or Shift-click a second tab to compare. **Float** lets you move the results over the map. Agent-created plots, reports, tables and dashboards share the same controls. [MCP window controls](docs/agent-platform/MCP-COVERAGE.md#switching-windows-and-comparing-results) let an agent arrange the comparison while you follow along. Export session results before disconnecting.

![A power time series beside a box-and-whisker plot by operating mode, with the same high reading visible in both panels](docs/agent-platform/window-comparison.png)

For a **static website**, run `npm run build:static` followed by `npm run preview:static`. Open the preview URL printed by the terminal or [visit the public website](https://www.nebulaspacesystems.com/). See [static hosting](hosting/STATIC.md) for the browser data feeds, checks and hosting requirements.

The [Cloudflare Pages pipeline](hosting/PIPELINE.md) serves the app as static files. Optional scheduled GitHub Actions use private D1 state to refresh orbital and environmental data on a second Pages site. Visitors never query D1. Follow the [public release review](hosting/PUBLIC-RELEASE.md) before enabling publishing on a new installation.

For a server installation, see the [production preview and hosting guide](hosting/README.md). The GitHub workflow checks both builds on main. Publishing requires explicit deployment settings and a provisioned host.

The Node.js service supplies the application, catalogs, bundled maps and weather. The browser requests detailed Earth imagery directly from NASA and EOX by default. Install Node.js 22 or later. From the cloned directory run

```sh
npm ci
npm start
```

Open [Nebula Space Systems](https://www.nebulaspacesystems.com/) or [Studio](https://www.nebulaspacesystems.com/?mode=analysis). See the [GUI and scripting guide](COHESION-GUIDE.md) and [home network instructions](#view-it-on-your-home-network).

The repository includes selected example missions, data and regression fixtures. Live catalog refreshes, weather and higher-resolution imagery use external services. Generated reports, local credentials, caches and personal settings stay outside Git. Historical links into `output/` refer to local release evidence and may be unavailable on a fresh clone. Run `npm run fixtures` to copy bundled samples into missing output paths without replacing existing files. The unit test command does this automatically.

**Start with a mission** · [Open Aurora](https://www.nebulaspacesystems.com/?studio=aurora) · [Workflow examples](examples/) · [Machine-readable inventory](examples/bundled/Automation/inventory/inventory.json)

[Run a browser workflow](BROWSER-WORKFLOWS.md) · [Replay two missions](AGENT-REPLAY.md) · [Browser automation and agent guide](AUTOMATION.md) · [Automation roadmap and evidence](AUTOMATION-ROADMAP.md) · [Studio scripting](SCRIPT-EDITOR.md) · [Local MCP connection](BRIDGE.md)

**Release review** · [Checks](RELEASE-CHECKS.md) · [Implementation ledger](ROADMAP.md) · [STK comparison and remaining gaps](STK-GAPS.md)

Start with the [live globe](https://www.nebulaspacesystems.com/) or an [empty analysis workspace](https://www.nebulaspacesystems.com/?mode=analysis). Launch Studio from the live viewer to pin a specific catalog revision. For a design study, set your scenario epoch and time span, insert assets and stations, define quantities and constraints, and select the reports or maps that answer your question.

- [Build a constellation](CONSTELLATIONS.md) · [Plot an open study](RESULT-PROVIDERS.md#open-study-results) · [Preview long sequences](MISSION-SEQUENCE.md#long-sequences) · [Resume a timing study](COMPUTE.md#pnt-checkpoints) · [Compare designs](LAB-TRADES.md) · [Target a rendezvous](MISSION-TARGETING.md) · [Investigate scheduling](SCHEDULING.md)
- [Use linked windows](SEPARATE-WINDOWS.md) · [Pin live data](LIVE-CAPTURE.md) · [Move or recover a project](PORTABLE-PROJECTS.md) · [Extend the Workbench](EXTENSIONS.md) · [Scripting](ANALYSIS-API.md)
- [Flight and solver accuracy](MODEL-ACCURACY.md) · [GMAT replay](GMAT-CHECKS.md) · [Seven-day forecasts](validation/FORECAST.md) · [Station tracking](TRACKING-LAGEOS.md) · [Spacecraft and unresolved errors](validation/FORECAST.md#spacecraft-and-unresolved-errors)
- [Missions built through the GUI](MISSION-MATRIX.md) · [Navigation benchmark](RELEASE-CHECKS.md#navigation-benchmark) · [Run a device check](https://www.nebulaspacesystems.com/?studio=device-test) · [Browser and server responsibilities](hosting/STATIC.md) · [Release checks](RELEASE-CHECKS.md)

## Example projects and reference material

[Start here · What Nebula Space Systems does, how it works and where its predictions fall short](PROJECT-GUIDE.md) · [Engineering checklist](STUDIO-ENGINEERING-CHECKLIST.md)

[Studio guide](https://www.nebulaspacesystems.com/?studio=aurora&tool=guide) · [Quantity explorer](https://www.nebulaspacesystems.com/?studio=aurora&tool=explore) · [Spacecraft systems](https://www.nebulaspacesystems.com/?studio=systems) · [Benchmarks](https://www.nebulaspacesystems.com/?studio=aurora&tool=compute) · [Validation](https://www.nebulaspacesystems.com/?studio=aurora&tool=validation)

[Spacecraft](#spacecraft-systems) · [Navigation](#navigation-and-timing) · [Radiation](#radiation-and-shielding) · [RF](#radio-frequency-analysis) · [Earth observation](#earth-observation) · [Live sky](#live-sky)

### Spacecraft systems

Meridian misses a delivery requirement even though its battery stays above 69%. Use the activity timeline to investigate the shortfall, then inspect individual components in the spacecraft model.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/meridian-requirements.jpg"><img src="docs/screenshots/meridian-requirements.jpg" alt="Mission engineering overview with 40 of 52 products delivered and the activity timeline below" width="100%"></a>
      <br><strong>Mission review</strong><br>Read the failed requirement alongside power, sunlight and contact history.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/meridian-battery.jpg"><img src="docs/screenshots/meridian-battery.jpg" alt="Selected battery inside a transparent spacecraft bus with component positions and a scale bar" width="100%"></a>
      <br><strong>Inside the bus</strong><br>Select the battery to see its mass and position relative to the bus axes.
    </td>
  </tr>
</table>

[Meridian flight](https://www.nebulaspacesystems.com/?studio=meridian-flight) · [Shared stations](https://www.nebulaspacesystems.com/?studio=meridian-network) · [Reference](https://www.nebulaspacesystems.com/?studio=integrated) · [Mission engineering guide](MISSION-ENGINEERING.md) · [Twelve-phase checklist](MERIDIAN-SYSTEMS.md)

### Navigation and timing

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/gnss-fix.jpg"><img src="docs/screenshots/gnss-fix.jpg" alt="Sky plot and measurements from nine simulated GNSS signals at the Atlantic buoy" width="100%"></a>
      <br><strong>A single position fix</strong><br>Inspect the satellites used for one fix, down to the pseudorange and Doppler of each signal.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/clock-comparison.jpg"><img src="docs/screenshots/clock-comparison.jpg" alt="Free-running time error and two timing residuals during a simulated GNSS interruption" width="100%"></a>
      <br><strong>Clock holdover</strong><br>Follow the clock through a planned outage and compare GNSS and time-transfer residuals.
    </td>
  </tr>
</table>

[Meridian GNSS antenna trade](https://www.nebulaspacesystems.com/?studio=meridian) · [11 installations and independent validation](MERIDIAN.md) · [Mount and receiver settings](PNT-HARDWARE.md) · [Attitude and antenna motion](PNT-POSE.md)

[Navigation and timing · open the Meridian studies](https://www.nebulaspacesystems.com/?studio=pnt) · [PNT design guide and worked examples](PNT.md) · [Clock stability](PNT-CLOCK.md) · [GNSS](PNT-GNSS.md) · [Time transfer](PNT-TRANSFER.md)

### Radiation and shielding

For the 550 km broadband case, the example estimates **3.237 krad(Si)** behind **2.54 mm of aluminum** over three years. This screening calculation projects one day of trapped-belt exposure across the mission using AE8 MAX and AP8 MIN. It excludes solar particle events and long-term orbit evolution.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/tid-shielding.jpg"><img src="docs/screenshots/tid-shielding.jpg" alt="Logarithmic dose versus aluminum thickness chart separating electrons, bremsstrahlung and trapped protons" width="100%"></a>
      <br><strong>Dose at depth</strong><br>Compare the contribution of each source with the total dose and the design budget.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/tid-ground-track.jpg"><img src="docs/screenshots/tid-ground-track.jpg" alt="Trapped dose rate along one day of ground tracks with bright bands at high latitudes" width="100%"></a>
      <br><strong>Dose rate along the orbit</strong><br>Locate the short stretches of a pass that drive exposure. The map shows the simulated day.
    </td>
  </tr>
</table>

[Device effects and assumptions](RADIATION-EFFECTS.md) · [AE9/AP9 reference workflow](RADIATION-IRENE.md)

[Radiation environment · open the seven-orbit study](https://www.nebulaspacesystems.com/?studio=radiation) · [150-day reference study](https://www.nebulaspacesystems.com/?studio=polar-reference) · [Walker and low orbit dose comparison](validation/radiation-walker.md) · [Shielding benchmarks](validation/radiation-transport.md) · [Dose and design life](ENGINEERING-RADIATION.md) · [AE9/AP9 exchange](RADIATION-EPHEMERIS.md)

### Radio frequency analysis

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/aster-spectrum.jpg"><img src="docs/screenshots/aster-spectrum.jpg" alt="Spectrum centered on 2200 MHz with a calibration signal, reference carrier and waterfall" width="100%"></a>
      <br><strong>Spectrum analyzer</strong><br>Watch the carriers drift through the receiver band during a simulated pass.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/aster-sinr.jpg"><img src="docs/screenshots/aster-sinr.jpg" alt="Map of the in-band carrier to noise plus interference ratio around an equatorial test beacon" width="100%"></a>
      <br><strong>RF coverage</strong><br>See how the signal compares with noise and interference across a grid of locations.
    </td>
  </tr>
</table>

[Explore Kestrel and adjust the lock requirement](https://www.nebulaspacesystems.com/kestrel/index.html) · [Run the paired study](https://www.nebulaspacesystems.com/?studio=kestrel&result=channels) · [Kestrel scenario](examples/bundled/Kestrel/Kestrel.json) · [Export settings](STUDIO-EXPORT.md) · [RF export guide](RF-EXPORT.md)

[Open Sable shared receiver](https://www.nebulaspacesystems.com/?studio=sable-system) · [Seven RF workflows and checks](RF-SYSTEM.md) · [Receiver scheduling, observations and uncertainty](RF-OPERATIONS.md)

[Explore Sable validation against Orekit](https://www.nebulaspacesystems.com/sable-validation/index.html) · [Validation data](examples/bundled/Sable-validation/)

[Open Sable RF survey](https://www.nebulaspacesystems.com/?studio=sable) · [Compare the 3 × 4 array](https://www.nebulaspacesystems.com/?studio=sable-selected) · [Survey scenarios](examples/bundled/Sable/)

[Open the Aster RF laboratory](https://www.nebulaspacesystems.com/?studio=aster-rf) · [Build a link and compare antenna designs](RF-LAB.md) · [Independent RF comparison](validation/RF.md)

### Earth observation

Tidewatch’s daylight imaging study reaches **105 of 120 grid cells** in the Chesapeake region. The covered cells represent **87.335% of the sampled area** after area weighting.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/tidewatch-map.jpg"><img src="docs/screenshots/tidewatch-map.jpg" alt="Green and orange grid of daylight imaging opportunities around Wallops in the Chesapeake region" width="100%"></a>
      <br><strong>Where did the sensor miss?</strong><br>The orange cells had no qualifying opportunity during the study.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/tidewatch-histogram.jpg"><img src="docs/screenshots/tidewatch-histogram.jpg" alt="Distribution of cells by zero, one or two imaging opportunities" width="100%"></a>
      <br><strong>How often did it pass?</strong><br>Switch to the histogram to see how much of the region received repeat access.
    </td>
  </tr>
</table>

[Open the Tidewatch fleet study](https://www.nebulaspacesystems.com/?studio=tidewatch-fleet-study) · [Compare six designs](UNIFIED-STUDY.md) · [Roadmap acceptance results and remaining gaps](STK-PARITY-STATUS.md)

[Tidewatch Advanced](https://www.nebulaspacesystems.com/?studio=tidewatch-advanced) · [Interactive Orekit comparison](https://www.nebulaspacesystems.com/tidewatch-validation.html) · [Methods, assumptions and replay](validation/TIDEWATCH.md)

[Open Tidewatch on the home network](https://www.nebulaspacesystems.com/?studio=tidewatch-selected) or [follow the mission walkthrough](TIDEWATCH.md). Inspect the two burns, camera, daylight coverage and station access, then rerun the 15-case design study in your browser.

### Live sky

[Live explorer](https://www.nebulaspacesystems.com/) opens the 3D globe with the updating catalog and weather. Use **2D Map**, **Sky**, **Find**, **Sites** or **Access** for quick exploration. **Analysis** opens the [scenario workspace](https://www.nebulaspacesystems.com/?mode=analysis). Each project has an independent epoch, clock, set of objects, viewer windows and results. See the [mission analysis roadmap](MISSION-ROADMAP.md) for assumptions and validation goals.

The [local sky atlas](https://www.nebulaspacesystems.com/?view=sky) projects the objects above your geometric horizon onto a compass. The rim is 0° of elevation and the center is the zenith. Gold marks objects receiving some sunlight. Blue marks objects in full Earth shadow. The tracked objects include payloads, rocket bodies and debris. Sunlight and geometric elevation alone do not predict naked-eye visibility.

**Above Greenwich** · The sky chart shows 992 satellites above the geometric horizon at this instant. The trails show apparent motion. Use the sunlight filter to narrow the selection.

[![Circular sky chart with gold satellite trails, the Sun and Moon over Greenwich](docs/screenshots/greenwich-sky.jpg)](docs/screenshots/greenwich-sky.jpg)

The gold Sun and silver-blue Moon markers use topocentric positions for the selected observer and the display clock. When a body is below the geometric horizon, its dimmed symbol sits at its compass bearing on the rim. [Astronomy Engine](https://github.com/cosinekitty/astronomy)

## Open the display

- On Windows, double-click [Launch Nebula Space Systems.cmd](<Launch Nebula Space Systems.cmd>) with Node.js 22 or later installed. The launcher opens the display and keeps the local server running in a terminal.
- From a terminal, run `npm ci` if dependencies are missing, then `npm start` and open the local URL it prints. Close the terminal to stop the server.
- A fresh clone starts at Greenwich. Choose **Sky** to pick a location or enter coordinates. The browser stores this choice locally. To change the server default, copy `observer.example.json` to `observer.json`, edit the copy and restart the server. This file is ignored by Git. Everyone using that server can read the configured location.
- Select a mark or open **Above horizon** to find an object by name or NORAD ID. Use **Wall mode** for fullscreen, **Sunlit** to filter, and **Time-lapse** for 24× playback. Move the pointer to reveal the controls in wall mode.
- **Trails** show up to 90 seconds of recent motion. The tail is brightest at the satellite and fades as it recedes. Faster apparent motion covers more of the plot in the same time.

## Analysis workbench

Select a spacecraft and use **Reports & Graphs** to inspect a field or add a partner. **Analysis → Access** defines reusable intervals. **Analysis → Analysis Workbench** opens the component browser. See the [Aurora walkthrough](STUDIO.md#from-an-object-to-a-report) and [implementation checklist](STUDIO-IMPLEMENTATION.md).

**Analysis → Behavior Workbench** lets you coordinate spacecraft attitude, sensors and antennas with state machines, timers and feedback equations. Open the [coordinated survey scenario](examples/behavior-survey.scenario.json) and inspect the **supervisor** at +399 s. Advance one tick to see the camera interrupt a pass for calibration. The [controller guide](BEHAVIOR-WORKBENCH.md) covers daylight and eclipse rules, PID, LQR, quaternion stabilization, reusable templates and MCP.

**Python · attitude feedback** runs your own Python function at every available simulation tick in an isolated browser worker. An MCP agent can write a controller, request a run and present its results. You review the source and approve execution locally. [Try the Python walkthrough](BEHAVIOR-WORKBENCH.md#python-controllers) to simulate a rigid-body maneuver or write a custom sensor policy. Saved commands replay without starting Python.

Create a scenario with **Analysis**, set the UTC epoch and interval, then use **Insert** to add objects. **Windows** controls named 2D and 3D views. **Coverage** defines studies. **Results** opens reports, plots and maps. **Live** returns to the full catalog. Save projects in the browser or export them from **Scenario**.

Choose **Analysis → Build analysis** or select an object and choose **Use in calculation**. Search for an operation, connect its inputs and use the result in another calculation. **Formula** combines named scalar values with arithmetic, functions and comparisons. Preview the channels, then choose a plot, table, event list or spatial map. **Save as tool** lets you reuse the analysis with different objects and parameters. The [builder guide](STUDIO.md#calculation-builder) walks through a complete example.

In this Aurora example, the formula subtracts satellite altitude from slant range while the spacecraft is above the station’s horizon. The resulting peaks line up with passes.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/path-formula.jpg"><img src="docs/screenshots/path-formula.jpg" alt="Calculation builder combining elevation, slant range and geodetic altitude in a conditional expression" width="100%"></a>
      <br><strong>Define a quantity</strong><br>Choose inputs, write a formula and set the output unit.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/path-report.jpg"><img src="docs/screenshots/path-report.jpg" alt="Three time series showing altitude, slant range and the calculated excess path" width="100%"></a>
      <br><strong>Plot it with its inputs</strong><br>Compare all three channels at the same scenario time.
    </td>
  </tr>
</table>

### A day in orbit with Aurora

Compare six ground contact windows with solar array output and battery charge on a shared 24-hour timeline.

[![Aurora ocean survey with station elevation, access above five degrees, solar generation and battery charge plotted together](docs/screenshots/aurora-power-and-contact.jpg)](docs/screenshots/aurora-power-and-contact.jpg)

[Open the builder with Aurora](https://www.nebulaspacesystems.com/?studio=aurora&builder=1) to try the tools with synthetic objects. Open the [optional Aurora demo](https://www.nebulaspacesystems.com/?studio=aurora) to explore an existing analysis. Click an event to move the scene to that time. Select **Dependencies** to see where the displayed results come from. Open **Parameter study → Battery sizing → Run study** to compare twelve simulated designs. The [Studio guide](STUDIO.md) covers object editing, charts, spatial analysis, automation, and the model limits.

### Custom analysis

**How much power would you spend to reduce clock drift?** In this synthetic study, a satellite moves into sunlight, its sensor warms up and its clock drifts. Studio compares seven compensation settings against a power budget. You can inspect the full calculation and try another budget without connecting an agent.

1. [Download the example project](https://raw.githubusercontent.com/nsspencer/nebula-space-systems/main/docs/examples/Thermal-clock-compensation.ofp) and [open Studio](https://www.nebulaspacesystems.com/?mode=analysis). Choose **Open portable project**, then **Verify & open copy**. Opening it displays saved results without running Python.
2. Open **Oscillator trim selection → Results**. At 0.41 W, four settings qualify. Setting 3 gives the smallest modeled range bias, about 17.39 m.
3. In **Definition → Trade & uncertainty studies → Design study**, change **Constraint 1 upper bound** to **0.26** and choose **Save & run study**. The best setting moves to 2 and the bias rises to 26.08 m. [See the assumptions and independent checks](docs/SCIENCE-ACCEPTANCE.md).

To build your own study, open **Analysis → Custom Analysis**. Try **Fit example** for a five-sample NumPy fit. Use the [editor](docs/SCIENCE-EDITOR.md) to inspect code and arrays, [trace dependencies](docs/SCIENCE-GRAPH.md), compare saved runs or [check results against reference data](docs/SCIENCE-VERIFICATION.md). Send results to Report Designer, link them to Analysis Workbench or explore a multidimensional dataset with [linked scientific plots](docs/SCIENCE-FIGURES.md).

Agents can use [`of_custom` through MCP](docs/SCIENCE-AUTOMATION.md), WebMCP or the [SDKs](sdk/README.md) to plan changes, prepare calculations and run studies. Studio performs the calculations in your browser. Each Python execution requires local approval, including offline. Save the scenario to keep the source, inputs and results after disconnecting.

[Analyst guide](docs/SCIENCE.md) · [Study design](docs/SCIENCE-STUDIES.md) · [Reusable packages](docs/SCIENCE-PACKAGES.md) · [File exchange](docs/SCIENCE-EXCHANGE.md) · [Sharing projects](PORTABLE-PROJECTS.md) · [Runtime and safeguards](SCIENCE-PYTHON.md)

### Scripts and trade studies

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/battery-study.jpg"><img src="docs/screenshots/battery-study.jpg" alt="A twelve-case parameter study plotting minimum battery charge against solar array area" width="100%"></a>
      <br><strong>Battery sizing</strong><br>Five of twelve designs meet the example requirements. Open a candidate as a scenario to inspect the trade.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/script-console.jpg"><img src="docs/screenshots/script-console.jpg" alt="Expanded script console with a named function and the result of a two-step preview" width="100%"></a>
      <br><strong>Script preview</strong><br>Step through a station definition and inspect the returned object before applying edits.
    </td>
  </tr>
</table>

[Studio script editor](SCRIPT-EDITOR.md) · [Automation guide](AUTOMATION.md) · [Parameter studies](LAB-TRADES.md)

Run `node examples/studio.mjs` for the same contact, power, grid and design calculations offline. Use `python examples/aurora.py` for the [Python API](PYTHON.md). For numerical orbit configuration and uncertainty, see the [advanced force model](FORCES.md).

For [orbit definitions, coverage objects, figures of merit, trade studies and scripting](ANALYSIS.md), see the workbench guide. Run `node examples/analysis.mjs` for a custom sunlight and access calculation, or `node examples/ocean-trade.mjs` for a five-case J2 + J3 study. The latter writes a sample scenario, a report and a CSV in `output/`.

## Try a mission study

From the globe, click **Scenarios** under the Nebula Space Systems title. On a phone, the scenario library scrolls sideways. Try the built-in **Aurora** survey for a repeatable example without any private locations.

1. Choose **Try a constellation** and **Run coverage**. Three simulated spacecraft observe three ocean locations and a 5° global grid over one UTC day.
2. Inspect a location or select a cell. Switch the map metric to **Longest gap**, **Mean revisit gap** or **Peak simultaneous**. Scrub the coverage plot to identify active cells. The inspector lists contributors, time remaining after each constraint, and UTC intervals.
3. Select an access or spacecraft lighting interval and **Preview on Earth**. This opens a temporary scenario paused at the interval midpoint. The clock opens the shared timeline. **Scenarios → Return to report** restores the last previewed report during this session.
4. **Pin run** saves the full run in this browser. Close the report, change the half-cone from 72° to 60° and rerun. Choose the first run as baseline A. The difference map shows B minus A. The mean drops from 9.38% to 3.76% in the supplied example. The grid sensitivity check changes time step and spacing separately.
5. To move a study to another browser, explicitly include private inputs and download the report JSON. In the second browser use **Scenarios → Coverage reports → Import report → Reproduce**. **Copy to scenario** creates an editable draft with the report inputs.

### Create a scenario

Choose **New scenario**. Enter UTC start and stop times at least one minute apart. For longer runs, choose **90 d**, **365 d** or enter a custom stop date. In Studio, click the clock to jump to a precise UTC instant. **Spacecraft** pins the exact selected or searched elements. **Update elements** checks catalog objects for newer epochs. **Targets** accepts named coordinates and ellipsoid height or a point picked on Earth. Select the spacecraft and target that should open with the scenario. Use **Start scenario** or **Save a copy**. Click a saved name to reopen it. Use **Leave scenario** to return to the live catalog and your personal observing point.

[![Petrel spacecraft builder with a 550 km orbit previewed in 3D and as a 2D ground track](docs/screenshots/orbit-design.jpg)](docs/screenshots/orbit-design.jpg)

**Design spacecraft** accepts circular and elliptical altitude inputs, classical Keplerian elements with mean or true anomaly, Cartesian position and velocity in TEME or ECEF, a TLE pair, a single SGP4 OMM JSON object or a sampled trajectory. Designed orbits support two-body, numerical J2 and numerical J2 + J3 models. Sample CSV columns are `time,x,y,z,vx,vy,vz` in UTC, TEME km and km/s. Times can be ISO UTC or Unix milliseconds. JSON accepts the same seven columns in each sample array. A supplied time series uses cubic Hermite interpolation and ends at its last sample. Use **Sites → New mission** to include an illustrative departure or provide recorded ascent states. All pre-insertion motion is excluded from access and lighting studies.

**Preview a maneuver sequence** · Petrel raises its apogee, coasts and circularizes near 900 km. The animation scrubs through the planned sequence. The orange diamonds mark burns in both projections.

[![Orbit builder stepping through the burns and coast of a two-impulse orbit raise](docs/screenshots/orbit-raise.gif)](docs/screenshots/orbit-raise.gif)

### Constellation coverage

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/crosswind-orbits.jpg"><img src="docs/screenshots/crosswind-orbits.jpg" alt="Three color-coded orbital planes above the Americas at dusk" width="100%"></a>
      <br><strong>Crosswind in 3D</strong><br>Compare the three orbital planes of the relay constellation.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/crosswind-ground-tracks.jpg"><img src="docs/screenshots/crosswind-ground-tracks.jpg" alt="Three matching ground tracks over clouds and city lights on the world map" width="100%"></a>
      <br><strong>Ground tracks</strong><br>Follow one member of each plane over the rotating Earth.
    </td>
  </tr>
</table>

**Coverage** stores separate named definitions. Choose the spacecraft and targets, time span, sensor, required count and figures for each definition. For a polygon, enter one longitude, latitude pair per line. Grid inclusion tests cell centers. Use a finer grid for small regions. Named points use refined events. The global percentage is the time average of the fraction of sampled surface area meeting the selected simultaneous access count. When using targets alone each target has equal weight. Coverage is geometric and excludes weather, terrain and link budgets. Ideal target tracking assumes independent steering for each observation. Select a mounted sensor to use its actual beam and motion limits across the grid.

**When can the camera actually see the target?** Import the [Washington DC example scenario](examples/conditional-pointing.scenario.json) into Studio and press Play. The camera starts at nadir and turns toward DC when the spacecraft clears 5° elevation. It takes another 21.9 seconds to get the city inside the field of view. Select **Camera → Pointing history** to compare visibility, tracking error, angular motion and access. Adjust **Device properties → Pointing rules** or use the [MCP example and scripting guide](ANALYSIS-API.md#conditional-device-pointing).

To display a result on Earth, open a coverage map, enable **2D / 3D layer**, then choose **Style**. The Crosswind run uses 12 spacecraft, a 12° elevation mask, a 2.5° grid and 60-second samples over two hours. Each cell shows the percentage of samples with at least one spacecraft in view.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/coverage-style.jpg"><img src="docs/screenshots/coverage-style.jpg" alt="Earth layers panel showing opacity, fill, color palette and export settings over a coverage grid" width="100%"></a>
      <br><strong>Style the layer</strong><br>Adjust opacity, interpolation and scale, or export the map as a PNG.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/coverage-viridis.jpg"><img src="docs/screenshots/coverage-viridis.jpg" alt="Global coverage map recolored with a blue, green and yellow Viridis scale" width="100%"></a>
      <br><strong>Compare palettes</strong><br>The same result with Viridis keeps the coastlines and ground tracks visible.
    </td>
  </tr>
</table>

Scenarios and reports stay in IndexedDB on this browser and origin. A LAN address and localhost use separate libraries. Private export is off by default. A public scenario file omits ground points, camera, study settings and trajectories with ascent or sampled states. Review any names and orbital elements before sharing. A full report includes exact inputs, timestamps, models, assumptions and results. Pinned results remain unchanged when you edit a scenario or refresh a catalog.

## Analyze a satellite

Open [ISS analysis](https://www.nebulaspacesystems.com/?view=earth&sat=25544&analysis=1) for an example using this browser’s current observer.

1. Select a dot or choose **Find**. Open **Analysis** and select the target or minimum elevation. You can also open **Analysis** first and choose **Try the ISS**.
2. **Access** lists passes and the maximum gap. **Lighting** lists full sunlight, partial shadow and eclipse. A live calculation starts at scene time and spans 24 hours. Use **Recalculate** to start a fresh window. Scenarios use their saved UTC window, clipped to the available orbit.
3. Select a start time to pause at peak elevation or the midpoint of a lighting interval. Choose **Live** to return to the present. Weather always comes from the current imagery feed or its displayed fallback.
4. **View on map** draws the approximate spherical coverage limit for the selected elevation mask. Choose **CSV** in either tab to download its intervals. The access CSV contains target coordinates. The geometric estimates omit terrain, refraction, instrument limits and weather.

On the [2D map](https://www.nebulaspacesystems.com/?view=map), drag to pan, scroll or pinch to zoom, and use **Layers** to control satellites, clouds, lightning and daylight. The map uses the Earth-fixed frame. **Fit track** shows the full ground track. Choose **3D Globe** to return to the globe.

## Instantaneous footprint and signals

Select a satellite on the globe or 2D map and choose **Footprint**. Try the [ISS at 2,200 MHz](https://www.nebulaspacesystems.com/?view=earth&sat=25544&footprint=doppler&mhz=2200). This is an example carrier. Enter any desired frequency in **Carrier · MHz**. Choose **Outline** for the boundary alone, or click a receiver reading to plot **One-way delay**, **Doppler factor** or **Doppler shift** on Earth and over time. Blue shows approaching motion on the Doppler maps and red shows receding motion.

**Min elevation** sets the local horizon mask. **Nadir half-cone** limits the field of view around the direction to Earth's center. **Follow** keeps the footprint centered through timeline jumps. Dragging the map or globe releases it. Choose the receiver button to change the live observer. Drag the chart to pause and seek, then use **Live** to return to the present. The highlighted intervals indicate coverage. Dim sections show the geometry outside the footprint.

**CSV** exports all three signals, range, range rate, angles and coverage flags for the displayed time window. For a fixed epoch, multiple receiver locations or reusable analysis components, see [Footprints and receiver plots in Studio](STUDIO.md#footprints-and-receiver-plots).

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/iss-doppler.jpg"><img src="docs/screenshots/iss-doppler.jpg" alt="Red and blue Doppler footprint over Europe beside the frequency shift curve for an ISS pass" width="100%"></a>
      <br><strong>Doppler at 2.2 GHz</strong><br>See the frequency shift change sign as the ISS passes Greenwich.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/iss-doppler-map.jpg"><img src="docs/screenshots/iss-doppler-map.jpg" alt="Map with ISS ground track, Doppler footprint and the receiver plot at the same epoch" width="100%"></a>
      <br><strong>Receiver view</strong><br>Switch projections to put the same pass and receiver reading in geographic context.
    </td>
  </tr>
</table>

## Orbit Earth

Use **Layers** in Live or **View settings** in Studio to adjust motion trails, selected paths, map layers and on-screen values. See [Viewer graphics](VIEWER-GRAPHICS.md) for Workbench readouts, visibility conditions, scripting and the next visualization priorities.

Choose **3D Globe** on the sky chart or during a flight, or open [the Earth viewer](https://www.nebulaspacesystems.com/?view=earth). Drag or use the arrow keys to rotate around Earth. Pinch, scroll, or use **+** and **−** to zoom. **Wide view** frames the geosynchronous belt. **R** restores the initial camera, **H** hides the instruments and **Sky** opens the location picker for the sky chart.

**All** includes every successfully propagated catalog object, including rocket bodies and debris, regardless of your local horizon or sky filters. The count includes objects hidden behind Earth and outside the frame. Select a color in the legend to isolate low Earth (LEO), medium Earth (MEO), geosynchronous (GEO) or high and elliptical (HEO) orbits. The globe uses the same live catalog, SGP4 worker, weather, lighting and 24× clock as the ride-along.

**ECEF** holds the ground still as satellites move relative to it. **ECI** holds the viewing direction relative to the stars while Earth rotates. Switch at any zoom without losing the current framing. The browser remembers your choice. The inertial view uses the SGP4 catalog's TEME axes and Greenwich sidereal angle.

Tap a point or use **Find** (/) to locate an object by name or NORAD ID. **Center** aims at its current position once. **Fit orbit** tilts the camera toward the orbital plane's normal and zooms to fit the orbit. Both leave you free to drag and zoom. **Fly alongside** takes you to the spacecraft. Use **3D Globe** or **G** to return with the selection and globe camera preserved.

The selected speed, path and short trails follow the camera frame. Blue shows the past and gold shows the future at orbital altitude. In ECI the path spans half a period on either side of the satellite. In ECEF it spans one period on either side so you can see successive passes. Each sample uses Earth's orientation at its own timestamp. A geostationary satellite's ECEF trace may fit entirely inside the selection ring. The globe exaggerates point sizes for visibility. Fading trails approximate up to 32 seconds of motion, with a screen-length limit when zoomed in.

Try the [ISS in ECI](https://www.nebulaspacesystems.com/?view=earth&sat=25544&frame=eci&rate=360) or [GOES 19 in ECEF](https://www.nebulaspacesystems.com/?view=earth&sat=60133&frame=ecef&rate=360), then switch frames. At **360×**, one simulated hour passes every ten seconds. Switching to **24×** keeps the simulated time. Leaving the globe at 360× automatically slows playback to 24×. **Live** returns to the present. Accelerating the orbit clock does not forecast weather.

At 24× and 360× the globe calculates upcoming positions in advance. If the device runs out of buffered positions, the simulation holds at the latest calculated time. The camera controls stay active and motion resumes from that same instant when the next positions arrive.

### Launch sites

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/launch-site-directory.jpg"><img src="docs/screenshots/launch-site-directory.jpg" alt="Launch site markers and clusters along the Gulf and Atlantic coasts" width="100%"></a>
      <br><strong>Explore the launch catalog</strong><br>Zoom into a cluster to separate nearby sites.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/kennedy-model.jpg"><img src="docs/screenshots/kennedy-model.jpg" alt="Illustrative model of Kennedy Space Center with a launch tower and assembly building" width="100%"></a>
      <br><strong>Visit a site</strong><br>Orbit a scale illustration at ground level or start a mission from the selected location.
    </td>
  </tr>
</table>

Open [the launch site layer](https://www.nebulaspacesystems.com/?view=earth&sites=1) or choose **Sites** in either world view. **Sky here** uses the chosen site as your observer. A diamond marks one site, a circle with a number opens a group of nearby sites. The **Launch sites** directory searches locations worldwide, including the far side of Earth. Filter by type and the year of the last recorded attempt. Close the directory to keep the filters, or use **Show all** to reset them.

Choose a marker or directory entry to descend from orbit in ECEF. At the closest globe zoom, continuing to zoom toward a centered marker also starts the descent. Drag to orbit the location, drag up to lower the camera, and pinch or scroll to change distance. **Reset view** restores the arrival angle. **Back to orbit**, Escape or zooming all the way out returns to the globe. **Sites** hides the layer. For a direct link use the GeoJSON ID, as in [Kennedy Space Center](https://www.nebulaspacesystems.com/?view=earth&site=kennedy).

The architecture has fixed dimensions in meters. The viewer places it at the approximate catalog point on the WGS84 ellipsoid. Near the ground, procedural surface detail, trees and lighting illustrate the setting. These are artistic reconstructions. **GLB ↓** downloads the architecture without the surrounding landscape.

The [GeoJSON snapshot](public/orbit-assets/spaceports/sites.geojson) groups the historical site codes in [Jonathan McDowell's GCAT launch history](https://planet4589.org/space/gcat/web/launch/ldes.html) into physical locations, with six additional orbital projects. Data adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Locations and offshore areas are approximate. The models are original illustrations. [Catalog notes](public/orbit-assets/spaceports/README.txt)

Run `node build-spaceports.mjs --refresh` to fetch the two public GCAT tables and rebuild the assets. Without the flag the builder uses previously downloaded tables. It stops for review if a launch code points to an unmapped site. Restart the server after adding model filenames. The catalog is a dated snapshot independent of live satellite tracking.

### Satellite details

Select a satellite in **3D Earth**, **2D map** or **Sky** and open **Details**. During a ride, tap the altitude to open the same panel. You can also inspect another satellite before flying over to it. Close the panel with **Esc** or **×**.

Altitude above the WGS84 ellipsoid, inertial speed, ground-track latitude and longitude, and element age follow the viewer clock, including pause and time-lapse. Positions are propagated estimates. **Element age** measures time since the orbit epoch, independent of when the catalog was downloaded. The catalog supplies the country or owner and launch date when known. Expand **Mean elements** for the orbital parameters. Original TLE lines are available when the source includes them. OMM feeds provide the elements in structured form.

## Fly alongside a satellite

Select an object on the chart or in **Above horizon**, then choose **Fly alongside**. The camera zooms into the selected mark, picks up the spacecraft in Three.js, and tilts down toward Earth. **Above horizon** also offers direct flights to the [ISS](https://www.nebulaspacesystems.com/?fly=25544), [Hubble](https://www.nebulaspacesystems.com/?fly=20580), [GRAB-1](https://www.nebulaspacesystems.com/?fly=46) and [Tiangong](https://www.nebulaspacesystems.com/?fly=48274) anywhere in their orbits. A shortcut leaves your sky filters and selection intact. The ride-along requires WebGL 2.

Drag or use the arrow keys to orbit the spacecraft. Scroll or pinch to zoom. Manual control pauses the chase camera. Both the globe and spacecraft allow complete turns over either pole. Dragging always follows the screen axes, so you can continue sideways even from directly overhead. Press **R** or tap the circular arrow to clear your adjustments and resume any enabled motion. The upper-left arrow returns to the view where the ride began. **Sky** opens the chart for a location of your choice. The other objects in the catalog remain visible wherever they appear in the frame, with fading 90-second trails when **Trails** is enabled. Use **24× time-lapse** to speed up the pass.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/iss-flight.jpg"><img src="docs/screenshots/iss-flight.jpg" alt="ISS solar wings above sunlit Earth with altitude, speed and ground location" width="100%"></a>
      <br><strong>International Space Station</strong><br>Track the station’s altitude, speed and position over Earth.
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/hubble-frame.jpg"><img src="docs/screenshots/hubble-frame.jpg" alt="Hubble Space Telescope with model axes above the Earth limb" width="100%"></a>
      <br><strong>Hubble Space Telescope</strong><br>Add model axes to see how the telescope and its arrays are oriented.
    </td>
  </tr>
</table>

Select **Map** or press **M** during a flight to open the [live ground track](https://www.nebulaspacesystems.com/?fly=25544&map=1). The white dot marks the point on Earth directly below the satellite. The green diamond marks your observing location. A solid blue line traces the recent path and a dashed gold line shows the forecast. Both use SGP4 and the current orbital elements for about half an orbit in each direction, up to 12 hours each way. The map follows the flight clock, including at 24×.

**Follow** zooms in four times and tracks the satellite. Select it again to see the whole world. On larger screens, the diagonal arrows enlarge the map. **Escape** closes the map first, then returns you to the originating view on a second press.

Use **Clouds**, **Lightning** and **Day/night** along the bottom of the map to switch each layer independently. They start enabled and this browser remembers your choices separately from the 3D settings. Clouds use the same global satellite image as the globe. The weather status indicates when the viewer is using cached or reference imagery. Blue pulses mark GOES lightning observations over the Americas and adjacent oceans, with the feed delay shown in the flight instruments. At 24×, lightning keeps real time while simulated cloud drift, the track, sunlight and city lights follow flight time. Turning off **Day/night** gives a uniformly lit view.

The map shares the globe’s Blue Marble overview, 8,192 pixels wide on larger desktops and 4,096 on compact or memory-limited devices. **Follow** loads visible tiles from the 10,240-pixel-wide grid for terrain and night lights. It requests lights only for areas in darkness or twilight when **Day/night** is on. The global image remains available if a tile loads slowly or the network is offline. [Natural Earth shorelines](https://www.naturalearthdata.com/downloads/50m-physical-vectors/50m-coastline/), national boundaries and US state lines are drawn as vectors above the weather.

Press **H** or select the frame icon at the upper right to hide the instruments, borders and other satellites for an uninterrupted view. Repeat to bring them back. A flight launched in **Wall mode** starts with those overlays hidden. Select the attitude button (initially **Auto**) or the weather status above the satellite name to open flight controls and imagery credits.

### Object rotation

Try an [ECHO 1 fragment](https://www.nebulaspacesystems.com/?fly=51), a [Vanguard upper stage](https://www.nebulaspacesystems.com/?fly=12) or [Envisat](https://www.nebulaspacesystems.com/?fly=27386). In a ride, click **Tumble · est.** or **Auto** above the object name, then expand **Object rotation**. In Studio, choose **Object rotation** next to **End ride**.

**Auto** uses a repeatable, estimated free rotation for debris, spent rocket bodies and catalog payloads marked nonoperational. Fragments tend to turn faster. Stages can roll or turn end over end. Solar joints stay fixed as the body rotates through sunlight and shadow. Mission commands take priority. The catalog describes orbits and current status, so these rotations are illustrative. A TLE alone cannot establish a spacecraft's orientation or predict a particular glint.

- Choose **Custom tumble** to set the epoch, body rates, principal moments of inertia, starting quaternion and an optional finite torque. Click **Use viewer time** to start from the frame you are inspecting. For simple spin, set just one rate and leave torque at zero.
- Choose **Measured attitude** to paste or load time-tagged model-to-TEME quaternions. The viewer interpolates inside the supplied time span and returns to the usual pointing model outside it.
- **Mission / stabilized** disables the estimate for this object. **Reset to auto** clears the object override. Leave **View override** on **Auto** to see object settings.

Live Explorer stores the setting on this browser for the selected catalog ID. Studio saves it per object and window, including any supplied sample data. These are display settings. They leave orbit propagation, sensor access, power and other mission calculations unchanged. See [MCP examples, units and model assumptions](docs/agent-platform/VISUALS.md#spacecraft-rotation).

### Lighting and camera

[Open the sky chart’s location from above](https://www.nebulaspacesystems.com/?view=earth&frame=ecef&clouds=local). At night, thin cloud softens city lights. Under a dense deck the street pattern disappears and a broad, faint glow can remain, as seen in [VIIRS nighttime imagery](https://cimss.ssec.wisc.edu/satellite-blog/archives/10823). The viewer estimates how much direct light gets through using the infrared cloud field along the camera’s line of sight. The diffuse component samples nearby cities over a wider area as the cloud thickens. The 2D map uses the overhead estimate when both Clouds and Day/night are on.

The infrared image does not measure visible optical depth. A warm, low overcast can look like the ground, and a high, cold cloud can be thinner than it appears here. The weather panel shows observation times. Motion estimates move existing clouds between scans but cannot detect a new rain shower.

The unlabeled Moon follows the simulation clock in 3D Earth and satellite flight. Its distance, orientation and phase change with time and viewpoint. The color and relief maps come from [NASA’s CGI Moon Kit](https://svs.gsfc.nasa.gov/4720/). The renderer uses the relief map for shading when you get close.

Open [Earth and Moon together](https://www.nebulaspacesystems.com/?view=earth&frame=eci&moon=1) or [look back at Earth from beyond the Moon](https://www.nebulaspacesystems.com/?view=earth&frame=eci&moon=close). These links set the starting camera position and leave the orbit controls free. The Moon stays at its true scale, so it looks small from low Earth orbit.

In satellite flight and 3D Earth, the ground mesh uses [NOAA NCEI ETOPO 2022](https://www.ncei.noaa.gov/products/etopo-global-relief-model) surface elevation at one arc minute, about 1.85 km north to south. Heights are quantized to 32 m with no vertical exaggeration. Water and depressions below sea level are clamped to sea level. The Sun lights the slopes, and low-angle lighting checks four uphill distances for approximate ridge shadows. The terrain fades out during the final descent to the separate launch-site models.

The viewer loads a small overview, then requests visible land cells from the local host. A bounded GPU cache holds twelve detailed cells, or six on compact displays. Only the visible patches are drawn, with fewer vertices at greater distance or under load. A missing cell leaves the overview in place. The 2D ground-track map is unchanged.

To rebuild the bundled relief, download the [60 arc-second surface GeoTIFF](https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/60s/60s_surface_elev_gtif/) to `.orbital-cache/etopo-2022-60s.tif` and run `node build-relief.mjs`. The server only needs the processed files in `public/orbit-assets/relief/`.

City lights come from [NASA’s 2016 Black Marble composite](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/). The globe streams imagery down to about 500 m per pixel. The Sun and current cloud cover control where the light appears. Each tile supplies both the sharp lights and their softer glow. In bright, saturated city centers the renderer uses local contrast from finer Sentinel-2 land imagery to suggest texture within the lit areas. That texture is an artistic approximation. The light map does not show individual lamps or live power conditions.

The chase camera chooses an opening angle from the Sun direction, the spacecraft’s longest dimension and the current wing orientation. It eases toward new angles as these change, with a slow variation in distance and height. Turn off **Moving chase camera** to hold a fixed angle in the local orbital frame. Manual orbit and zoom remain available.

Earthshine adds a broad wash of reflected light to the underside of the spacecraft. About eight times a second the viewer samples 48 directions across Earth’s apparent disk using small copies of the existing terrain, water and cloud maps. Light fades with distance and the visible sunlit area. Metal and solar glass also reflect the planet, including areas beyond the edge of the screen, without a second render of Earth.

The Sun is the only directional light on a spacecraft. A curved mirror like GRAB-1’s shell can reflect it even when it falls outside the camera frame. The renderer uses the analysis engine’s solar disk and oblate Earth geometry to fade direct light through partial shadow. In full eclipse, Earth reflections and a faint diffuse fill remain. The fill helps distinguish the model’s shape and is an artistic approximation.

Ocean glint follows the Sun and camera angles, with cloud shadows and a simulated distribution of wave slopes. Local wave patterns are illustrative. Earthshine and reflections use the global imagery, so they can differ from individual high-resolution tiles.

In both 3D views the camera meters the visible part of Earth about ten times per second using small terrain, ocean and cloud images. It accounts for the Sun entering the frame and for direct light on the spacecraft. Exposure changes in stops, adjusting faster to bright light than to darkness. Stars fade as exposure drops. Bright clouds and ocean reflections roll off gradually toward white.

The renderer integrates molecular scattering, aerosol scattering and ozone absorption along curved atmospheric paths. A 64 KiB lookup table built at startup stores the optical columns. Ground, clouds and sky share this table. Only grazing views need extra samples along the line of sight. The density profiles follow [Bruneton’s Earth atmosphere example](https://ebruneton.github.io/precomputed_atmospheric_scattering/atmosphere/demo/demo.cc.html). The model approximates diffuse skylight and uses a standard atmosphere, so it does not reproduce local variations in air quality.

### Performance controls

Open the attitude menu (initially **Auto**) during a flight. The browser remembers your choices.

- **Frame rate** defaults to **Auto** in both windowed and Wall mode. It targets 30 fps in steady live flight, including the slow chase camera, and 60 fps for manual camera moves, transitions and time-lapse. Choose a fixed 30, 60 or 90 fps, or **Display refresh rate** to remove the limit. These settings leave the simulation clock unchanged. A saved manual limit still takes priority.
- **Temporal anti-aliasing** smooths fine spacecraft details by combining nearby frames. It starts on for windows wider than 760 pixels. The viewer drops the blend during rapid camera moves and zooms, and can suspend it when rendering falls behind. Earth, satellite trails and lightning stay outside the blend.

The catalog worker runs single-threaded [Satellite.js bulk SGP4](https://shashwatak.github.io/satellite-js/docs/bulk-propagation) in WebAssembly. The app serves the pinned runtime from the local host. JavaScript SGP4 handles individual requests and takes over automatically if the runtime is unavailable. Catalog replacements rebuild both the worker’s satellite table and its propagation cache.

The sky chart interpolates between updates one second apart in live mode and four simulated seconds apart at 24×. For nearly circular orbits longer than about 11 hours (eccentricity below 0.05), the worker interpolates position and velocity from four SGP4 samples spaced 20 seconds apart. The ride-along camera still uses direct SGP4 for the selected spacecraft. Changing the observer or catalog clears the local 90-second trail history.

The worker transfers numeric sky samples in reusable buffers. It sends names and classifications when objects first enter the horizon band. WebGL 2 draws the markers and trails in two instanced passes. The grid, Sun, Moon and labels stay on separate 2D layers. If the graphics context is lost, the chart continues in Canvas 2D and resumes GPU drawing on restoration.

On browsers with parallel shader compilation, 3D Earth becomes interactive with simpler tile filtering and a single cloud layer. The full terrain and cloud shaders finish in the background and take over together. A short-lived worker decodes the day map, extracts cloud coverage and builds the lighting thumbnails. Browsers without the required image APIs use the main thread.

Dragging, pinching and wheel zoom respond faster than automatic camera moves. The globe estimates the next patch of land from the camera's direction and speed, including across the date line. It requests up to six extra tiles after the visible ones, with a limit of three on compact screens. A stationary Earth-fixed view reuses its visible terrain patches while lighting, weather and incoming detail continue to update.

In low orbit the viewer starts loading the destination while the camera turns toward Earth. It samples the camera’s view of the curved surface and gives extra weight to distant terrain that occupies a narrow strip near the horizon. Blue Marble keeps colors consistent across the view and Sentinel-2 adds local contrast. Up to seven samples along the viewing direction preserve detail across the slope. During close globe zooms, the viewer requests the destination while the camera moves. Regional imagery stays underneath finer land tiles as they arrive. After reaching a safe distance above the terrain and clouds, the camera narrows its field of view for another fivefold magnification.

The land layer streams 256-pixel JPEGs directly from the EOX WGS84 tile pyramid, down to about 9.6 m per pixel at the equator. The last zoom steps magnify the available imagery. The imagery is a 2016 mosaic. Where bright, cloud-like patches in the mosaic disagree with darker lowland in Blue Marble, the viewer blends in that independent map. This reduces static cloud remnants, with some loss of detail in those patches.

Desktop GPUs supporting 8,192-pixel textures with sufficient system memory can keep 160 large imagery tiles and 320 smaller land tiles resident, about 320 MiB including mipmaps. Compact screens use up to 48 large tiles and 64 land tiles. Spare capacity goes toward the projected ground track, about 18 seconds ahead in live mode and 75 simulated seconds ahead during time-lapse. The renderer reuses the spacecraft shadow map until the lighting or model pose changes enough to affect it.

**Imagery delivery** defaults to `direct` for online sessions, including the home network. Both maps request native Sentinel-2 land tiles from EOX and Blue Marble, night lights and regional cloud detail from NASA GIBS. The providers see the viewer’s IP address and requested map areas. Requests omit credentials and the referring URL. A site with a custom Content Security Policy must allow both `https://tiles.maps.eox.at` and `https://gibs.earthdata.nasa.gov` in `connect-src` and `blob:` in `img-src`. Global weather processing, bundled terrain and base maps stay on the application server.

The browser shares in-flight requests between views and uses its normal HTTP cache according to provider headers. Tiles marked `no-store` must be fetched again after leaving the active view. Visible tiles take priority over predicted camera and ground-track positions. A moving 2D map also looks up to half a screen ahead. Data Saver and reported 2G connections disable speculative downloads. The overview remains visible during failures. Direct mode disables the server tile routes and never silently switches to proxy delivery.

For a shared LAN cache or restricted networks, set `ORBIT_IMAGERY=proxy` in the server environment and restart. In PowerShell, run `$env:ORBIT_IMAGERY='proxy'` before the normal start command. The proxy keeps up to 128 MiB of compressed tiles in memory and saves static tiles on disk for offline reuse. Starting with `--offline` always uses local assets and the server cache. Direct browsing does not populate that cache. Set `ORBIT_IMAGERY=direct` to switch back online.

Run `node --test tests/earth-tiles.test.mjs` for request scheduling and addressing, then `node tests/earth-tiles.browser.mjs` for a guarded cross-origin cache, pixel comparison, map export and GPU upload check using local fixtures.

The chart sleeps between draws and stops when the orbit view covers it. Both views pause drawing in a hidden tab and resume on the current clock. Desktop 3D views request the high-performance graphics adapter. City lights, ocean masks and cloud coverage each use one texture channel. The renderer releases reference maps once live weather takes over. The globe masks the sky behind it, and clear areas skip cloud shading.

### Attitude and solar tracking

### Spacecraft pointing and slew limits

In the orbit builder choose **Attitude** and expand **Spacecraft slew limits**. On an existing spacecraft use **Properties → Attitude**. A coast or finite burn can override the base profile. **Auto** in flight honors the saved settings. A manual flight override is a visualization choice only. Saved projects without limits keep instantaneous analysis commands.

| Profile key | Body +Z | Body +X |
| --- | --- | --- |
| `lvlh` | Geocentric nadir | Horizontal inertial velocity |
| `ecf` | Geocentric nadir | Horizontal Earth-relative velocity |
| `geodetic` | Inward WGS84 normal | Horizontal Earth-relative velocity |
| `velocity` | Nadir projected perpendicular to velocity | Inertial velocity |
| `vnc` | Velocity crossed with orbit normal | Inertial velocity |
| `ric` | Orbit normal | Radial outward |
| `normal` | Orbit normal | Along track |
| `zenith` | Radial outward | Along track |
| `yaw` | Geocentric nadir | Projected Sun direction |
| `solar`, `antisolar` | Toward or away from the Sun | Projected along track |
| `inertial` | LVLH at entry, held in inertial space | Same hold |
| `j2000` | J2000 +Z | J2000 +X |

The reference axis is projected perpendicular to +Z. Near a singular constraint, such as a stationary ground track at GEO, the solver falls back to orbital axes. Earth-relative velocity uses nominal Earth rotation. The [STK attitude profile definitions](https://help.agi.com/stk/Content/stk/referenceframesvehicle.htm) describe similar conventions. Check the axis table when transferring a model.

- Vehicle scripts accept `attitude`, `busRateDegS`, `busAcceleration` in degrees per second squared, `busStepSeconds` and optional `busEpoch` in UTC milliseconds. The bus initializes at rest on its first command. Before initialization, the nominal profile applies. The Workbench exposes Mission pointing, Mission roll reference, Bus angular speed and Bus pointing error. Angular error includes roll.
- In **Insert child → Mount and tracking**, choose **Mission pointing** (`command: '@mission'`) to follow the spacecraft. Give a gimbal a nonzero travel angle to steer toward the access reference. A rigid mount has zero travel. Set `rateDegS`, `acceleration`, `stepSeconds` and `limitFrame` (`body` or `inertial`). The realized axes drive beam rendering, gain, access and coverage. The mount rate and error are reportable. A recorded or shared body history can also drive a limited mount.
- In **RF antenna → Mount and pointing**, choose Local or Realized spacecraft bus (`mountFrame` of `local` or `bus`). Select **Track link partner** or import a mount history. Set the same two motion limits and step, and optionally `slewEpoch` in UTC milliseconds. The linked pattern and RF budget use the resulting orientation. Each link simulates a separate drive history. A shared rigid LVLH installation must stay fixed. Electronic beam steering remains separate from physical motion.
- Zero disables either limit. The fixed-step quaternion controller limits total angular speed and angular acceleration. Use a step shorter than the fastest change in command, then halve it to check convergence. Random access reuses checkpoints. A first seek far from initialization may require many integration steps. This is a kinematic model. It does not simulate individual joint torques, backlash, wheel saturation or contention between links. Use spacecraft systems analysis for separate torque and momentum studies. Gimbal travel clips the command and a braking drive can overshoot.

**Inspect a model from every side** · With the flight clock paused, open **Vectors & geometry**, add axes in the model frame and drag around Hubble. The animation changes the camera angle while the telescope holds its pose.

[![Camera circling a paused Hubble model with its three colored axes above Earth](docs/screenshots/hubble-axes.gif)](docs/screenshots/hubble-axes.gif)

**Auto · Mission attitude** uses the selected model’s nominal pointing behavior. The attitude menu describes it for each spacecraft. Try **24× time-lapse** on the ISS to see the wings turn relative to the station. The browser remembers manual choices. Select **Auto** to return to mission defaults.

- The [ISS](https://www.nasa.gov/wp-content/uploads/2018/04/iss-operating_an_outpost-tagged.pdf#page=202) keeps its local horizon attitude. Two rotary joints turn the outer trusses and eight bearings tilt the main wings independently. Zvezda uses a single axis. [Tiangong](https://en.ncsti.gov.cn/home/gridview/202406/t20240613_164639.html) uses two axes on its lab wings and one on the core arrays.
- The navigation constellations and common communications models, including Starlink, use a simplified yaw law. The payload stays Earth-facing while the body turns to bring the Sun perpendicular to the array shaft. Real missions have additional constraints, such as [Starlink brightness mitigation](https://starlink.com/public-files/BrightnessMitigationBestPracticesSatelliteOperators.pdf#page=7).
- Earth-observing spacecraft including [GOES-R](https://www.goes-r.gov/downloads/resources/documents/GOES-RSeriesDataBook.pdf#page=164), [Sentinel-1](https://www.esa.int/media/sentinel-1d-deployment-sequence), [PACE](https://pace.oceansciences.org/mission.htm) and [NISAR](https://www.jpl.nasa.gov/press-kits/nisar/quick-facts/) keep a local attitude. Each shaft turns to the angle that gives its cells the most light.
- [Hubble](https://science.nasa.gov/mission/hubble/observatory/design/pointing-control/) and [XMM-Newton](https://xmm-tools.cosmos.esa.int/external/xmm_user_support/documentation/uhb/celest.html) hold illustrative sky targets away from the Sun. Hubble has rotating wings. XMM’s wings stay fixed to its body. [GRAB-1](https://ntrs.nasa.gov/api/citations/19720016327/downloads/19720016327.pdf#page=44) spins slowly with its cells fixed to the shell. The spin rate is illustrative.

**LVLH** holds the body relative to the local vertical and horizontal. **Sun pointing** orients the body relative to the Sun. **Inertial hold** preserves the current pose relative to the stars. All three overrides leave articulated arrays tracking. The chase camera moves independently. Reduced motion disables its automatic arc and softens lightning pulses.

The 34 articulated models use the same Sun vector as the lighting. The drives keep tracking through eclipse, hold their last angle under axial sunlight and limit turn speed during transitions. The GLBs store the pivot locations, axes and cell normals. GOES-R uses its original brace hierarchy. Other models stay rigid. TLEs provide orbital elements only. The simulation approximates attitude, joint limits and mission behavior. It has no live pointing telemetry, maneuver schedules, collision planning or special eclipse modes.

The viewer selects from 71 local models using NORAD IDs, names, object types and mission data. The [NASA ISS model](https://science.nasa.gov/resource/international-space-station-3d-model/) uses compressed geometry and repacked textures. Its center of rotation is on the truss above Destiny. The station configuration and docked vehicles reflect the model's vintage. The [GOES-R model](https://science.nasa.gov/mission/goes-spacecraft-3d-model/) also comes from NASA. Another 68 assets are from [Space Radar](https://models.spaceradar.ai/) under the [MIT license](public/orbit-assets/starlink-license.txt). Their file names correspond to the model IDs in the Space Radar library.

**GRAB-1** uses the supplied V4 flight reconstruction for NORAD 46. Search for GRAB-1, SOLRAD 1 or GREB in the sky list, or use the direct flight at any time. The polished shell reflects an approximation of the Earth, cloud and city-light maps already loaded by the viewer. The reconstruction depicts the exterior with some inferred details.

The [web model](public/orbit-assets/grab-1.glb) uses Meshopt compression and loads on demand. It preserves all 19 materials with 65,772 triangles and a 620,392-byte download. To reproduce it from the supplied flight GLB, use gltfpack 1.3 with the following options.

```sh
gltfpack -i GRAB-1-v4-flight.glb -o public/orbit-assets/grab-1.glb -km -cc -gn 28 -vp 16 -vn 10 -si 0.28 -se 0.0008 -sp
```

The flight controls show the model source and mark stand-ins as **Representative model**. Family models simplify specific hardware variants. Starlink generation is inferred from the catalog name. The camera fits each vehicle to the screen, so apparent size varies independently of physical scale. The pose is simulated. Position, altitude, speed and ground track come from the selected object's SGP4 state. Only the requested model loads, and the viewer retains up to three recently visited models.

Sunrise and sunset follow the Sun’s position relative to the orbit and Earth’s curved horizon. The renderer estimates cloud relief from the observed coverage and adds fine texture below the imagery’s resolution. Atmospheric scattering, airglow, reflections and spacecraft fill lighting are visual approximations.

**Night airglow** is computed locally in the 3D viewer. From low Earth orbit, look along the night horizon to see the longest path through the emitting layers. The model centers hydroxyl, sodium and green oxygen near 87, 91 and 96 km, with a much broader red oxygen layer around 250 km. Blue sunlight fades as the atmosphere enters Earth's shadow. The glow varies with viewing angle, solar illumination, exposure and traveling waves driven by the simulation clock. Rewinding reproduces the same pattern. These are representative quiet-night conditions. The model cannot predict actual wave positions, calibrated brightness or auroral activity. See [NASA's view from the ISS](https://science.nasa.gov/earth/earth-observatory/airglow-over-the-indian-ocean-147367/) and [waves in airglow](https://science.nasa.gov/earth/earth-observatory/waves-in-airglow-79817/).

**Northern and southern lights** are simulated locally. Open the weather readout on the 3D globe, select Off, Quiet, Moderate or Storm, and use either hemisphere shortcut to center the oval at magnetic midnight. A shortcut turns the effect back on at Moderate if necessary. Polar summer can obscure one oval completely. Use the opposite hemisphere or a different scenario date. The same display setting applies in flight.

The renderer uses the [2025 centered dipole from IGRF-14](https://wdc.kugi.kyoto-u.ac.jp/poles/polesexp.html) and solar direction to place the ovals. It follows the field lines through luminous sheets between about 88 and 370 km. Most samples resolve the thin lower edge and green oxygen emission. The upper red glow varies more gradually. A 64 KiB noise texture drives irregular, drifting patches at several scales. The hemispheres share broad activity regions with different fine structure. Arcs can split and fade, with softer patches on the dawn side. Rewinding the simulation reproduces the same display. See [NOAA on auroral forms](https://www.spaceweather.gov/phenomena/aurora) and [NASA's orbital observations](https://science.nasa.gov/earth/earth-observatory/a-colorful-aurora-paints-the-night-sky-153463/). Activity and brightness are illustrative. The renderer does not ingest space weather data or predict actual auroras.

The browser builds a 674 KiB lookup texture once per Earth renderer. It stores the integrated emission for each layer along grazing sight lines, including averages over wider pixels to keep thin bands stable when zoomed out. Run `node --test tests/orbit-lighting.test.mjs` for numerical checks and `node tests/nightglow.browser.mjs` for offline WebGL renders in `.orbital-cache/nightglow`.

**Cloud depth** uses three samples through the moving weather field, centered about 3.2, 7 and 10.8 km above the ellipsoid. At an oblique angle each sample sees a different part of the cloud. The upper part of a dense system can obscure the lower part. The renderer fades to a single sample when the separation would be too small to see, near the extreme horizon or when frame times rise. Regional imagery and fine detail are evaluated once per ray. Cloud heights and optical thickness are estimates derived from the coverage image. The 2D map continues to show the horizontal coverage.

**Cloud shadows** are on by default in 3D Earth, satellite flight and the close-up launch sites. Open the weather readout to toggle them or choose [Find cloud shadows](https://www.nebulaspacesystems.com/?view=earth&clouds=shadows) to frame a sunlit cloud edge. The renderer traces sunlight through the same moving cloud volume, attenuates the direct beam and ocean glint, and keeps skylight and night lights separate. The Sun’s apparent size softens the shadow edges. Local site models and vegetation share a small shadow texture generated from the same weather.

The Sun’s calculated position sets the moving day–night boundary. The terrain uses NASA Blue Marble with close-range Sentinel-2 imagery from EOxCloudless by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016, CC BY 4.0). Black Marble provides night lights. Fine imagery loads on demand and is cached locally. Natural Earth supplies borders and Solar System Scope supplies the water mask. [EOxCloudless](https://cloudless.eox.at/) · [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) · [Solar System Scope](https://cloud.solarsystemscope.com/textures/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

The globe and ground-track map share timestamped observations. The browser combines GOES East, GOES West and Himawari thermal infrared tiles from [NASA GIBS](https://worldview.earthdata.nasa.gov/?l=GOES-East_ABI_Band13_Clean_Infrared) with modified [EUMETSAT Meteosat](https://view.eumetsat.int/) infrared imagery and cloud classifications over Europe, Africa and the Indian Ocean. Daytime imagery adds local detail. The server checks for new scans about every five minutes while flights are open. The host decodes and compresses sensor inputs. Each viewing device builds a 7,200 × 3,600 texture or a smaller one appropriate for its graphics hardware. A fresh set of five regional scans took about 15 MB compressed in a local test. Matching previous frames can add a similar amount on first load. Browsers reuse immutable scan URLs. Each regional scan must pass time and image checks before it replaces the previous one.

Select the **cloud readout** on the globe or in flight to see the UTC observation time per region. **Estimate now** advances cloud positions from those times at real speed. At 24× or 360× this becomes **Follow time-lapse**. The clouds, their shadows and the ground-track map follow the simulation speed. In **3D Earth**, **Find moving clouds** switches the camera to ECEF and zooms in on a sunlit cloud system with measured motion. [Try it at 360×](https://www.nebulaspacesystems.com/?view=earth&frame=ecef&rate=360&clouds=1).

**Simulated drift** shows motion inferred from the latest scans. Clouds and shadows follow the same measured flow in steps of up to one simulated hour. Each three-hour pass blends into the next over its final 20 simulated minutes. This illustrates transport and cannot predict cloud formation, dissipation or future weather. Calm areas and regions without reliable motion estimates can stay nearly still. **Live** restores the current estimate. Scan ages and lightning always use real time. **Latest scans** shows the original positions. **Loop scan → now** independently compresses each region's estimated drift into 18 seconds and holds the result for two seconds.

The server caches current and previous sensor samples per region. A dedicated browser worker estimates opacity, stitches regional imagery, matches cloud patterns between scans 5–30 minutes apart, checks whether nearby motion agrees and blends the results on a one-degree grid. The renderer traces a path back through the velocity field to find the source of each cloud pixel. It uses each region's scan age, capped at one hour. The same field drives the shadows, regional texture and 2D map. The map caches small changes in displacement to reduce CPU work. The estimate cannot predict cloud formation or dissipation. Low-confidence areas move less or stay at their observed positions.

A failed refresh keeps the last usable data. An image with observations at least an hour old is marked cached. Partial coverage and the bundled reference layer are labeled separately. If there is no usable scan pair, the viewer shows the last observation without drift.

The browser blends the geostationary scans into [NASA Aqua AIRS daily total cloud fraction](https://worldview.earthdata.nasa.gov/?p=arctic&l=AIRS_L2_Total_Cloud_Fraction_Polar) between 60° and 68° in each hemisphere. Open the weather panel for the observation dates and area covered by the inputs, including clear skies. The polar composites can combine observations from today and yesterday UTC. Individual passes can be hours apart, so the polar layer stays fixed during time-lapse. Gaps do not indicate clear weather. Cloud fraction is a visual opacity estimate. Low clouds, cold ground and snow can be difficult to distinguish.

### Lightning

Flashes are easiest to see at night. Reflected sunlight can overwhelm the visible glow of lightning even when the narrow-band sensor detects a flash. The viewer estimates contrast from the Sun elevation at the flash and its reported optical energy. At midday a flash can be invisible. The brightness is an artistic approximation. See [NOAA’s GLM algorithm description, section 2.2.1](https://www.star.nesdis.noaa.gov/goesr/documents/ATBDs/Baseline/ATBD_GOES-R_GLM_v3.0_Jul2012.pdf#page=12).

Blue-white glows show recent flashes measured by [NOAA's Geostationary Lightning Mappers](https://www.ncei.noaa.gov/metadata/geoportal/rest/metadata/item/gov.noaa.ncdc%3AC01527/html). GOES-19 and GOES-18 cover the Americas and adjacent oceans. The feed includes lightning within clouds and between clouds and the ground. Each glow marks the reported center of a flash at an illustrative 11 km altitude. Its brightness, extent and fade use measured optical energy, area and duration. Cloud imagery updates more slowly than lightning, so flashes can appear over areas where the older cloud map shows clear skies.

While the layer is active the server reads 20-second GLM-L2-LCFA files from [NOAA Open Data on AWS](https://registry.opendata.aws/noaa-goes/) and shares sensor columns across viewers. A browser worker calibrates them, checks quality flags and matches overlapping observations. The 75-second delay allows for publication and transfer. Playback follows the observation clock even when orbit time runs at 24×. Open the flight controls to see observation time in UTC, check which satellite feeds are available or switch off flashes. When coverage lapses the display reports the gap and stops drawing expired flashes.

Run `node --test tests/*.test.mjs` offline to check WASM and JavaScript agreement, catalog swaps, slow-orbit interpolation, worker buffer reuse, horizon crossings, trail caching, transparent night tiles, tile fades, flash decoding, overlap handling, failover, globe coordinates, model files, spacecraft matching, GOES-R geometry batches, attitude, array angles across a full orbit, Earthshine, camera framing and manual control.

Run `node tests/workbench.browser.mjs`, `node tests/workspace.browser.mjs`, `node tests/mission.browser.mjs`, `node tests/design.browser.mjs` and `node tests/studies.browser.mjs` to exercise the globe, saved scenarios, time controls, custom trajectories, coverage and reproduction with isolated browser storage. The additional `scenarios`, `world-map`, `region-map` and `flight-trajectory` browser tests cover storage, map interaction and time bounds.

Run `node tests/cloud-shadows.browser.mjs` to check daytime shadow projection and nighttime light transmission through controlled cloud layers at different viewing angles. It uses a local Chrome or Edge installation and accepts a custom executable through `CHROME_PATH`.

## Filter and style the plot

- **Filters** combines name or NORAD ID, object type, orbit, catalog owner, published mission, lighting, and minimum elevation. The count shows how many objects match above the horizon.
- **Color & size** can color by sunlight, relative speed, approach or recession, catalog owner, published mission, or object type. Size can encode relative speed, distance, or elevation. The legend and selected object readouts update with the display. Settings are saved in the current browser.
- Relative speed measures motion in the rotating Earth-fixed frame. Range rate measures change in distance from the observer. A negative value means approaching and a positive value means receding.
- Country or organization and object type come from CelesTrak SATCAT. The published mission group comes from Jonathan McDowell’s GCAT payload catalogs, joined by NORAD ID. Purpose filters match any listed group. Purpose colors use the selected group when a purpose filter is active and the primary group otherwise. Missing or uncertain labels appear as **Unknown**. [CelesTrak SATCAT](https://celestrak.org/satcat/) · [GCAT payload categories](https://planet4589.org/space/gcat/web/cat/pcols.html)

Run `npm run refresh-labels` after the source catalogs publish an update, then restart the display to load the new labels. The orbital sources continue to refresh on their own schedule.

## View it on your home network

The optional Windows validation scripts read the private host IPv4 address from `lan.local.txt` in the project root. This file stays local.

Stop the running instance, then run `npm run lan -- <LAN-IP>` from this folder, substituting the host computer’s current private IPv4 address. On a device on that subnet, open the **Home network** URL printed by the server. The computer hosting the display needs to stay awake with the server running. The localhost address still works on the host computer.

LAN mode serves the display and its live updates. Orbital element uploads use the localhost listener. If Windows Firewall blocks the site, an administrator can allow inbound TCP port 4173 for Node.js on the host address, restricted to the home subnet and network interface. [Windows Firewall rules](https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/windows-firewall/rules)

## Orbital data

The server keeps a broad Space-Track catalog from the Above Us public mirror and overlays the CelesTrak Active feed by most recent element epoch. The bundled snapshots are dated December 1 and December 13, 2026, respectively. Older positions are drawn dimly, and the source dates appear below the chart. The full snapshot covers publicly shared GP records available through that mirror. [Above Us catalog API](https://aboveus.space/en/api/) · [CelesTrak current GP data](https://celestrak.org/NORAD/elements/)

The server checks publication metadata hourly and fetches new snapshots automatically. It keeps the last usable catalogs through outages. Open displays receive a server-sent event when data changes and propagate current positions locally with SGP4. Updates use OMM to cover six-digit and larger catalog numbers. The push endpoint also accepts traditional two- and three-line TLE files, including Alpha-5 identifiers. [CelesTrak usage policy](https://celestrak.org/usage-policy.php) · [CelesTrak GP formats](https://celestrak.org/NORAD/documentation/gp-data-formats.php) · [satellite.js](https://github.com/shashwatak/satellite-js)

### Receive pushed orbital updates

Set `ORBIT_PUSH_TOKEN` to a secret token in the server environment before starting it. From the publishing process, send TLE text, OMM CSV or a JSON OMM array to `POST /api/elements`. A successful request returns `202` and updates connected displays. A pushed record with an older epoch cannot displace a newer record for the same object. The endpoint is disabled until a token is configured. The server binds to loopback by default.

The host checks the input fields, dates and TLE checksums. A `202` response acknowledges feed ingestion. Each browser's catalog worker runs SGP4 at the element epoch before using an update. If a pushed orbit fails that check, the display retains an available previous or public record, or skips the object if neither is available. The feed status shows how many pushed records the browser ignored.

```powershell
curl.exe -X POST http://127.0.0.1:4173/api/elements `
  -H "Authorization: Bearer $env:ORBIT_PUSH_TOKEN" `
  -H "Content-Type: text/plain" `
  --data-binary '@latest.tle'
```

## Film

Select a title to **download the 1080p MP4**, then open it in a browser or video player. You can also [browse all film downloads](https://github.com/nsspencer/nebula-space-systems/releases/tag/orbital-field-films-v1).

| Film | Length | What to look for |
| --- | ---: | --- |
| [Himalayas and Andes](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/iss-relief.mp4) | 12 s | Terrain from the ISS at 24× on December 14, 2026. |
| [ISS sunrise](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/iss-atmosphere.mp4) | 15 s | Ocean reflections, cloud depth and exposure as the station crosses into sunlight at 24× on December 14, 2026. |
| [Light and Motion](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/orbital-light-and-motion-sunlight.mp4) | 23 s | Sunrise with the ISS, clouds under GRAB-1 and dusk with Tiangong at 24× on December 13, 2026. |
| [Earthshine and ocean glint](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/orbital-earthshine.mp4) | 21 s | Follow the ISS, Starlink and Tiangong at 24×. A manual orbit around Hubble frames the glint over the Pacific. |
| [ISS solar tracking](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/solar-tracking.mp4) | 14 s | About 22 minutes of solar array motion at 96×. |
| [GRAB-1 in orbit](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/grab-1-sunlight.mp4) | 14 s | A full look around the model during a daylight pass. |
| [ISS flyaround](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/iss-orbit.mp4) | 25 s | One turn around the ISS, then shorter arcs around Hubble and Tiangong in daylight. |
| [Lightning and attitude control](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/orbital-lightning.mp4) | 14 s | NOAA lightning over replayed Starlink passes, followed by a switch from LVLH to Sun pointing and back. The lightning and orbit clocks differ. |
| [Four passes in changing light](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/orbit-light.mp4) | 21 s | Starlink from dawn through night at 24×. |
| [Sky atlas](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/orbital-field.mp4) | 20 s | Eight simulated minutes using the live display’s SGP4 engine and renderer. [Download a still](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/orbital-field.png). |
| [Starlink ride-along](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/orbital-ride.mp4) | 13 s | From the sky atlas into orbit, through day and night, and back to the ground. |

These recordings use selected simulated passes and the catalog and weather imagery available at recording time. The two sky atlas recordings hide the original observer label and coordinates.

### Interactive comparisons

Download either HTML file and open it locally in a browser. Drag the divider to compare the two views.

- [Distant terrain](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/horizon-detail.html) shows the same ISS view with clouds and their shadows hidden to isolate surface detail.
- [City lights under clouds](https://github.com/nsspencer/nebula-space-systems/releases/download/orbital-field-films-v1/city-lights-through-clouds.html) uses the same GOES East scan over Northern Virginia and Washington, DC. Switch to the simulated layers to isolate the effect of cloud thickness.

### Record the sky atlas

Run `npm ci` with development dependencies, then `npm run render` to render again. The recorder uses an installed Chrome or Edge browser and FFmpeg from the project dependencies. Set `CHROME_PATH` if your browser is installed in a different location. Pass `-- --time=2026-12-13T15:55:00Z` to choose the opening time.

## License and attribution

The original Nebula Space Systems source code, including the browser app, MCP bridge, SDKs and hosting tools, is licensed under the [Apache License, Version 2.0](LICENSE).

Third-party code, fonts and scientific models retain their own licenses and notices. The code license does not cover imagery, textures, 3D assets, catalogs, input and reference datasets, or third-party material in screenshots, recordings or exports. Check each source’s terms before redistributing these materials. Keep the applicable credits and modification notices with your copies.

- The [Space Radar spacecraft models](https://models.spaceradar.ai/) carry the [MIT notice](public/orbit-assets/starlink-license.txt). NASA supplied the ISS and GOES-R models. The GRAB-1 reconstruction and textures are distributed with the supplier’s permission.
- The adapted [Solar System Scope water mask](https://cloud.solarsystemscope.com/textures/), [2016 EOxCloudless imagery](https://cloudless.eox.at/documentation/faq) and [GCAT launch site data](public/orbit-assets/spaceports/README.txt) use [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [source inventory](public/credits.html) describes changes, credits and other providers.
- Keep upstream notices, including the [LuPNT validation license](validation/inputs/LuPNT-LICENSE.txt). The [release review](hosting/PUBLIC-RELEASE.md) tracks unresolved questions about catalog enrichment and numerical tables.

### Archived imagery

The default public build omits these [archived textures](public/orbit-assets). Local and disconnected builds can use the coverage maps and weather mosaic as fallbacks.

| Files | Source and changes |
| --- | --- |
| `earth-cloud-coverage.jpg`, `earth-cloud-coverage-mobile.jpg` | Resampled and encoded from the [NASA Blue Marble (2002)](https://science.nasa.gov/earth/earth-observatory/the-blue-marble-true-color-global-imagery-at-1km-resolution/) [8K cloud map (TIFF)](https://eoimages.gsfc.nasa.gov/images/imagerecords/57000/57747/cloud_combined_8192.tif), imagery by Reto Stöckli with enhancements by Robert Simmon. |
| `earth-weather-reference.png` | Reduced mosaic of 35 NASA GIBS tiles. Modified [CIRA/NOAA GOES East and West GeoColor](https://star.nesdis.noaa.gov/goes/conus_band.php?band=GEOCOLOR&length=24&sat=G18) from December 12, 2026 and [Japan Meteorological Agency Himawari AHI band 3](https://www.data.jma.go.jp/mscweb/en/general/note.html) from December 13, 2026. [Acquisition times and layers](public/orbit-imagery.mjs). |
| `earth-clouds.jpg`, `earth-clouds-hd.jpg` | Resized and re-encoded from [Solar System Scope Earth Clouds](https://cloud.solarsystemscope.com/textures/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). |
| `earth-night.jpg` | Legacy night texture. The closest source match is [NASA Earth Observatory Black Marble 2016](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/), Suomi NPP VIIRS, resized and re-encoded. Original processing records are unavailable. |
