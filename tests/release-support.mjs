import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';

// The runner creates a fresh folder per attempt. Direct test invocation
// remains lightweight. Keep page data local, including on failure.
export async function startTrace(page, dir=process.env.ORBITAL_TEST_OUTPUT){
  if(!dir)return async()=>{};
  await writeFile(join(dir,'browser.json'),JSON.stringify({
    browser:page.context().browser()?.version(),viewport:page.viewportSize()
  },null,2));
  const tracing=page.context().tracing;
  page.on('response',r=>{
    if(r.status()>=400&&r.request().resourceType()==='script')
      console.error('Script load failed',r.status(),new URL(r.url()).pathname);
  });
  await tracing.start({snapshots:true,screenshots:false,sources:false});
  let stopped=false;
  return async function finish(error){
    if(stopped)return;
    stopped=true;
    if(!error)return tracing.stop();
    // Diagnostics must never displace the actual error.
    for(const job of [
      ()=>page.screenshot({path:join(dir,'failure.jpg'),timeout:4000}),
      ()=>tracing.stop({path:join(dir,'failure.trace.zip')}),
    ])await job().catch(e=>console.warn('Could not capture failure evidence',e.message));
  };
}

// Called after a synchronous search refresh. An accessible label may differ
// from its visible equivalent, so check both before performing the action.
export async function namedChoice(panel,expected,query){
  const button=panel.getByRole('button',{name:expected});
  const n=await button.count();
  const visible=n===1?(await button.innerText()).trim():'';
  if(n!==1||!expected.test(visible)){
    const choices=await panel.getByRole('button').allInnerTexts();
    throw Error('Accessible trade field for "'+query+'" must have one matching button with visible label '+
      expected+'. Found '+n+' matching accessible name(s). Visible choices: '+JSON.stringify(choices));
  }
  return button;
}
