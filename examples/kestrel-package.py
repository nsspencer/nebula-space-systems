"""Bundle the files downloaded by the two Kestrel browser tests. No simulation here."""
from pathlib import Path
import csv
import json
import zipfile

root = Path(__file__).resolve().parents[1]
out = root / "output" / "Kestrel"


def csv_data(name):
    with (out / (name + ".csv")).open(encoding="utf-8-sig", newline="") as csv_file:
        return list(csv.DictReader(csv_file))


draws = csv_data("draws")
quality = [row for row in csv_data("quality") if "03:08:00.000" <= row["UTC"][11:] <= "03:12:00.000Z"]
cases = csv_data("array-designs")
data = {
    "trials": [[float(row["shortest_s"]) for row in draws if int(row["channels"]) == i] for i in (1, 2, 3)],
    "curves": [[round(float(v), 4) for v in list(row.values())[1:]] for row in quality],
    "widths": sorted([[round(float(r["value"]) * 1000), float(r["nominal_s"]), float(r["p05_s"])] for r in csv_data("bandwidth")]),
    "arrays": [list(map(float, list(r.values())[-5:])) for r in cases],
}
assert len(quality) == 481 and all(len(t) == 96 for t in data["trials"])
assert [sum(v >= 55 for v in t) for t in data["trials"]] == [0, 92, 92]
assert len(cases) == 12 and len(data["widths"]) == 6

html = r"""<!doctype html>
<html lang="en">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kestrel · RF calibration pass</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#e8f1f9;background:radial-gradient(ellipse 110% 520px at 85% -50px,#193b59,transparent),#071220;font:16px/1.48 system-ui,sans-serif}
main{margin:auto;max-width:1050px;padding:32px 5% 70px}a{color:#98e8df;text-decoration:none}a:hover{text-decoration:underline}
header,nav,.line,.bar,.links{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
nav{padding-bottom:19px;border-bottom:1px solid #374b5e}nav,small,label,output,th,.bar,.key,.links{font:13px/1.55 'IBM Plex Mono',Consolas,monospace}
small,nav span{color:#efca92;letter-spacing:.1em;text-transform:uppercase}h1,h2{font:normal 31px/1.15 Georgia,serif;margin:10px 0}
h1{font-size:clamp(37px,5vw,58px);margin:30px 0 6px}p{color:#b5c8da;margin:10px 0}header p{font-size:15px}
section{border-top:1px solid #32485d;padding:24px 0}header{padding-bottom:19px}
.main,button{border-radius:5px;background:#efca92;color:#091a2c;padding:10px 15px;font-weight:600}button{cursor:pointer;padding:5px 10px;border:1px solid #4c687e;background:transparent;color:#daf1ff}
.chart{display:block;width:100%;margin-top:18px}svg text{font:13px monospace;fill:#acc6dc}
.key{display:flex;gap:20px;flex-wrap:wrap}.key span:before{content:'● ';color:var(--tone)}
input{accent-color:#8de0d7;flex:1;min-width:110px;cursor:pointer}label{margin:16px 0;display:flex;align-items:center;gap:13px;flex-wrap:wrap}output{color:#ffce89}
.bar{display:grid;grid-template-columns:87px 1fr 126px;gap:12px;line-height:2.15}.bar b{text-align:right;font-weight:400}
.track{background:#203448;height:10px;border-radius:2px}.fill{display:block;height:100%;background:#81d5d6;border-radius:2px}.bar:nth-child(2) i{background:#f1c789}
.two{display:grid;grid-template-columns:1fr 1fr;gap:36px}.two h2{font-size:26px}
table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
td,th{text-align:right;padding:7px 5px;border-bottom:1px solid #24394d}td:first-child,th:first-child{text-align:left}th{color:#9fc3d8}
td.best{color:#ffce89;font-weight:600}.note{font-size:14px}.links{margin-top:14px;justify-content:start;gap:20px}
@media(max-width:720px){main{padding:18px 5%}.two{display:block}.bar{grid-template-columns:75px 1fr 108px;gap:6px;font-size:12px}
.chart text{font-size:20px}.chart{min-height:130px}.key{gap:9px}label{gap:8px}}
@media print{body{background:white;color:black}nav,a,button{display:none}p,small,th,label,output{color:#27455b}section{break-inside:avoid}.track,.fill,td{print-color-adjust:exact}}
</style>
<main>
<nav><span>Nebula Space Systems &nbsp; / &nbsp; RF studies</span><a href="/kestrel.zip" download>Download all data ↓</a></nav>
<header><div><h1>Kestrel</h1><p>15 Sep 2026 &nbsp; · &nbsp; 03:00–03:20 UTC &nbsp; · &nbsp; 600 km, 97.8°</p></div>
<a href="/?studio=kestrel" class="main">Open scenario ↗</a></header>
<section>
<small>Receiver capacity &nbsp; / &nbsp; 96 paired trials</small>
<h2>How many channels are enough?</h2>
<p>Three simulated S-band calibration beacons share one orbital receiver. A trial passes when every beacon reaches the required lock duration. Adjust the requirement to rescore the saved draws.</p>
<label for="limit">Minimum lock per beacon <input type="range" min="0" max="70" step="0.5" value="55" id="limit"><output for="limit" id="value"></output><button id="reset" type="button">Reset</button></label>
<div id="results" aria-live="polite"></div>
<p class="note">At the original 55 s requirement, two and three channels each passed 92 of 96 trials. The 95% Wilson interval for each is 89.8–98.4%. The extra channel gained 0.35 s on Mirage in the nominal pass.</p>
<div class="links"><a href="/?studio=kestrel&amp;result=channels">Run paired study ↗</a></div>
</section>
<section>
<small>Signal quality &nbsp; / &nbsp; 03:08–03:12 UTC</small>
<h2>Overlapping passes</h2>
<p>In-band C/(N+I), in dB. The peaks arrive at different times. The shaded intervals above 5 dB indicate when each path clears the signal-quality threshold. Channel acquisition and retuning consume part of that time.</p>
<div class="key"><span style="--tone:#fac989">Spinifex</span><span style="--tone:#81e4dc">Mirage</span><span style="--tone:#9faffe">Wattle</span></div>
<svg role="img" aria-label="C over noise plus interference in dB by UTC, with a 5 dB threshold" class="chart" viewBox="0 0 840 272" id="quality"></svg>
<table><thead><tr><th>Beacon</th><th>RF available</th><th>Locked · 2 channels</th></tr></thead>
<tbody><tr><td>Spinifex</td><td>59.238 s</td><td>58.588 s</td></tr>
<tr><td>Mirage</td><td>64.050 s</td><td>63.050 s</td></tr>
<tr><td>Wattle</td><td>59.425 s</td><td>58.775 s</td></tr></tbody></table>
<p class="note">The Spinifex coverage grid has 1,681 sample locations. Of these, 372 reached 55 seconds of RF availability before receiver allocation. The reference location matches the timeline at 59.238 seconds.</p>
<div class="links"><a href="/?studio=kestrel&amp;result=quality">Open signal history ↗</a><a href="/?studio=kestrel&amp;result=coverage">Compute coverage ↗</a></div>
</section>
<div class="two">
<section><small>Array trade</small><h2>Shortest available path</h2>
<p class="note">Each cell shows the shortest qualified duration in seconds across three paths. Five of the twelve arrays cleared 55 s on every path, before scheduling.</p>
<table><thead><tr><th>X / Y</th><th>3</th><th>4</th><th>5</th></tr></thead><tbody id="arrays"></tbody></table>
<p class="note">The 3 × 5 array led this pass. The saved receiver study uses the original 4 × 5 configuration.</p>
<div class="links"><a href="/?studio=kestrel&amp;result=array">Compare array designs ↗</a></div></section>
<section><small>Filter trade</small><h2>Spinifex reception</h2>
<p class="note">Single-link durations sampled at 0.5 s. The last column is the fifth percentile across the 96 signal and noise trials.</p>
<table><thead><tr><th>Width</th><th>Nominal</th><th>5th percentile</th></tr></thead><tbody id="widths"></tbody></table>
<p class="note">The 90 and 120 kHz cases tied on nominal duration. This sweep only assesses one path.</p></section>
</div>
<section><small>Scope &amp; exports</small><p class="note">All beacons, observations and weather inputs are synthetic. Results describe this pass and these assumptions. For other configurations, open Studio and choose <b>Analysis</b>. Use <b>File → Export data</b> for time histories and applied properties. Select <b>Export…</b> beside a report for column, format and plot options.</p></section>
</main>
<script>
const data=__DATA__;
const $=id=>document.getElementById(id);
if(location.protocol==='file:')for(const a of document.links){
  if(a.hasAttribute('download')){a.href='Kestrel.json';a.textContent='Scenario JSON ↓';}
  else a.href='http://127.0.0.1:4173'+a.getAttribute('href');
}
function score(){
  const limit=+$('limit').value;
  $('value').value=limit.toFixed(1)+' s';
  $('results').innerHTML=data.trials.map((trial,i)=>{
    const n=trial.filter(x=>x>=limit).length,p=(100*n/trial.length).toFixed(1);
    return '<div class="bar"><span>'+(i+1)+' channel'+(i?'s':'')+'</span><div class="track"><i class="fill" style="width:'+p+'%"></i></div><b>'+n+'/96 · '+p+'%</b></div>';
  }).join('');
}
$('limit').oninput=score;
$('reset').onclick=()=>{$('limit').value=55;score()};score();
const x=i=>58+1.54*i,y=v=>86-3.18*v;
let svg='';
for(const db of [-40,-30,-20,-10,5,20]){
  svg+='<text text-anchor="end" x="48" y="'+(y(db)+5)+'">'+db+'</text><path d="M58 '+y(db)+'h740" stroke="'+(db===5?'#d9cbad':'#263d53')+'" stroke-dasharray="'+(db===5?'4 5':'none')+'"/>';
}
for(let i=0;i<=4;i++)svg+='<text text-anchor="middle" x="'+x(120*i)+'" y="260">03:'+String(8+i).padStart(2,'0')+'</text>';
['#fac989','#81e4dc','#9faffe'].forEach((color,j)=>{
 const points=data.curves.map((row,i)=>x(i).toFixed(2)+','+y(row[j]).toFixed(2));
 const above=points.filter((_,i)=>data.curves[i][j]>=5);
 svg+='<polygon points="'+above.join(' ')+'" fill="'+color+'" fill-opacity=".14"/><polyline points="'+points.join(' ')+'" stroke="'+color+'" stroke-width="2.5" fill="none"/>';
});
$('quality').innerHTML=svg;
for(const a of [3,4,5,6]){
 $('arrays').innerHTML+='<tr><td>'+a+'</td>'+[3,4,5].map(b=>{
  const s=Math.min(...data.arrays.find(r=>r[0]===a&&r[1]===b).slice(2));
  return '<td style="background:rgba(80,193,190,'+Math.max(0,(s-45)/75)+')" class="'+(s>=55?'best':'')+'">'+s.toFixed(2)+'</td>';
 }).join('')+'</tr>';
}
$('widths').innerHTML=data.widths.map(([w,nom,p05])=>'<tr><td>'+w+' kHz</td><td>'+nom.toFixed(1)+' s</td><td>'+p05.toFixed(3)+' s</td></tr>').join('');
</script>
</html>"""
(out / "index.html").write_text(html.replace("__DATA__", json.dumps(data, separators=(",", ":"))), encoding="utf-8")

files = """index.html README.md Kestrel.json equipment.html front-end.json path-properties.tsv events.tsv
independent-Mirage.csv independent-Spinifex.csv independent-Wattle.csv waterfall.csv quality.csv coverage.csv
receiver.json schedule.csv observations.csv tone.csv draws.csv channels.csv bandwidth.csv allocation.json
array-designs.csv array-plot.svg comparison.html feasible.json sensitivity.tsv link-history.json
joint-success.svg lock-percentiles.png""".split()
shots = """array-trade array bandwidth budget calibration channels coverage data-mobile history-export
history-setup links operations quality sites timeline waterfall""".split()
archive = out.with_suffix(".zip")
with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as bundle:
    for name in files:
        bundle.write(out / name, name)
    for name in shots:
        bundle.write(out / (name + ".jpg"), "screens/" + name + ".jpg")
    for name in ("RF-EXPORT.md", "STUDIO-EXPORT.md"):
        bundle.write(root / name, name)
with zipfile.ZipFile(archive) as check:
    assert check.testzip() is None
    print(len(check.namelist()), "files, verified", archive.stat().st_size, "bytes")
