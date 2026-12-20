// The scenario owns the definition. Opening results never saves or replaces the draft.
const get = key => document.getElementById('study-' + key);
const value = key => get(key).value;
const number = key => get(key).valueAsNumber;

// A repeatable example with no dependency on the observer or a live catalog.
export async function exampleSurvey() {
  const { createVehicle } = await import('./vehicles.mjs');
  const { createScenario } = await import('./scenarios.mjs');
  const start = Date.UTC(2026,11,15);
  const records = ['#70edf2','#f6c378','#db9bfe'].map((color,i)=>createVehicle({
    kind:'ideal', epoch:start, id:String(3000000010+i), name:'Aurora 0'+(i+1),
    perigeeKm:650, inclination:[50,65,80][i], raan:30+60*i, anomaly:120*i,
    model:'cubesat-6u-wings', attitude:'lvlh', color,
  }));
  const study={attitude:'nadir',halfCone:72,mask:5,daylight:'any',lighting:'any',grid:{spacing:5},stepSeconds:60,sensitivity:true};
  return createScenario({
    name:'Aurora · Ocean survey', start, records, selectedId:records[0][0], mask:5,
    targets:[
      { id:'atlantic', label:'North Atlantic', latitude:40, longitude:-35 },
      { id:'indian', label:'Indian Ocean', latitude:-18, longitude:80 },
      { id:'pacific', label:'South Pacific', latitude:-30, longitude:-130 },
    ],
    study, activeCoverageId:'global',
    coverageDefinitions:[
      {id:'global',name:'Global access',settings:study,sweep:{parameter:'halfCone',values:[50,60,72]}},
      {id:'ocean',name:'North Atlantic trade',targetIds:['atlantic'],
        settings:{...study,grid:{spacing:2,mode:'refined',polygon:[[-52,30],[-12,30],[-12,58],[-52,58]]}},
        figures:[
          {name:'Longest gap',metric:'custom',expression:'longestGapS / 3600',unit:'h',statistic:'p95',relation:'lte',threshold:6},
          {name:'Time covered',metric:'coveragePct',statistic:'mean',threshold:8},
          {name:'Contacts',metric:'passes',statistic:'min'},
        ],
        sweep:{parameter:'halfCone',values:[50,55,60,65,70]},
      },
    ],
  });
}

export function studyControls() {
  const update = () => {
    const grid = value('area') !== 'points', instrument=get('sensor')?.value;
    const linked=!!instrument&&instrument!=='@assets', track = !linked&&value('attitude') === 'track';
    get('grid').hidden = !grid;
    get('ring').hidden = value('area') !== 'polygon';
    get('cone').disabled = linked||track;
    const refined=value('mode')==='refined';
    get('step-label').textContent=refined?'Test step · s':'Grid step · s';
    get('step').disabled=refined&&!get('sense').checked;
    get('tip').textContent = (track ? 'Tracking assumes free steering to each target independently. ' :
      !linked&&value('attitude') === 'inertial' ? 'Sensor holds its initial nadir direction in TEME. ' : '') +
      (grid ? 'Named targets and single-cell grids always use refined timing.'+
        (get('sense').checked?' Test resolution compares '+(refined?'sampled timing':'a different step')+' and a coarser grid.':'') :
        'Each contact must meet the required simultaneous count. Overlapping intervals count once.');
  };
  for (const key of ['area','attitude','mode','sense']) get(key).onchange = update;
  function load(data = {}) {
    const grid = data?.grid;
    const defaultValue = {area:grid?.polygon ? 'polygon' : grid ? 'global' : 'points', cone:data?.halfCone ?? 90,
      mode:grid?.mode??'sampled',mask:data?.mask??0,required:data?.requiredCount??1,
      attitude:data?.attitude ?? 'nadir', day:data?.daylight ?? 'any', light:data?.lighting ?? 'any',
      step:data?.stepSeconds ?? 60, spacing:grid?.spacing ?? 1,
      polygon:Array.isArray(grid?.polygon) ? grid.polygon.map(pair => Array.isArray(pair) ? pair.join(', ') : '').join('\n') : ''};
    for (const [key, v] of Object.entries(defaultValue)) get(key).value = v;
    get('sense').checked = !!data?.sensitivity;
    if(get('streamed'))get('streamed').checked=grid ? !!grid.streamed : true;
    get('stations').value=data?.inheritStationConstraints?'inherit':'independent';
    update();
  }
  function read() {
    const global = value('area') !== 'points';
    const grid = global ? { spacing:number('spacing'),mode:value('mode') } : null;
    if(grid&&get('streamed')?.checked&&(get('sensor')?.value==='@assets'||get('streamed').dataset.saved==='true'))grid.streamed=true;
    if (value('area') === 'polygon') {
      grid.polygon = value('polygon').trim().split(/\n+/).map(line => {
        const pair = line.trim().split(/\s*,\s*|\s+/);
        if (pair.length !== 2 || pair.some(n => !n || !Number.isFinite(+n))) throw new Error('Enter one longitude, latitude pair per line.');
        return pair.map(Number);
      });
      if (grid.polygon.length < 3) throw new Error('Enter at least three polygon vertices.');
      if(get('region')?.value)grid.regionId=get('region').value;
    }
    for (const field of ['cone', ...(grid ? ['spacing','step'] : [])]) {
      if (!get(field).disabled && (!get(field).value || !get(field).checkValidity())) throw new Error('Check the numeric fields on the Coverage tab.');
    }
    return { halfCone:get('cone').disabled ? 90 : number('cone'), attitude:value('attitude'), daylight:value('day'),
      ...(get('sensor')?.value==='@assets'?get('sensor').readAssets():get('sensor')?.value&&{sensorId:value('sensor')}),
      ...(value('stations')==='inherit'&&{inheritStationConstraints:true}),
      mask:number('mask'),requiredCount:number('required'),lighting:value('light'), grid,
      stepSeconds:grid&&!get('step').disabled ? number('step') : 60, sensitivity:global && get('sense').checked };
  }
  return {load, read,update};
}
