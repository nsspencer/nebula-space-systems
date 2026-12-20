// Test-only black-box interface. Starts a disposable browser, an offline
// installation and an independent stdio client. Pair the empty tab only.
// The caller receives no DOM, database, filesystem or worker handles.
import {automationFixture} from './tests/automation-fixture.mjs';
export async function openLab({grants=['write','run','export']}={}){
  const fixture=await automationFixture();
  const {client,close,errors}=fixture;
  try{
    await fixture.connect(grants);
    return Object.freeze({call:client.call,tools:client.tools,close:async()=>{
      await close();
      if(errors.length)throw Error('Browser failures: '+errors.join(' / '));
    }});
  }catch(e){await close();throw e}
}
