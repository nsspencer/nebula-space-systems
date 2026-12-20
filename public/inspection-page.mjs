import {runTask} from './worker-protocol.mjs';
import {budgetWorker} from './compute-settings.mjs';
const ui=id=>document.getElementById(id);
const put=(parent,tag,value)=>{
  const item=document.createElement(tag);item.textContent=value;parent.append(item);return item;
};
let report,items=[],first=0,current;
const size=80;
function render(){
  const host=ui('rows');
  host.replaceChildren();
  for(const row of items.slice(first,first+size)){
    const tr=document.createElement('tr');host.append(tr);
    put(tr,'td',row.kind);put(tr,'td',row.name);put(tr,'td',row.id);
    put(tr,'td',row.description);put(tr,'td',row.unit||'');
  }
  ui('range').textContent=(items.length?first+1:0)+'–'+Math.min(items.length,first+size)+' of '+items.length;
  ui('back').disabled=!first;ui('next').disabled=first+size>=items.length;
}
function filter(){
  const q=ui('query').value.toLowerCase().trim();
  items=report.items.filter(r=>!q||Object.values(r).join(' ').toLowerCase().includes(q));
  first=0;render();
}
ui('back').onclick=()=>{first=Math.max(0,first-size);render()};
ui('next').onclick=()=>{first+=size;render()};
ui('query').oninput=filter;
ui('stop').onclick=()=>current?.abort();
ui('file').onchange=async()=>{
  const file=ui('file').files[0];
  if(!file)return;
  current?.abort();
  const controller=current=new AbortController();
  ui('result').hidden=true;ui('stop').hidden=false;
  ui('status').textContent='Starting local worker…';
  try{
    const worker=budgetWorker('/inspection-worker.mjs','Read project metadata',{interactive:true,workerMiB:Math.ceil(file.size/1048576*5)+16});
    const result=await runTask(worker,'inspect',file,{signal:controller.signal,progress:text=>ui('status').textContent=text});
    if(current!==controller)return;
    report=result;ui('name').textContent=report.name;
    ui('status').textContent=report.integrity;
    ui('summary').textContent=[report.kind,report.spacecraft+' spacecraft',report.locations+' locations',report.start&&
      (report.start+' – '+report.end),report.frame,report.timeScale,report.checkpoint&&'Checkpoint included'].filter(Boolean).join(' · ');
    ui('digest').textContent=report.sourceSha256?'SHA-256 · '+report.sourceSha256:'Expanded · '+report.expandedBytes+' bytes';
    ui('warnings').textContent=report.warnings.join(' • ');
    ui('query').value='';filter();
    ui('result').hidden=false;
  }catch(error){if(current===controller)ui('status').textContent=error.message}
  finally{if(current===controller){ui('stop').hidden=true;current=null;ui('file').value=''}}
};
ui('export').onclick=()=>{
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  a.download='project-inventory.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
};
