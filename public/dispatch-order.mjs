// Negative means a goes first. Apply only after physical eligibility.
// Windows must use a consistent time scale in each call.
export const dispatchPolicies=Object.freeze({deadline:'Earliest deadline',priority:'Priority',
  smallest:'Smallest image',density:'Priority per byte'});
export function compareReady(policy,a,b){
  switch(policy){
    case 'deadline':return (a.deadline??a.deadlineS)-(b.deadline??b.deadlineS);
    case 'priority':return b.priority-a.priority;
    case 'smallest':return a.bytes-b.bytes;
    case 'density':return b.priority/b.bytes-a.priority/a.bytes;
    default:throw Error('Choose a scheduling policy.');
  }
}
export function dispatchQueue(before){
  const queue=[];
  return {
    get length(){return queue.length;},
    push(value){
      let i=queue.length;
      while(i>0){
        const p=(i-1)>>1;
        if(before(queue[p],value)<=0)break;
        queue[i]=queue[p];i=p;
      }
      queue[i]=value;
    },
    pop(){
      const first=queue[0],last=queue.pop();
      if(queue.length){
        let i=0;
        for(;;){
          let j=2*i+1;
          if(j>=queue.length)break;
          if(j+1<queue.length&&before(queue[j+1],queue[j])<0)j++;
          if(before(last,queue[j])<=0)break;
          queue[i]=queue[j];i=j;
        }
        queue[i]=last;
      }
      return first;
    }
  };
}
