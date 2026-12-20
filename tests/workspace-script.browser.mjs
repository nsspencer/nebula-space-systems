import {runSession} from './estimation-session.mjs';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const epoch='2028-03-01T00:00',end='2028-03-01T01:00',origin=Date.parse(epoch+'Z');
await runSession({name:'Viewing lab',area:'Automation-views',epoch,end,commands:[],openEstimation:false},
  async({page,menu,snap,folder})=>{
    await menu('Utilities',/Script console/);
    async function execute(commands,expected){
      await page.locator('#st-source').fill(JSON.stringify({version:1,commands}));
      const log=page.locator('#st-log');
      await page.locator('#st-execute').click();
      await log.filter({hasText:expected}).waitFor({timeout:16000});
      return JSON.parse(await log.innerText()).at(-1);
    }
    const point='point:tampa';
    const view={id:'profile',name:'Florida',camera:{view:'map',map:{x:.27,y:.41,zoom:2.5}},layers:{clouds:false}};
    const spec={activeView:view.id,views:[view],cameras:{tracking:{to:point,up:'north'}},
      visible:false,time:origin+180000,task:{mode:'save',name:'Florida inspection'}};
    await execute([{action:'insert',id:point,kind:'point',spec:{label:'Test site',latitude:28,longitude:-82}},{action:'configureWorkspace',spec}],'Florida inspection');
    await execute([{action:'configureWorkspace',spec:{activeView:'main',visible:true}}],'"activeView": "main"');
    await execute([{action:'configureWorkspace',spec:{task:{mode:'restore',name:'Florida inspection'}}}],'"activeView": "profile"');
    const state=await execute([{action:'workspace'}],'"desk"');
    assert.equal(state.desk.visible,false);assert.equal(state.activeView,'profile');
    assert.equal(state.tasks[0].name,'Florida inspection');
    assert.equal(state.views.find(v=>v.id==='profile').layers.clouds,false);
    assert.equal(state.desk.cameras.tracking.to,point);
    await writeFile(join(folder,'state.json'),JSON.stringify(state,null,2));
    await snap('viewer.png');
  });
