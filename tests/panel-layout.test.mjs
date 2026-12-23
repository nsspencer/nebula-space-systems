import test from 'node:test';
import assert from 'node:assert/strict';
import {anchors,applyPanel,panelBox,fractions,preference} from '../public/panel-layout.mjs';

const view={width:1280,height:930};
const panel={large:true,width:328,height:520,minWidth:215,minHeight:128};
test('Hidden and minimized panels preserve the prior placement and restore independent of each other',()=>{
  const base={side:'float',rect:[.23,.1,.3,.54]};
  const place=applyPanel({}, {action:'move',rect:base.rect});
  const wide=applyPanel(place,{action:'expand'});
  const hidden=applyPanel(wide,{action:'hide'});
  assert.equal(hidden.mode,'hidden');
  assert.equal(applyPanel(hidden,{action:'fold'}).mode,'minimized');
  assert.deepEqual(applyPanel(hidden,{action:'show'}),wide);
  assert.deepEqual(applyPanel(wide,{action:'reduce'}),base);
  assert.deepEqual(applyPanel(place,{action:'reset'}),{});
  const roundTrip=fractions(panelBox(place,panel,view),view);
  assert.ok(roundTrip.every((x,i)=>Math.abs(x-base.rect[i])<1e-12));
  assert.ok(panelBox(wide,panel,view).height>panelBox(place,panel,view).height);
  assert.ok(panelBox(wide,{},view).width>panelBox(place,{},view).width);
});

test('Docked or moved panels stay on screen through portrait, landscape and narrow windows',()=>{
  for(const viewport of [view,{width:320,height:650},{width:700,height:228},{width:180,height:110}]){
    for(const s of [...anchors.map(side=>applyPanel({},{action:'dock',side})),
      {side:'float',rect:[.95,.95,.05,.05]},{side:'float',rect:[0,0,1,1]},{expanded:true}]){
      const b=panelBox(s,panel,viewport);
      assert.ok(b.left>=0&&b.top>=0&&b.width>0&&b.height>0);
      assert.ok(b.left+b.width<=viewport.width&&b.top+b.height<=viewport.height);
    }
  }
});

test('Layout preferences exclude unknown fields, malformed positions and user content',()=>{
  assert.equal(panelBox({side:'left'},panel,view,null).width,panel.width);
  assert.deepEqual(preference({mode:'invalid',side:'top;rotate(1)',html:'ignore',script:'ignore'}),{});
  for(const rect of [[0,0,0,1],[.1,.2,.3,1],[.5,.8,.2],[-1,0,.4,.5],[NaN,0,1,1]]){
    assert.throws(()=>applyPanel({},{action:'move',rect}));
    assert.deepEqual(preference({side:'float',rect}),{side:'float'});
  }
  assert.throws(()=>applyPanel({},{action:'dock',side:'bogus'}));
  assert.throws(()=>applyPanel({},{action:'move'}));
});
