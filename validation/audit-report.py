"""Build the portable product audit from local evidence and the prioritized work list."""
from pathlib import Path
import json,csv,html,base64
root=Path('output/Product-audit')
def read(name):return (root/name).read_text(encoding='utf8')
def h(s):return html.escape(str(s))
with (root/'backlog.csv').open(encoding='utf8') as f: rows=list(csv.reader(f))[1:]
assert len(rows)==30 and all(len(row)==11 for row in rows)
reports=[json.loads(p.read_text(encoding='utf8')) for p in sorted((root/'runs').glob('*.json'))]
assert len(reports)==21 and sum(v['status']==0 for v in reports)==19
assert '# pass 933' in read('test-log.txt')
cases=json.loads(read('missions.json'))
assert not cases['errors'] and not cases['submitted'] and len(cases['cases'])==3
assert all('0 contacts' in r['updated'] for r in cases['cases'])
def image(name,label):
    data=base64.b64encode((root/(name+'.jpg')).read_bytes()).decode()
    return f'<button class="capture" data-caption="{h(label)}"><img loading="lazy" alt="{h(label)}" src="data:image/jpeg;base64,{data}"><span>{h(label)} ↗</span></button>'
shots=[('engineering-new','24 h scenario, 4 h default'),('engineering-stations','Five example stations'),('engineering-checks','Verification for the example'),('transfer-result','Maneuver handoff rejected'),('relay-contacts','Continuous access at 10°'),('relay-edit','Edited to 89° before export'),('relay-high','No contact after recomputation'),('north-contacts','Arctic relay windows'),('date-line-check','50 cells across the dateline'),('imaging-map','Why daylight failed'),('imaging-trades','Camera and maneuver trade'),('imaging-convergence','Grid sensitivity')]
sources=[
('Model and navigation','Object browser, typed nodes, child instruments, references and dependencies. The tree is already a useful starting point.','A specialist study should reference the same objects throughout its lifecycle. Define explicit moving-platform scope.','stk/ObjectMap.htm','STK object types','01, 05, 28'),
('Access and terrain','Named access with endpoint minima, lighting, time domains and conditions. A trial can remove one constraint.','The standard dialog excludes terrain and refraction. Expose a shared effective constraint stack and station azimuth masks across analyses.','stk/fac-02.htm','Azimuth and elevation masks','02, 06'),
('Analysis Workbench','Graph components, formulas, vectors, events, routes, external series, linked coverage figures and templates.','Make specialist time series, validity domains, reference frames and spatial fields reusable wherever a quantity can be selected.','analysisWorkbench.htm','Four Workbench tools','05, 14'),
('Coverage and service','Definitions, figures of merit, simultaneous counts, access gaps, grids, area weighting and delivery.','Expand grid-point object semantics and attitude coverage. Preserve opportunity-to-delivery explanations and weighting across reports.','cov/fom-01.htm','Figures of merit','07, 16'),
('Reports and graphs','Custom channels, editable report domains, tables, plots, styles, CSV, JSON and linked views.','Share portable styles and units, revision, valid interval and query identity across all specialist reports.','stk/reportcustom.htm','Custom reports','03, 09'),
('Trajectory design','Keplerian and Cartesian entry, SGP4, J2/J3, advanced dynamics, maneuvers, event stops, targeting and repeats.','Astrogator is the relevant optional benchmark. Preserve the same command plan in engineering and extend targeting across arcs.','gator/mc-targeting.htm','Target sequences','04, 17'),
('Orbit accuracy','Advanced force settings, Earth orientation tables, precise orbit import, residuals, covariance and prediction replay.','Validate force-by-force against equivalent settings. Estimation against tracking data is a separate ODTK-class comparison.','training/STK_ODTK.htm','STK and ODTK roles','12, 18, 19'),
('Communications','Antenna paths, adaptive links, spectrum, interference, uncertainty, bandwidth, chains and station scheduling.','Compare equivalent terrain and propagation settings per hop. Formalize mounted equipment, timing and environment identity.','training/StartCommunications.htm','SATCOM and terrain','06, 20, 27'),
('Graphics','Live Earth, sky, orbit, ride-along, two-dimensional maps, camera tracking, bookmarks and linked windows.','A timeline of authored camera paths and broader detached outputs would improve design review. Retain the existing globe.','vo/vpathnew-manage.htm','Camera view paths','24, 25'),
('Automation','Versioned object commands, formula providers, measurement imports and local scripting.','Add controlled extension points for user-defined computations with typed dependencies. Preserve client-side isolation.','stk/constraints_plugins.htm','Constraint plugins','14, 23'),
('Central bodies','Earth-bound input checks, lunar display and third-body effects.','An editable lunar central body requires new surface, frame, force and analysis semantics. Make this a separate investment.','gator/ab-cb.htm','Central bodies','29'),
('Specialized instruments','Existing RF and optical models merit their own verification.','General radar workflows were not established by this review. Evaluate demand independently of the core product.','comm/CommRadar05-02.htm','Optional Radar module','30')]
matrix=''.join(f'<tr><td><b>{h(a)}</b><a href="https://help.agi.com/stk/Content/{u}">{h(t)} ↗</a></td><td>{h(b)}</td><td>{h(c)}</td><td>{idx}</td></tr>' for a,b,c,u,t,idx in sources)
work=''
for rank,p,area,size,basis,title,finding,change,test,code,deps in rows:
    work+=f'<details class="issue" data-tier="{p}" data-area="{h(area)}" data-rank="{rank}" data-size="{size}"><summary><span class="rank">{rank}</span><span class="{p} tag">{p}</span><b>{h(title)}</b><span class="topic">{h(area)} · {size}</span></summary><div class="info"><small>{h(basis)} evidence</small><p>{h(finding)}</p><small>Proposed change</small><p>{h(change)}</p><small>Acceptance test</small><p>{h(test)}</p><code>{h(code)}</code><p>Depends on ranks {deps}</p></div></details>'
runs=''.join(f'<tr><td>{h(x["name"])}</td><td class="{"warn" if x["status"] else "ok"}">{"Investigated" if x["status"] else "Passed"}</td><td>{x["elapsedMs"]/1000:.1f} s</td></tr>' for x in reports)
template=Path('validation/audit-layout.html').read_text(encoding='utf8')
for key,val in {'matrix':matrix,'board':work,'runs':runs,'photos':''.join(image(*x) for x in shots),'csv':base64.b64encode((root/'backlog.csv').read_bytes()).decode()}.items():
    assert '@@'+key+'@@' in template
    template=template.replace('@@'+key+'@@',val)
(root/'Orbital-Field-Audit.html').write_text(template,encoding='utf8')
