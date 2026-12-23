// Data only. Tool discovery must not load the numerical evaluator or runtime.
const field={type:'string',minLength:1};
const number={type:'number'};
const bounded={min:number,max:number};
const reference={output:field,column:field};
const object=(properties,required)=>({type:'object',additionalProperties:false,properties,required});
export const studySchema={
  description:'Evaluate declared parameters over a finite grid or reproducible uniform Monte Carlo sample. Optimize a numeric single-row output among cases satisfying every inclusive constraint.',
  ...object({
    mode:{type:'string',enum:['grid','monteCarlo']},
    seed:{type:'integer',minimum:0,maximum:4294967295,description:'Monte Carlo seed. Defaults to the analysis seed.'},
    count:{type:'integer',minimum:1,description:'Required trial count for Monte Carlo. Grid size is derived.'},
    variables:{type:'array',minItems:1,items:{
      description:'Use a list of distinct typed choices or numeric min and max. A grid range also needs a step count including both endpoints.',
      ...object({id:field,values:{type:'array',minItems:1,items:{}},...bounded,steps:{type:'integer',minimum:2}},['id'])
    }},
    objective:object({...reference,direction:{type:'string',enum:['min','max']}},['output','column','direction']),
    constraints:{type:'array',items:object({...reference,...bounded},['output','column'])}
  },['mode','variables','objective'])
};
