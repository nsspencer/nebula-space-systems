import {incrementalSha256} from './local-sha256.mjs';
import {exchangeFormats} from './science-contract.mjs';
const formats={arrow:'Arrow IPC',parquet:'Parquet',hdf5:'HDF5',netcdf:'NetCDF classic',npy:'NumPy NPY',npz:'NumPy NPZ',mat:'MATLAB MAT',oem:'CCSDS OEM',aem:'CCSDS AEM',ipynb:'Jupyter notebook'};
const types=exchangeFormats.map(id=>[id,formats[id]]);
const units=n=>n.toLocaleString()+' bytes';
async function upload(file,send,update){
  const hash=incrementalSha256();
  for(let start=0;start<file.size;start+=262144){
    hash.update(new Uint8Array(await file.slice(start,start+262144).arrayBuffer()));
    update(.3*start/file.size);
  }
  let state=await send({action:'begin',kind:'science',bytes:file.size,sha256:hash.digest()});
  const {transfer}=state;
  while(state.offset<file.size){
    const {offset,chunkBytes}=state;
    const bytes=new Uint8Array(await file.slice(offset,offset+chunkBytes).arrayBuffer());
    let text='';
    for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384));
    state=await send({action:'append',transfer,offset,base64:btoa(text)});
    update(.3+.6*state.offset/file.size);
  }
  await send({action:'finish',transfer});return transfer;
}

export function scienceExchangePanel(ui){
  const {ctx,sessionCall,select,row,field,body,button,notice,section}=ui,{el}=ctx;
  const {runs=[],datasets=[],files={}}=ctx.project.science??{};
  let controller,closed=false,transfer,save;
  const release=key=>key&&sessionCall({action:'drop',transfer:key},'of_transfer').catch(()=>{});
  const send=(args,tool='of_custom',write=false)=>sessionCall(args,tool,write,{signal:controller.signal});
  const clear=()=>{if(transfer){void release(transfer);transfer=null}};
  const work=el(body,'div');
  const status=row(body),progress=el(status,'progress'),stop=button(status,'Cancel transfer',()=>controller?.abort());
  status.hidden=true;
  const task=action=>async()=>{
    if(controller)return;
    controller=new AbortController();work.inert=true;status.hidden=false;progress.removeAttribute('value');
    try{await action()}finally{controller=null;status.hidden=true;work.inert=false}
  };
  const choices=[...[...runs].reverse().map(r=>['run:'+r.id,r.definition.name+' · '+new Date(r.created).toISOString()]),
    ...datasets.map(d=>['data:'+d.id,d.name])];
  el(work,'h3','Scientific file exchange');
  el(work,'p','Conversion stays in this browser. Coordinate axes are optional. Select the fields to share and check the disclosure before saving.','sci-note');
  if(choices.length){
    const box=section(work,'Export saved data',true),source=row(box);
    const pick=select(source,'Exchange source',choices,choices.find(([key])=>ui.selected===key)?.[0]??choices[0][0]);
    const out=select(source,'Exchange output',[]),format=select(source,'File format',types,'arrow');
    const inputs=row(box),name=field(inputs,'Export name',''),variable=field(inputs,'Array variable',''),objectId=field(inputs,'Object ID','');
    const fieldset=section(box,'Fields and coordinates',true),checks=el(fieldset,'div','','sci-choices');
    const toggle=(host,text)=>{
      const label=el(host,'label'),control=el(label,'input');control.type='checkbox';
      control.setAttribute('aria-label',text);el(label,'span',text);return control;
    };
    const axes=toggle(fieldset,'Include coordinate axes'),code=toggle(fieldset,'Include Python source');
    const guide=el(box,'p','','sci-note'),detail=el(box,'div');
    const buttons=row(box);
    let fields,selected;
    function reset(){detail.replaceChildren();save.hidden=true}
    const chosen=()=>runs.find(r=>'run:'+r.id===pick.value);
    function output(){
      const run=chosen();
      selected=run?{runId:run.id,output:out.value}:{id:pick.value.slice(5)};
      const file=files[run?run.outputs.find(o=>o.id===out.value).digest:datasets.find(d=>d.id===selected.id).digest];
      name.value=file.table.name??'Data';
      checks.replaceChildren();
      fields=file.table.columns.map(c=>{
        const input=toggle(checks,c.id+(c.unit?' · '+c.unit:''));input.checked=true;
        return [c.id,input];
      });
      axes.checked=code.checked=false;
      const mode=format.value,arc=['aem','oem'].includes(mode);
      axes.disabled=!file.axes?.length||arc||mode==='npy';
      code.disabled=mode!=='ipynb'||run?.definition.engine!=='python';
      variable.closest('label').hidden=!['npz','mat'].includes(mode);
      objectId.closest('label').hidden=!arc;
      guide.textContent=file.total.toLocaleString()+' rows · '+file.kind+' · '+units(file.bytes)+
        (arc?' · Supply a CCSDS object ID and a matching UTC time field with complete Cartesian states or quaternions.':'');
      reset();
    }
    function change(){
      const run=chosen();out.closest('label').hidden=!run;
      out.replaceChildren(...(run?.outputs??[]).map(o=>new Option(o.id,o.id)));
      if(run&&ui.figureSource?.key===pick.value&&run.outputs.some(o=>o.id===ui.figureSource.output))out.value=ui.figureSource.output;
      output();
    }
    const options=()=>({...selected,format:format.value,name:name.value.trim()||'Data',includeAxes:axes.checked,includeCode:code.checked,
      columns:fields.filter(([,input])=>input.checked).map(([id])=>id),
      ...(['mat','npz'].includes(format.value)&&variable.value.trim()&&{variable:variable.value.trim()}),
      ...(['aem','oem'].includes(format.value)&&{objectId:objectId.value.trim()})});
    let reviewed;
    button(buttons,'Preview disclosure',task(async()=>{
      reset();
      const revision=ui.revision(),args=options();
      const {preview}=await send({...args,mode:'disclosure',revision});
      reviewed={...args,revision,disclosure:preview.digest};
      el(detail,'h4',preview.name+' · '+formats[args.format]);
      el(detail,'p',preview.rows+' rows · '+preview.columns.map(c=>c.id).join(', ')+' · estimated working set '+units(preview.estimatedBytes));
      if(!preview.axes.length)el(detail,'p','Coordinate axes omitted.');
      for(const a of preview.axes)el(detail,'p',a.id+' · '+a.count+' coordinates · '+[a.first,a.last].join(' … ')+' '+a.unit);
      for(const warning of preview.warnings)el(detail,'p',warning,'sci-warn');
      el(section(detail,'Disclosure details'),'pre',JSON.stringify(preview,null,2));
      save.hidden=false;notice('Disclosure ready. Review the selected fields before saving.');
    }));
    save=button(buttons,'Save reviewed file',task(async()=>{
      const {file}=await send({...reviewed,mode:'encode'});
      try{
        const blob=await ui.download(file);
        if(closed||controller.signal.aborted)return;
        const link=document.createElement('a');
        link.href=URL.createObjectURL(blob);link.download=file.name;link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        notice(file.name+' · '+units(file.bytes)+' · SHA-256 '+file.sha256);
      }finally{await release(file.transfer)}
    }),'sci-primary');
    pick.onchange=change;format.onchange=out.onchange=output;
    box.oninput=reset;change();
  }
  const input=section(work,'Import a scientific file',!choices.length);
  const line=row(input),uploadFile=el(line,'input');uploadFile.type='file';uploadFile.setAttribute('aria-label','Scientific file');
  const type=select(line,'Import format',types,'arrow'),id=field(line,'New dataset ID','measurements');
  const extra=row(input),variable=field(extra,'Variable name',''),arc=field(extra,'Arc index','','number');
  const guide=el(input,'p','Choose a single array by variable name or a zero-based CCSDS arc index when needed. Notebook import reads saved JSON tables and never runs code.','sci-note');
  const actions=row(input),details=el(input,'div');
  let proposal;
  button(actions,'Preview file',task(async()=>{
    clear();accept.hidden=true;details.replaceChildren();
    const file=uploadFile.files[0];
    if(!file)throw Error('Choose a local file.');
    const revision=ui.revision();
    if(!/^[A-Za-z][\w-]*$/.test(id.value.trim()))throw Error('Choose a dataset ID beginning with a letter.');
    const {limits}=await send({mode:'environment'});
    if(file.size*2>limits.bufferBytes)throw Error('The file exceeds the current browser workspace. Select a smaller file or adjust memory settings.');
    try{
      const handle=await upload(file,async a=>{
        const state=await send(a,'of_transfer');
        if(a.action==='begin')transfer=state.transfer;
        return state;
      },ratio=>{controller.signal.throwIfAborted();progress.value=ratio});
      proposal={mode:'decode',id:id.value.trim(),format:type.value,revision,transfer:handle,
        ...(variable.value.trim()&&{variable:variable.value.trim()}),...(arc.value!==''&&{arc:arc.valueAsNumber})};
      const {preview}=await send(proposal);
      el(details,'p',preview.rows+' rows · '+preview.columns.map(c=>c.id).join(', ')+' · '+units(preview.bytes));
      el(section(details,'Dataset and checksum'),'pre',JSON.stringify(preview,null,2));
      accept.hidden=false;notice('File preview ready. No changes saved yet.');
    }catch(e){clear();throw e}
  }));
  const accept=button(actions,'Import dataset',task(async()=>{
    if(datasets.some(d=>d.id===proposal.id)&&!confirm('Replace the dataset '+proposal.id+'? Dependent calculations may become stale.'))return;
    await send({...proposal,commit:true},'of_custom',true);
    const key='data:'+proposal.id;
    clear();ui.selected=key;ui.figureSource={key};ui.openTab('Results');
    notice('Imported '+proposal.id+' as an inert dataset.');
  }),'sci-primary');
  input.oninput=()=>{clear();details.replaceChildren();accept.hidden=true};
  accept.hidden=true;
  uploadFile.onchange=()=>{
    const ext=uploadFile.files[0]?.name.split('.').pop()?.toLowerCase();
    const format=({h5:'hdf5',nc:'netcdf',ipc:'arrow',pq:'parquet'})[ext]??ext;
    if(exchangeFormats.includes(format))type.value=format;
  };
  return ()=>{closed=true;controller?.abort();clear()};
}
