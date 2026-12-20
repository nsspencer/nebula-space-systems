import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {runSession} from './estimation-session.mjs';
import assert from 'node:assert/strict';

export function journey(name,epoch,end,body){
  return runSession({area:'Mission-matrix',name,epoch,end,commands:[],openEstimation:false},async session=>{
    const {page,snap,folder}=session;
    const element=s=>page.locator(s),click=id=>element('#'+id).click();
    const fields=async(parent,data)=>{
      for(const [k,v] of Object.entries(data))await element(parent+' [name="'+k+'"]').fill(String(v));
    };
    async function vehicle(params,propagator='two-body'){
      await click('st-insert');await click('st-vehicle');
      await element('#mission [name=sourceType]').selectOption(params.apogeeKm?'elliptical':'circular');
      await element('#mission [name=propagator]').selectOption(propagator);
      await fields('#mission',params);
      await click('vehicle-add');await element('#st-edit-vehicle').waitFor();
      await element('#st-list [data-key^="sat:"]').filter({hasText:params.vehicleName}).first().waitFor();
    }
    async function point(label,latitude,longitude){
      await click('st-insert');await click('st-location');
      await fields('#st-location-form',{label,latitude,longitude});
      await element('#st-location-form [type=submit]').click();await element('#st-edit-location').waitFor();
    }
    function tool(name){
      const host=element('#sd-'+name);
      const press=text=>host.getByRole('button',{name:text,exact:true}).click();
      const tab=key=>host.locator('[data-tab="'+key+'"]').click();
      const field=k=>host.locator('[name="'+k+'"]');
      const solve=async(button='Run study')=>{
        await press(button);
        await host.locator('.rd-summary:visible,.sd-notice.sd-warning:visible').first().waitFor({timeout:60000});
        if(!await host.locator('.rd-summary:visible').count())throw Error(await host.locator('.sd-notice').innerText());
      };
      const archive=async filename=>{
        await press('Export…');
        const modal=element('#studio-export');
        await modal.locator('[name=format]').selectOption('json');
        await modal.locator('[name=includeMeta]').check();
        const [file]=await Promise.all([page.waitForEvent('download'),click('se-download')]);
        const dest=join(folder,filename+'.json');
        await file.saveAs(dest);await click('se-close');await modal.waitFor({state:'detached'});
        const data=JSON.parse((await readFile(dest,'utf8')).replace(/^\uFEFF/,''));
        assert.ok(data.rows?.length>0&&data.metadata.run.revision);
        return data;
      };
      return {host,field,press,tab,solve,archive};
    }
    try{
      const metrics=await body({...session,element,click,fields,vehicle,point,tool});
      await writeFile(join(folder,'summary.json'),JSON.stringify(metrics,null,2));
      console.log(JSON.stringify({name,folder,metrics}));
    }catch(e){
      console.error(await element('.sd-notice,#se-status,#study-summary').allTextContents());
      await snap('failure.png');throw e;
    }
  });
}
