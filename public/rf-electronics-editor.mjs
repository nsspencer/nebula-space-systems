import {normalizeElectronics,sourceModels,filterModels,relayModes,shapeFor} from './rf-electronics.mjs';

function add(parent,tag,text,cls){
  const n=document.createElement(tag);
  if(text!=null)n.textContent=text;
  if(cls)n.className=cls;
  parent.append(n);return n;
}

function rows(s){
  return s.split(/\r?\n/).filter(v=>v.trim()).map(line=>line.split(',').map(cell=>cell.trim()?Number(cell):NaN));
}
const example={
  source:'-150,-45\n-50,-3\n0,0\n50,-3\n150,-45',
  filter:'-200,-75\n-120,-55\n-75,-3\n0,0\n75,-3\n120,-55\n200,-75',
  stages:'20,1.5\n-1,1\n9,4',
  calibration:'2000,28,2.1\n2200,27,2.3\n2400,26,2.8',
  curve:'-110,0\n-70,0.1\n-55,1\n-45,8',
  ber:'0,0.1\n4,0.002\n7,0.00001\n10,1e-8'
};

export function mountElectronics(form,p,sections=['source','filter','receiver','quality','relay']){
  const base=normalizeElectronics(p.electronics??{}),sectionsByKey={},readers=[];
  function block(key,title,description){
    const box=add(form,'details',null,'rf-electronics');
    box.dataset.section=key;
    add(box,'summary',title);
    add(box,'p',description);
    const grid=add(box,'div',null,'numbers');
    sectionsByKey[key]={box,grid};
    return box;
  }
  function field(key,name,label,options){
    const {grid}=sectionsByKey[key];
    const caption=add(grid,'label',label);
    const n=add(caption,options?'select':'input');
    n.name='rf-'+key+'-'+name;
    const v=base[key][name];
    if(options){
      for(const [k,label] of Object.entries(options))n.add(new Option(label,k));
      n.value=String(v);
    }else if(name==='epochMs'){
      n.type='datetime-local';n.step='.001';
      n.value=v==null?'':new Date(v).toISOString().slice(0,-1);
    }else{
      n.type='number';n.step='any';
      n.value=v??'';n.placeholder=v==null?'Off':'';
    }
    readers.push(raw=>{
      if(n.type==='number'&&!n.validity.valid)throw Error('Check '+label);
      raw[key][name]=options?(typeof v==='boolean'?n.value==='true':n.value):
        n.type==='datetime-local'?(n.value?Date.parse(n.value+'Z'):null):n.value===''&&v==null?null:n.valueAsNumber;
    });
    return n;
  }
  function table(key,name,title,help){
    const {box}=sectionsByKey[key],panel=add(box,'details');
    add(panel,'summary',title);
    add(panel,'p',help+' Import a numeric CSV or paste rows without headers.');
    const caption=add(panel,'label','Values');
    const area=add(caption,'textarea');
    area.name='rf-'+key+'-'+name;
    area.rows=5;area.spellcheck=false;
    area.value=base[key][name].map(r=>r.join(',')).join('\n');
    const sample=example[name==='points'?key:name];
    area.placeholder=sample;
    const file=add(add(panel,'label','Import CSV'),'input');
    file.type='file';file.accept='.csv,.txt,text/csv,text/plain';
    function set(text){
      area.value=text;area.dispatchEvent(new Event('input',{bubbles:true}));
    }
    for(const [title,value] of [['Load example',sample],['Clear rows','']]){
      const button=add(panel,'button',title);
      button.type='button';button.style.marginRight='6px';
      button.onclick=()=>set(value);
    }
    const status=add(panel,'output');
    file.onchange=async()=>{
      const f=file.files[0];if(!f)return;
      try{
        if(f.size>512*1024)throw Error('Use a CSV smaller than 512 KiB.');
        const text=(await f.text()).replace(/^\uFEFF/,'');
        normalizeElectronics({[key]:{[name]:rows(text)}});
        set(text);status.textContent='Loaded '+f.name;
      }catch(e){status.textContent=e.message;}
      file.value='';
    };
    readers.push(raw=>{raw[key][name]=rows(area.value)});
    return panel;
  }
  for(const key of sections){
    if(key==='source'||key==='filter'){
      const tx=key==='source';
      const box=block(key,tx?'Transmit spectrum and clock':'Receiver filter',
        tx?'The signal bandwidth sets the full raised-cosine support or Gaussian half-power width. Total transmitted power stays constant.':
        'Receiver bandwidth sets full rectangular or raised-cosine support and half-power width for Gaussian and Butterworth filters. Thermal noise follows the equivalent noise bandwidth.');
      const model=field(key,'model',tx?'Power spectrum':'Power response',tx?sourceModels:filterModels);
      const roll=field(key,'rolloff','Shape roll-off · 0–1');
      let order,drift,epoch;
      if(tx){
        field(key,'offsetHz','Reference offset · Hz');
        drift=field(key,'driftHzS','Clock drift · Hz/s');
        epoch=field(key,'epochMs','Clock epoch · UTC');
      }else order=field(key,'order','Order · 2–16');
      const data=table(key,'points',tx?'Transmit mask':'Filter response',
        'Offset from center in kHz, relative power in dB. Use increasing offsets. Values are interpolated in linear power and set to zero outside the table. '+(tx?
          'Table width replaces the nominal shape width.':'The peak is normalized to 0 dB. Enter insertion loss in the feeder.'));
      const status=add(box,'output');
      function update(){
        roll.parentElement.hidden=model.value!=='cosine';
        if(order)order.parentElement.hidden=model.value!=='butterworth';
        if(epoch)epoch.parentElement.hidden=!drift.valueAsNumber;
        data.hidden=model.value!=='table';
        if(!data.hidden)data.open=true;
        if(!tx){
          try{
            const bw=form.querySelector('[name=bandwidthMHz]')?.valueAsNumber??p.bandwidthMHz;
            if(!bw){status.textContent='';return;}
            const settings={...base.filter,model:model.value,order:order.valueAsNumber,rolloff:roll.valueAsNumber,points:rows(data.querySelector('textarea').value)};
            const curve=shapeFor(normalizeElectronics({filter:settings}).filter,bw);
            status.textContent='Equivalent noise bandwidth · '+Number((curve.area*1000).toPrecision(7))+' kHz';
          }catch(e){status.textContent=e.message;}
        }
      }
      box.addEventListener('input',update);box.addEventListener('change',update);
      form.querySelector('[name=bandwidthMHz]')?.addEventListener('input',update);
      update();
    }else if(key==='receiver'){
      block(key,'Front end, gain control and ADC',
        'Optional calibration replaces fixed gain and receiver noise figure. A cascade or frequency sweep uses the antenna temperature and feeder model. Blank compression and AGC fields disable those effects.');
      field(key,'prefilter','Overload and compression',{false:'After filtering',true:'Wideband front end'});
      field(key,'p1dBDbw','Input P1dB · dBW');
      field(key,'agcTargetDbw','AGC output target · dBW');
      field(key,'adcBits','ADC effective bits · 0 off');
      field(key,'sampleRateMHz','Complex sample rate · MHz');
      field(key,'fullScaleDbw','ADC full scale · dBW');
      table(key,'stages','Cascade · ordered stages','Gain in dB, noise figure in dB for each amplifier or loss after the feeder. Leave the calibration sweep blank.');
      table(key,'calibration','Frequency calibration','Frequency in MHz, total gain in dB, noise figure in dB. Use increasing frequency. Values outside the sweep use the nearest endpoint. Leave the cascade blank.');
      table(key,'curve','Measured compression','Input in dBW, gain reduction in dB. Use increasing input, nondecreasing loss. Leave P1dB blank.');
    }else if(key==='quality'){
      block(key,'Packet delivery · data only','An optional bit error curve adds a packet delivery gate to the modulation criterion. Packet errors assume independent bits.');
      field(key,'packetBits','Bits per packet');
      field(key,'maxPer','Packet error limit · 0–1');
      table(key,'ber','Bit error probability','Increasing in-band C/(N+I) in dB, bit error probability. Interpolation uses log probability for positive entries. End values are held.');
    }else if(key==='relay'){
      block(key,'Relay behavior','A preceding RF hop overrides these reference values when linked. Analog relays carry noise forward. Regenerative relays combine packet survival and limit delivered rate.');
      const mode=field(key,'mode','Previous hop',relayModes);
      const cn=field(key,'upstreamCnrDb','Upstream C/(N+I) · dB');
      const per=field(key,'upstreamPer','Packet error rate · 0–1');
      const rate=field(key,'upstreamMbps','Upstream rate · Mbit/s');
      function update(){
        cn.parentElement.hidden=mode.value!=='analog';
        per.parentElement.hidden=rate.parentElement.hidden=mode.value!=='regenerative';
      }
      mode.onchange=update;update();
    }
  }
  return ()=>{
    const raw=structuredClone(base);
    for(const read of readers)read(raw);
    const out=normalizeElectronics(raw);
    return !p.electronics&&JSON.stringify(out)===JSON.stringify(normalizeElectronics({}))?undefined:out;
  };
}
