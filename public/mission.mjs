import { createScenario, validateScenario, saveScenario, listScenarios, openScenario, exportScenario, importScenario } from './scenarios.mjs';
import { trajectoryBounds } from './trajectory.mjs';
import { studyControls, exampleSurvey } from './studies.mjs';
import { coverageEditor } from './coverage-editor.mjs';
import {catalogProposal,pinProposal,liveContext,describeCapture} from './catalog-freeze.mjs';

const get = id => document.getElementById(id);
const utc = ms => new Date(ms).toISOString().slice(0, 19);
const utcInput = ms => new Date(ms).toISOString().slice(0,-1);
const readUTC = input => input.value ? Date.parse(input.value + 'Z') : NaN;
const clamp = (t, start, end) => Math.min(end, Math.max(start, Math.round(t)));

export function downloadJSON(json, name) {
  const link = document.createElement('a');
  link.download = (name.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 72) || 'mission') + '.json';
  link.href = URL.createObjectURL(new Blob([json], {type:'application/json'}));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function createMissions(api) {
  const modal = get('mission');
  const name = get('mission-name'), start = get('mission-start'), end = get('mission-end');
  const mask = get('mission-elevation'), consent = get('mission-private');
  const search = get('mission-search'), matches = get('mission-matches');
  let active, draft, focus, lastStudy, serial = 0;
  const say = text => { get('mission-status').textContent = text; };
  const studies=coverageEditor(studyControls(),say);
  const handle = fn => async event => {
    try { say(''); await fn(event); }
    catch (error) { say(error.message); }
  };
  const on = (id, fn, type = 'click') => get(id).addEventListener(type, handle(fn));
  function button(label, action, subtitle) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (subtitle) {
      const sub = document.createElement('small');
      sub.textContent = subtitle;
      b.append(sub);
    }
    b.addEventListener('click', handle(action));
    return b;
  }
  function row(container, title, detail, selected, choose, remove) {
    const item = document.createElement('div');
    item.className = 'project-item';
    const select = button(title, choose, detail);
    select.setAttribute('aria-pressed', String(selected));
    const drop = button('×', remove);
    drop.setAttribute('aria-label', 'Remove ' + title);
    item.append(select, drop);
    container.append(item);
    return item;
  }
  function render() {
    studies.scope(draft);
    const records = get('mission-records'), targets = get('mission-targets');
    records.replaceChildren();
    for (const record of draft.records) {
      const [id, label, epoch] = record;
      const info = (record[16] ? record[16].provider : 'NORAD ' + id) + ' · ' + utc(epoch).replace('T',' ') + ' UTC';
      const item = row(records, label, info, id === draft.selectedId, () => {
        draft.selectedId = id;
        focus = true;
        get('mission-camera').checked = false;
        render();
      }, () => {
        draft.records = draft.records.filter(r => r !== record);
        if (id === draft.selectedId) draft.selectedId = draft.records[0]?.[0] ?? null;
        render();
      });
      if (record[16]) {
        item.firstChild.style.borderLeft = '3px solid ' + record[16].color;
        item.insertBefore(button('Edit', () => design(record)), item.lastChild);
      }
    }
    if (!draft.records.length) records.textContent = 'Search the catalog to add your first satellite.';
    targets.replaceChildren();
    draft.targets.forEach((point, i) => {
      const info = point.latitude.toFixed(4) + '°, ' + point.longitude.toFixed(4) + '° · ' + (point.heightKm * 1000).toFixed(0) + ' m';
      const item = row(targets, point.label, info, i === draft.targetIndex, () => {
        draft.targetIndex = i;
        render();
      }, () => {
        draft.targets.splice(i, 1);
        if (draft.targetIndex > i) draft.targetIndex--;
        draft.targetIndex = Math.min(draft.targetIndex, draft.targets.length - 1);
        render();
      });
      item.insertBefore(button('Edit', () => editTarget(point, i)), item.lastChild);
    });
    if (!draft.targets.length) targets.textContent = 'No targets saved. The sky chart uses your local observer until you add one.';
    get('mission-refresh').disabled = !draft.records.some(record => !record[16]);
    const selected=api.record();
    get('mission-pin').disabled = !selected || !!selected[16] || draft.records.some(r => r[0] === selected[0]);
    get('mission-pin').title=selected&&!selected[16]?'Review elements for '+selected[1]+' before adding to this draft':'Select a live catalog object first';
    get('mission-save').textContent = draft.updatedAt ? 'Save & open' : 'Start scenario';
    get('mission-copy').hidden = !draft.updatedAt;
    get('mission-leave').hidden = !active;
    get('mission-return').hidden = !lastStudy;
  }
  function tab(points) {
    const panels = [['objects','fleet',false],['points','locations',true],['study','study-options','coverage']];
    for (const [button, panel, key] of panels) {
      get('mission-' + panel).hidden = points !== key;
      get('mission-' + button).setAttribute('aria-pressed', String(points === key));
    }
  }
  function detail(title) {
    get('mission-heading').textContent = title || 'Scenarios';
    get('mission-home').hidden = !!title;
    get('mission-detail').hidden = !title;
    get('mission-detail').replaceChildren();
    say('');
    return get('mission-detail');
  }
  function editTarget(point, index = -1) {
    const host = detail(index < 0 ? 'Add target' : 'Edit target');
    host.innerHTML = `<form id="mission-point-form">
      <label>Name<input name="label" maxlength="60" required></label>
      <div class="mission-dates">
        <label>Latitude · °<input type="number" name="latitude" min="-90" max="90" step="any" required></label>
        <label>Longitude · °<input type="number" name="longitude" min="-180" max="180" step="any" required></label>
      </div>
      <label>Height above ellipsoid · m<input type="number" name="height" min="-500" max="100000" step="any" required></label>
      <div class="mission-actions"><button type="submit" class="mission-primary">Use target</button><button type="button">Cancel</button></div>
    </form>`;
    const form = host.firstElementChild;
    for (const key of ['label','latitude','longitude']) form.elements[key].value = point[key];
    form.elements.height.value = (point.heightKm ?? 0) * 1000;
    form.querySelector('button[type=button]').onclick = () => detail();
    form.onsubmit = event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      if (!data.label.trim()) return say('Give the target a name.');
      draft.targetIndex = index < 0 ? draft.targets.length : index;
      draft.targets[draft.targetIndex] = { id:point.id, label:data.label.trim(), latitude:+data.latitude, longitude:+data.longitude, heightKm:+data.height/1000 };
      detail(); render();
    };
    form.elements.label.focus();
  }
  function pin(record) {
    if (!record) throw new Error('No elements are available for this object.');
    const i = draft.records.findIndex(row => row[0] === record[0]);
    if (i < 0) draft.records.push(record);
    else draft.records[i] = record;
    draft.selectedId = record[0];
    focus = true;
    get('mission-camera').checked = false;
    search.value = '';
    serial++;
    matches.replaceChildren();
    render();
  }
  async function design(record, site) {
    const project = readDraft();
    const { vehicleEditor } = await import('./design.mjs');
    const host = detail(record ? 'Edit spacecraft' : 'Design spacecraft');
    vehicleEditor(host, { record, project, site, say, cancel:() => detail(), onSave: vehicle => {
      const bounds = trajectoryBounds(vehicle);
      draft.time = Math.max(bounds.start, project.start);
      if (draft.camera?.view === 'sky') draft.camera = null;
      detail();
      pin(vehicle);
      say('Spacecraft ready. Save to open at ' + utc(draft.time).replace('T',' ') + ' UTC.');
    }});
    modal.scrollTop = 0;
  }
  function readDraft() {
    const from = readUTC(start), to = readUTC(end);
    if (!Number.isFinite(from + to)) throw new Error('Set both UTC times.');
    const camera = get('mission-camera').checked ? draft.camera ?? api.camera() : null;
    const time = draft.time < from || draft.time > to ? from : draft.time;
    return validateScenario({ ...draft, name:name.value, start:from, end:to, extended:to-from>604800000, time, camera, mask:Number(mask.value), ...studies.read() });
  }
  function load(project) {
    draft = structuredClone(project);
    focus = false;
    serial++;
    detail(); tab(false);
    name.value = draft.name;
    start.value = utcInput(draft.start);
    end.value = utcInput(draft.end);
    consent.checked = false;
    get('mission-camera').checked = !!draft.camera;
    mask.replaceChildren(...[...new Set([0,5,10,20,30,45,60,draft.mask])].sort((a,b) => a-b).map(n => new Option(n+'°', String(n))));
    mask.value = String(draft.mask);
    studies.load(draft);
    search.value = '';
    matches.replaceChildren();
    render();
  }
  function current(fresh = false) {
    const time = Math.round(api.timeNow()), record = api.record(), camera = api.camera();
    const designed=record?.[16]?record:null;
    const from = Math.floor(time / 1000) * 1000;
    if (fresh || !active) return createScenario({
      name: (record?.[1] || 'Orbit') + ' · ' + utc(from).slice(0,10), start:from, time:from,
      records:designed ? [designed] : [], selectedId:designed?.[0] ?? null, mask:api.elevation(),
      targets:[api.observer()], targetIndex:0, camera,
    });
    const project = structuredClone(active);
    if (designed && !project.records.some(r => r[0] === designed[0])) project.records.push(designed);
    project.selectedId = project.records.find(r=>r[0]===record?.[0])?.[0]??project.selectedId;
    project.time = clamp(time, project.start, project.end);
    project.mask = api.elevation();
    project.camera = camera;
    return project;
  }
  async function activate(project, focusObject = false) {
    const old = active;
    try {
      active = project;
      await api.apply(active, focusObject);
      get('project-name').textContent = active?.name || 'Live explorer';
      get('projects').title = active ? active.name + ' · Manage scenario' : 'Capture the current view or open a saved scenario';
      document.body.classList.toggle('in-project', !!active);
      modal.close();
      document.dispatchEvent(new Event('scenariochange'));
    } catch (error) {
      active = old;
      throw error;
    }
  }
  async function list() {
    const saved = get('mission-saved');
    saved.replaceChildren();
    try {
      const projects = await listScenarios();
      if (!projects.length) saved.textContent = 'No saved scenarios yet';
      for (const p of projects) {
        const b = button(p.name, async () => activate(await openScenario(p.id)), utc(p.start).slice(0,10) + ' · Open ↗');
        b.dataset.id = p.id;
        b.setAttribute('aria-pressed', String(active?.id === p.id));
        saved.append(b);
      }
    } catch (error) { saved.textContent = 'Browser storage unavailable. ' + error.message; }
  }
  function open() {
    if (!api.observer()) return;
    load(current());
    modal.showModal();
    void list();
  }
  async function commit(copy) {
    const data = readDraft();
    const stored = await saveScenario(data, {copy});
    await activate(stored, focus && !data.camera);
  }
  for (const trigger of document.querySelectorAll('[data-projects]')) trigger.addEventListener('click', open);
  on('mission-close', () => modal.close());
  on('mission-new', () => { load(current(true)); name.select(); });
  on('mission-example',async () => {
    load(await exampleSurvey());
    tab('coverage');
    say('Run Global access or switch the definition to North Atlantic trade to compare sensor angles.');
  });
  on('mission-save', () => commit(false));
  on('mission-copy', () => commit(true));
  on('mission-leave', () => activate(null));
  on('mission-objects', () => tab(false));
  on('mission-points', () => tab(true));
  on('mission-study', () => tab('coverage'));
  on('analysis-coverage', () => { open(); tab('coverage'); });
  async function report(run, resume = null, trade=false) {
    const project = run ? readDraft() : null;
    if(trade&&!project.coverageDefinitions.find(row=>row.id===project.activeCoverageId)?.sweep) throw new Error('Enter trade values separated by commas.');
    const { openStudies } = await import('./study-panel.mjs');
    openStudies({ project, resume, trade, downloadJSON,
      activateCase:project=>activate(project,true),
      loadInputs:project => { load(project); tab('coverage'); if(!modal.open)modal.showModal(); },
      preview:async (preview, report) => {
        const editing = resume?.editing ?? project;
        await activate(preview,true);
        lastStudy = { ...report, editing };
      },
    });
  }
  on('mission-return', () => {
    if (lastStudy.editing) { load(lastStudy.editing); tab('coverage'); }
    return report(false,lastStudy);
  });
  on('study-run', () => report(true));
  on('study-trade', () => report(true,null,true));
  on('mission-reports', () => report(false));
  async function review(id){
    if(!id)throw Error('Select a catalog satellite first.');
    const live=await api.proposal(id),p=readDraft();
    const proposal=catalogProposal(p,{...live,context:liveContext(api.liveWeather())},await import('/assets/satellite.mjs'));
    const host=detail(proposal.record[1]+' · '+proposal.state);
    const lines=describeCapture(proposal.evidence);
    for(const x of proposal.comparisons)lines.push(utc(x.time)+' UTC · '+(x.elapsedS/3600).toFixed(2)+' h from elements'+
      (x.delta?' · Δ '+x.delta.km.toFixed(3)+' km, '+x.delta.mps.toFixed(3)+' m/s':''));
    for(const msg of lines){const line=document.createElement('p');line.textContent=msg;host.append(line);}
    host.append(button('Pin to draft',()=>{
      draft=pinProposal(draft,proposal);detail();pin(proposal.record);
    }),button('Cancel',()=>detail()));
  }
  on('mission-pin', () => review(api.record()?.[0]));
  on('mission-design', () => design());
  on('site-mission', () => { open(); return design(null, api.site()); });
  on('mission-search', async () => {
    const request = ++serial;
    matches.replaceChildren();
    const query = search.value.trim();
    if (!query) return;
    const list = await api.find(query);
    if (request !== serial) return;
    if (!list.length) matches.textContent = 'No matching objects';
    for (const result of list.slice(0, 5)) matches.append(button(result.name,
      () => review(result.id), result.id + ' · ' + result.orbit + '  ＋'));
  }, 'input');
  on('mission-refresh', async () => {
    const base=readDraft(),changes=[],ctx=liveContext(api.liveWeather()),lib=await import('/assets/satellite.mjs');
    let missing = 0;
    for (let i = 0; i < draft.records.length; i++) {
      const row = draft.records[i];
      if (row[16]) continue;
      const data = await api.proposal(row[0]);
      if (!data.record) { missing++; continue; }
      if(data.record[2]>=row[2]){
        const proposal=catalogProposal(base,{...data,context:ctx},lib);
        if(proposal.state!=='unchanged')changes.push(proposal);
      }
    }
    if(!changes.length)return say('No newer elements. '+missing+' unavailable.');
    const host=detail('Review '+changes.length+' updates');
    for(const {record,evidence,comparisons} of changes){
      const line=document.createElement('p');
      const delta=comparisons.find(x=>x.time===base.time)?.delta;
      line.textContent=record[1]+' · '+utc(evidence.previous.epoch)+' → '+utc(record[2])+' UTC · '+
        (delta?delta.km.toFixed(3)+' km at cursor':'State comparison unavailable');
      host.append(line);
    }
    host.append(button('Apply updates to draft',()=>{
      const selected=draft.selectedId;
      const updated=changes.reduce(pinProposal,draft);
      draft={...updated,selectedId:selected};detail();render();
      say(changes.length+' updated orbits. '+missing+' unavailable. Save a copy to preserve the original.');
    }),button('Export proposals',()=>downloadJSON(JSON.stringify(changes),'refresh')),button('Cancel',()=>detail()));
  });
  on('mission-target', () => editTarget({ ...api.observer(), label:'New target' }));
  on('mission-pick', async () => {
    modal.close();
    await api.pick(point => {
      modal.showModal();
      if (point) editTarget({ label:'Map target', latitude:+point.latitude.toFixed(5), longitude:+point.longitude.toFixed(5) });
    });
  });
  on('mission-export', () => {
    const data = readDraft();
    downloadJSON(exportScenario(data, {includePrivate:consent.checked}), data.name);
    say(consent.checked ? 'Export includes target coordinates and private study data.' : 'Private data omitted. Include it to reproduce target-specific reports.');
  });
  on('mission-import', () => get('mission-file').click());
  on('mission-file', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const imported = importScenario(await file.text());
    load(imported);
    say('Imported a new copy. Check inputs and start the scenario.');
  }, 'change');
  modal.addEventListener('close',()=>{
    if(modal.open)return;
    delete modal.dataset.editor;
    get('mission-apply')?.remove();
  });
  return {
    get active() { return active; },
    find:api.find,latest:api.latest,pick:api.pick,proposal:api.proposal,liveSelection:api.liveSelection,
    async openStudy(project,id) {
      load({...project,activeCoverageId:id});
      tab('coverage');
      return report(true);
    },
    async vehicle(project,record,commit) {
      const {vehicleEditor}=await import('./design.mjs');
      modal.dataset.editor='vehicle';
      const host=detail(record?'Spacecraft properties':'Insert spacecraft');
      vehicleEditor(host,{record,project,say,cancel:()=>modal.close(),onSave:handle(commit)});
      modal.showModal();
      modal.scrollTop=0;
    },
    coverage(project,id,commit,sensorId,recovered) {
      load(recovered?{...project,...recovered}:{...project,activeCoverageId:id??project.activeCoverageId});
      tab('coverage');
      modal.dataset.editor='coverage';
      get('mission-heading').textContent=id?'Coverage properties':'Insert coverage definition';
      if(!recovered&&!id&&project.coverageDefinitions?.length)get('study-new').click();
      if(!recovered&&!id&&!sensorId&&!project.targets.length&&get('study-area').value==='points'){
        get('study-area').value='global';
        get('study-area').dispatchEvent(new Event('change',{bubbles:true}));
      }
      if(!recovered&&sensorId){
        const sensor=get('study-sensor');
        sensor.value=sensorId;
        if(sensor.value!==sensorId)throw new Error('This sensor is no longer available for coverage.');
        sensor.dispatchEvent(new Event('change',{bubbles:true}));
        const name=project.lab.nodes.find(n=>n.id===sensorId).name;
        get('study-name').value=(name.slice(0,58)+' · coverage');
        get('study-mode').value='refined';
        get('study-mode').dispatchEvent(new Event('change',{bubbles:true}));
      }
      const apply=button(id?'Apply changes':'Insert definition',()=>commit(readDraft()));
      apply.id='mission-apply';apply.className='mission-primary';
      get('mission-close').before(apply);
      modal.showModal();
      modal.scrollTop=0;
      return ()=>studies.read();
    },
    current, activate,
    async edit(project, pane=false, index=-1) {
      load(project);
      tab(pane);
      modal.showModal();
      void list();
      if (index>=0 && pane===true) editTarget(draft.targets[index],index);
      if (index>=0 && pane===false && draft.records[index]?.[16]) await design(draft.records[index]);
    },
    rememberTarget(point) {
      if (!active) return;
      const index = active.targets.findIndex(p => p.latitude === point.latitude && p.longitude === point.longitude && p.heightKm === point.heightKm);
      active.targetIndex = index < 0 ? active.targets.length : index;
      active.targets[active.targetIndex] = {...point,id:active.targets[active.targetIndex]?.id};
    },
  };
}
