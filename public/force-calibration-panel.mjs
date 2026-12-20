import {budgetWorker} from './compute-settings.mjs';
import {readOrbitFile} from './orbit-exchange.mjs';
import {fitPriorForces,parseCalibrationWeather} from './force-calibration.mjs';

const iso=t=>new Date(t).toISOString().replace('.000Z','Z');
export function calibrationPanel(host,{build,apply}){
  const root=document.createElement('div');host.append(root);
  root.className='force-source';
  root.innerHTML=`
    <p class="mission-help">Load prior positions for this spacecraft. The orbit epoch is the data cutoff. A better fit to earlier tracking can still worsen future errors. Use a separate check arc.</p>
    <label>Orbit history · SP3, OEM or ESA JSON<input type="file" accept=".sp3,.oem,.txt,.json" data-track></label>
    <label>Reference arc<select data-arc></select></label>
    <label>Adjust<select data-method>
      <option value="density">Effective density scale</option>
      <option value="srp">Solar area</option>
      <option value="ecom">Empirical pressure · 7 terms</option>
    </select></label>
    <div class="force-fields">
      <label>Fit length · h<input type="number" step="any" data-hours value="24"></label>
      <label>Position σ · m<input type="number" step="any" data-sigma value="0.2"></label>
    </div>
    <div class="force-fields">
      <label>Prior σ · %<input type="number" step="any" data-scale value="50"></label>
      <label>Correction · %<input type="number" step="any" data-fraction value="50"></label>
    </div>
    <p class="mission-help">A 50% prior uses the standard empirical pressure widths or half the current scalar value. The reported scale absorbs errors in force inputs and attitude.</p>
    <div data-drag>
      <label>Historical drag inputs<select data-normalize>
        <option value="daily">Raw daily observations</option>
        <option value="constant">Forecast constants · assumed</option>
      </select></label>
      <div data-daily>
        <label>Space weather · CelesTrak CSV or raw JSON<input type="file" accept=".csv,.json,.txt" data-weather></label>
        <label>Assumed delay after UTC day · h<input type="number" step="any" data-lag value="6"></label>
        <p class="mission-help">Supply 81 days before the fit. Uses the prior flux, trailing mean and daily Ap. Ends on the latest available complete day using a measured position and velocity. Explicit publication timestamps override the delay.</p>
      </div>
      <p class="mission-help">Keep forecast weather on constants. A storm can bias the estimate. The default density correction applies half the fitted change. Compare your unadjusted forecast before committing.</p>
    </div>
    <div class="mission-actions"><button type="button" data-estimate>Fit prior tracking</button><button type="button" data-stop hidden>Stop</button></div>
    <div role="status" data-status style="white-space:pre-wrap"></div>
    <div class="mission-actions" data-solutions hidden>
      <button type="button" data-use>Use in draft</button>
      <button type="button" data-save>Save fit JSON</button>
    </div>`;
  const get=k=>root.querySelector('[data-'+k+']');
  const value=k=>get(k).valueAsNumber;
  const status=text=>get('status').textContent=text;
  let running,fit;
  function end(){
    running?.terminate();running=null;get('stop').hidden=true;get('estimate').disabled=false;
  }
  function reset(){
    const invalid=running||fit;
    end();fit=null;get('solutions').hidden=true;
    if(invalid)status('Inputs changed. Fit again.');
  }
  function sync(){
    get('daily').hidden=get('normalize').value!=='daily';
    get('drag').hidden=!host.closest('#vehicle-forces')?.querySelector('[name=force-drag]')?.checked;
  }
  sync();
  if(get('drag').hidden)get('method').value='srp';
  get('method').onchange=()=>get('fraction').value=get('method').value==='density'?50:100;
  get('method').onchange();
  root.oninput=e=>{e.stopPropagation();reset();sync()};
  function run(input,receive){
    reset();
    try{
      running=budgetWorker(new URL('./force-calibration-panel.mjs',import.meta.url),'Prior force fit');
      get('stop').hidden=false;get('estimate').disabled=true;
      running.onmessage=({data})=>{
        if(data.progress!=null){status('Fitting prior orbit · '+Math.round(100*data.progress)+'%');return}
        end();
        if(data.error)status(data.error);else receive(data);
      };
      running.onerror=()=>{end();status('Could not run calibration in a worker.')};
      running.postMessage(input);
    }catch(e){end();status(e.message)}
  }
  get('track').onchange=()=>{
    const file=get('track').files[0];
    get('arc').replaceChildren();
    if(!file)return;
    status('Checking orbit arcs…');
    run({file},arcs=>{
      arcs.forEach((label,i)=>get('arc').add(new Option(label,i)));
      status('Choose the arc for the spacecraft you are editing.');
    });
  };
  get('stop').onclick=()=>{reset();status('Stopped. No settings changed.')};
  get('estimate').onclick=()=>{
    try{
      const record=build(),file=get('track').files[0],index=get('arc').selectedIndex;
      if(!file||index<0)throw Error('Choose a reference file and arc first.');
      const daily=record[16].forces.drag&&get('normalize').value==='daily';
      const weather=daily?get('weather').files[0]:null;
      if(daily&&!weather)throw Error('Choose raw daily observations or use forecast constants explicitly.');
      const options={record,kind:get('method').value,hours:value('hours'),priorPct:value('scale'),fraction:value('fraction')/100,
        lagHours:daily?value('lag'):0,sigmaM:value('sigma')};
      status('Reading prior observations…');
      run({file,index,weather,options},result=>{
        fit=result;
        const f=n=>n.toPrecision(5);
        const dates=result.weather?'\nWeather available by '+iso(result.weather.availableBy)+' · '+result.weather.assumed+' assumed release times':'';
        status(result.reference+' → '+result.name+' · '+result.count+' epochs\n'+iso(result.start)+' to '+iso(result.end)+
          '\nCutoff '+iso(result.cutoff)+dates+'\nApplied '+(100*result.fraction).toFixed(1)+'% of the fitted change to this preview.'+
          '\nPrior 3D RMS '+f(result.initialRmsM)+' → '+f(result.fittedRmsM)+' m\n'+
          result.parameters.map(p=>p.key+' '+f(p.initial)+' → '+f(p.value)).join('\n')+
          '\nVerify the reference and spacecraft match. Only the indicated settings will change.');
        get('solutions').hidden=false;
      });
    }catch(e){status(e.message)}
  };
  get('save').onclick=()=>{
    if(!fit)return;
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(fit,null,2)],{type:'application/json'}));
    a.download='force-calibration.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  };
  get('use').onclick=()=>{
    if(!fit)return;
    apply(fit.changes);
    reset();status('Updated the force model draft. Save the spacecraft to apply it.');
  };
  return ()=>{reset();sync()};
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=async({data:{file,index,weather,options}})=>{
    try{
      const arcs=readOrbitFile(await file.text());
      if(index==null){
        self.postMessage(arcs.map(a=>a.name+' · '+iso(a.start)+' – '+iso(a.end)));
      }else{
        const library=await import('./assets/satellite.mjs');
        const daily=weather?parseCalibrationWeather(await weather.text()):undefined;
        self.postMessage(fitPriorForces({...options,daily,arc:arcs[index]},library,progress=>self.postMessage({progress})));
      }
    }catch(e){self.postMessage({error:e.message})}
    self.close();
  };
}
