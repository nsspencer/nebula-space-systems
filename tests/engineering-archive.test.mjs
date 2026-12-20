import test from 'node:test';
import assert from 'node:assert/strict';
import {checkedProducts,productMilestones,incidentIndex} from '../public/engineering-dashboard.mjs';
import {annualExamples,annualExampleForName} from '../public/meridian-examples.mjs';

function example(){
  const flight={metrics:{requested:2},operationsReport:{daily:[
    {requested:1,captured:1,delivered:1},{requested:1,captured:0,delivered:0}
  ]}};
  const products=[
    {id:1,status:'delivered',source:'A',requestedS:86390,captureS:86399,closesS:86440,processedS:86402,lastArrivalS:86415,receiptS:86460,deadlineS:86460},
    {id:2,status:'missed',source:'A',reason:'Blocked',requestedS:86400,closesS:86450,captureS:null,receiptS:null,deadlineS:86500}
  ];
  return {flight,products};
}
test('A receipt exactly at its deadline belongs to the request day even if processed tomorrow',()=>{
  const {flight,products}=example();
  assert.deepEqual(checkedProducts(products.reverse(),flight),products);
  const faults=incidentIndex(products,0);
  assert.equal(faults.issues.length,1);
  assert.equal(faults.issues[0].day,2);
  assert.equal(faults.issues[0].firstId,2);
});
test('Incomplete or inconsistent ledgers cannot be joined to a saved flight',()=>{
  const {flight,products}=example();
  for(const rows of [null,[],products.slice(1),[...products,products[0]],[products[0],products[0]],
    ...[{requestedS:86400},{id:2},{captureS:null},{receiptS:86460.1},{receiptS:null},{requestedS:-1},{status:'expired'}]
      .map(fields=>[{...products[0],...fields},products[1]])])
    assert.throws(()=>checkedProducts(rows,flight),/Products do not match/);
});
test('Archived milestones omit missing timestamps, retain equal epochs and sort by elapsed time',()=>{
  const {products}=example();
  assert.deepEqual(productMilestones(products[0]).map(x=>x.elapsedS),[0,9,12,25,50,70,70]);
  assert.deepEqual(productMilestones(products[1]).map(x=>x.event),['Request','Window closes','Deadline']);
});
test('The annual examples use unique scenario names and explicit known routes',()=>{
  assert.equal(Object.keys(annualExamples).length,5);
  for(const [route,name] of Object.entries(annualExamples)){
    assert.equal(annualExampleForName('Meridian · '+name),route);
  }
  assert.equal(annualExampleForName('Meridian · ../../private'),undefined);
});
