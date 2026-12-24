// Shared tool discovery and form metadata. Algorithm dispatch is lazy.
const positive={type:'number',exclusiveMinimum:0};
export const solverSchema={
  type:'object',additionalProperties:false,required:[],
  description:'Bounded continuous optimization. Only supply controls used by the selected solver.',
  properties:{
    xtol:{...positive,maximum:1,default:1e-6,description:'Stop at this local search radius or population span, as a fraction of each variable range.'},
    ftol:{type:'number',minimum:0,default:1e-10,description:'Smallest significant improvement relative to max(1, previous magnitude, current magnitude).'},
    stallGenerations:{type:'integer',minimum:1,default:25,description:'Stop after this many successive iterations without significant improvement.'},
    initialStep:{...positive,maximum:1,default:0.2,description:'Gradient and pattern search radius as a fraction of each range.'},
    reduction:{...positive,exclusiveMaximum:1,default:0.5,description:'Gradient and pattern contraction factor after an unsuccessful trial.'},
    difference:{...positive,maximum:0.5,default:1e-5,description:'Gradient difference step as a fraction of each variable range.'},
    population:{type:'integer',minimum:4,description:'Differential evolution population. Defaults to eight per variable, at least eight.'},
    mutation:{...positive,maximum:2,default:0.8,description:'Differential evolution donor difference multiplier.'},
    crossover:{type:'number',minimum:0,maximum:1,default:0.9,description:'Differential evolution binomial crossover probability. At least one donor coordinate is used.'}
  }
};
