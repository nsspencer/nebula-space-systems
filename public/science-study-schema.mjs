// Data only. Tool discovery must not load the numerical evaluator or runtime.
import {solverSchema} from './science-solver-schema.mjs';
export const adaptiveModes=['gradient','pattern','differentialEvolution'];
export const designModes=['latin','sobol','centralComposite','sensitivity'];
export const studyModes=['grid','monteCarlo',...adaptiveModes,...designModes];
const field={type:'string',minLength:1};
const number={type:'number'};
const bounded={min:number,max:number};
const reference={output:field,column:field,statistic:{enum:['mean','min','max','sum','rms','last','rmse','mae','maxError']},
  reference:{type:'array',items:number,minItems:1},weights:{type:'array',items:{type:'number',minimum:0},minItems:1},
  missing:{enum:['fail','skip']},expression:{},unit:field};
const object=(properties,required)=>({type:'object',additionalProperties:false,properties,required});
const objective=object({...reference,direction:{type:'string',enum:['min','max']}},['direction']);
export const studySchema={
  description:'Optimize scalar ports, series statistics, weighted reference errors or workflow expressions under inclusive constraints. Add extra objectives for the feasible Pareto front.',
  ...object({
    mode:{type:'string',enum:studyModes},solver:solverSchema,diagnostics:{type:'boolean'},functions:{type:'object'},
    seed:{type:'integer',minimum:0,maximum:4294967295,description:'Monte Carlo seed. Defaults to the analysis seed.'},
    count:{type:'integer',minimum:1,description:'Samples, adaptive evaluation budget, base sensitivity samples or center replicates. Grid size is derived.'},
    variables:{type:'array',minItems:1,items:{
      description:'Use a list of distinct typed choices or numeric min and max. A grid range also needs a step count including both endpoints.',
      ...object({id:field,values:{type:'array',minItems:1,items:{}},...bounded,steps:{type:'integer',minimum:2}},['id'])
    }},
    objective,additionalObjectives:{type:'array',items:objective},
    constraints:{type:'array',items:object({...reference,...bounded},[])}
  },['mode','variables','objective'])
};
