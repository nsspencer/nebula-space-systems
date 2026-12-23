// Data only. This module can be used for agent discovery without loading the evaluator.
const text = {type:'string',minLength:1};
const choices = (...values)=>({type:'string',enum:values});
const record = (properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const list = (items,minimum=0)=>({type:'array',items,minItems:minimum});

export function transformSchema(){
  const schema=record({
    version:{type:'integer',const:1},
    align:{...record({
      mode:choices('exact','nearest','previous','linear'),
      maxGapMs:{type:'number',minimum:0,description:'Required for non-exact matches. For linear, maximum full bracket span in milliseconds.'},
      join:choices('left','inner')
    },['mode']),description:'Match increasing UTC sample times to the first source. No extrapolation. Use sourceId.field for other sources.'},
    derive:list(record({
      id:text,name:text,formula:{...text,description:'Checked Studio scalar expression. t is elapsed seconds from the primary source epoch.'},
      refs:{type:'object',additionalProperties:text,description:'Variable name to column ID. Earlier expressions can be reused.'},
      unit:{...text,description:'Output unit. Omit for inferred SI units and degrees.'}
    },['id','formula'])),
    filters:list(record({
      column:text,op:choices('gt','ge','lt','le','eq','ne','missing','excluded','present'),
      value:{type:['number','string','boolean']},unit:text
    },['column','op'])),
    groupBy:{...list(text),uniqueItems:true},
    aggregates:list(record({
      id:text,name:text,op:choices('count','sum','mean','min','max','stddev','rms','first','last','missing','excluded','valid'),
      column:text,missing:choices('skip','propagate')
    },['id','op'])),
    select:list(record({column:text,unit:text,name:text,as:text},['column']),1),
    sort:list(record({column:text,direction:choices('asc','desc')},['column']))
  },['version']);
  schema.description='Nebula Space Systems tabular transform v1. Align, derive, require every filter, group and aggregate, sort stably with nulls last, then project and convert.';
  schema.examples=[
    {version:1,derive:[{id:'speed',formula:'hypot(x,y)',refs:{x:'vx',y:'vy'},unit:'km/s'}],
      filters:[{column:'speed',op:'ge',value:1000,unit:'m/s'}],groupBy:['vehicle'],
      aggregates:[{id:'n',op:'count'},{id:'average',op:'mean',column:'speed'}],
      select:[{column:'vehicle'},{column:'n'},{column:'average',name:'Mean speed',unit:'m/s'}],
      sort:[{column:'average',direction:'desc'}]},
    {version:1,align:{mode:'linear',maxGapMs:60000,join:'left'},
      derive:[{id:'delta',formula:'v-b',refs:{v:'range',b:'baseline.range'},unit:'m'}],
      select:[{column:'time'},{column:'delta'}]}
  ];
  return structuredClone(schema);
}
