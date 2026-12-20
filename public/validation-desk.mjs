// Opening a scenario must never allocate a validation worker without explicit opt-in.
export async function resumeValidation(ctx){
  try{
    if(localStorage.getItem('of:validation:auto:v1')!=='1')return;
  }catch{return;}
  const {monitor}=await import('./validation-store.mjs');
  return monitor(ctx);
}

export async function openValidation(ctx){
  const {dashboard}=await import('./validation-panel.mjs');
  return dashboard(ctx);
}
