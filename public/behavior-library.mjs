// Portable templates contain formulas and input aliases, never executable code.
export function behaviorLibrary(){
  return [
    {id:'sequence',name:'Timed survey',stepSeconds:1,
      about:'Repeating acquisition, observation and recovery. Count completed passes. Use the Observe state to gate a sensor or spacecraft rule.',
      program:{version:1,states:['Acquire','Observe','Recover'],memory:{passes:0},
        rules:[{from:'Acquire',after:15,to:'Observe'},{from:'Observe',after:60,to:'Recover',set:{passes:'passes+1'}},
          {from:'Recover',after:30,to:'Acquire'}],signals:{recording:'mode==2'}}},
    {id:'operations',name:'Illumination and contact',stepSeconds:1,ports:['lit','visible'],
      about:'Bind lit to Full sunlight and visible to an independent access event. Require three seconds of continuous contact before observing. Compare each transition with the camera’s realized access.',
      program:{version:1,states:['Coast','Charge','Observe'],memory:{captures:0},
        rules:[{to:'Observe',when:'visible',hold:3},{from:'Observe',to:'Coast',when:'visible==0'},
          {from:'Coast',to:'Charge',when:'lit'},{from:'Charge',to:'Coast',when:'lit==0'}],
        enter:{Observe:{captures:'captures+1'}},signals:{payloadOn:'mode==3'}}},
    {id:'pid',name:'PID pointing servo',stepSeconds:.05,units:{angleDeg:'°',speed:'°/s',error:'°',command:'°/s²'},
      about:'A single-axis acceleration servo with bounded integral and output. A step command alternates every 30 seconds. The direction is expressed in TEME.',
      program:{version:1,states:['Follow'],constants:{kp:2,ki:.12,kd:2.4,limit:4},memory:{angleDeg:0,speed:0,sumError:0},
        signals:{setpoint:'if(mod(t,60)<30,15,-15)',error:'setpoint-angleDeg',command:'clamp(kp*error+ki*sumError-kd*speed,-limit,limit)'},
        update:{sumError:'clamp(sumError+dt*error,-20,20)',speed:'speed+dt*command',angleDeg:'angleDeg+dt*speed+dt^2*command/2'},
        vectors:{sight:['sin(angleDeg)',0,'cos(angleDeg)']}}},
    {id:'lqr',name:'LQR double integrator',stepSeconds:.05,
      about:'Continuous LQR gain for a unit double integrator with diagonal Q = (1, 1) and R = 1. Use state feedback on position and rate. The command is held between samples.',
      program:{version:1,states:['Stabilize'],constants:{kPosition:1,kRate:Math.sqrt(3)},memory:{position:1,speed:0},
        signals:{command:'-kPosition*position-kRate*speed',cost:'position^2+speed^2+command^2'},
        update:{position:'position+dt*speed+command*dt^2/2',speed:'speed+command*dt'}}},
    {id:'quaternion',name:'Quaternion stabilization',stepSeconds:.1,
      about:'A rigid body starts 30° from the identity orientation about Y. A shortest-arc PD law commands body torque. Feed zAxis and xAxis to aligned spacecraft pointing.',
      units:{wx:'rad/s',wy:'rad/s',wz:'rad/s',errorDeg:'°'},
      program:{version:1,states:['Slew','Locked'],constants:{kp:.12,kd:.55},
        plant:{inertia:[1,1.3,1.5],q:[0,Math.sin(Math.PI/12),0,Math.cos(Math.PI/12)],omega:[0,0,0],torque:['tx','ty','tz']},
        sense:{errorDeg:'2*acos(min(1,abs(qw)))'},
        rules:[{from:'Slew',when:'errorDeg<0.1',hold:2,to:'Locked'},{from:'Locked',when:'errorDeg>0.2',to:'Slew'}],
        signals:{gain:'if(qw<0,2*kp,-2*kp)',tx:'gain*qx-kd*wx',ty:'gain*qy-kd*wy',tz:'gain*qz-kd*wz'}}}
  ];
}

export function pythonTemplate(){
  return {id:'python',engine:'python',name:'Python · attitude feedback',stepSeconds:.05,units:{errorDeg:'°',torqueY:'N m',wy:'rad/s'},
    about:'Python commands a rigid body from a 30° initial error. Run Python to review the script and compute a trace. Inspect ticks, then save. Playback never executes code.',
    program:{version:1,states:['Slew','Locked'],constants:{kp:.12,kd:.55},memory:{stable:0},
      plant:{inertia:[1,1.3,1.5],q:[0,Math.sin(Math.PI/12),0,Math.cos(Math.PI/12)],omega:[0,0,0]},
      python:{channels:['errorDeg','torqueY'],directions:[],packages:[],seed:0,source:`import math

def step(sample, memory):
    q, omega = sample["q"], sample["omega"]
    c = sample["constants"]
    error = math.degrees(2 * math.acos(min(1, abs(q[3]))))
    gain = math.copysign(-2 * c["kp"], -q[3])
    torque = [gain * q[i] - c["kd"] * omega[i] for i in range(3)]
    memory["stable"] = memory["stable"] + 1 if error < 0.1 else 0
    locked = (memory["stable"] - 1) * sample["dt"] >= 2
    return {
        "mode": "Locked" if locked else "Slew",
        "values": {"errorDeg": error, "torqueY": torque[1]},
        "torque": torque
    }`}}};
}

export function pythonGuide(){
  const sample=pythonTemplate(),id='control';
  const add=(name,op,params,refs={controller:id})=>({action:'insert',kind:'component',id:name,spec:{name,op,params,refs}});
  return {id:'python-controller',title:'Custom Python attitude or sensor control · per-tick feedback and command replay',
    steps:['Use of_new for a fresh scenario or inspect an existing one. Preview and commit the example via of_commands at the current revision. No Python runs on import.',
      'Insert op behavior with params.engine python and program as JSON text. Bind refs by alias to independent scalar, event or TEME vector inputs. The optional plant accepts inertia, q and omega. Omit plant and torque for a state machine or sensor-only policy.',
      'Define step(sample, memory). The dict has tick, t, dt, utc_ms, mode (name), elapsed, inputs and constants. The plant adds q (xyzw), omega (rad/s), inertia (kg m²). Memory and globals persist across pages. Missing inputs suspend the tick.',
      'Return a dict with optional mode name, values keyed by python.channels, directions keyed by python.directions (TEME triples), and with a plant, torque (three N m). State outputs hold between ticks. Set python.packages to supported Python dependencies. No browser or network access.',
      'Call of_custom mode controllerPlan then controllerRun with id control and optional limits. Only the local operator can approve execution. Use of_wait then of_results for compact rows in summary.columns order. A missing row is the zero-based missing input index.',
      'Preview of_custom mode controllerApply with job and revision, then commit:true at the same revision. Use of_commands inspect mode explain on the controller or run a report. Changed inputs require a new approved run.',
      'Bind mode conditions to attitude rules or device pointingRules. Use a behaviorDirection as device command or workbench:<id> alignment. Timelines replay cached data. No immediate feedback through dependent Workbench consumers.'],
    sample,example:{version:1,commands:[
      add(id,'behavior',{engine:'python',stepSeconds:sample.stepSeconds,program:JSON.stringify(sample.program)},{}),
      add('locked','behaviorMode',{key:'Locked'}),add('errorDeg','behaviorValue',{key:'errorDeg',unit:'°'}),
      add('axisZ','behaviorDirection',{key:'zAxis'}),add('axisX','behaviorDirection',{key:'xAxis'}),
      {action:'insert',kind:'report',id:'control-log',spec:{name:'Python feedback',channels:[id,'locked','errorDeg','axisZ'],stepSeconds:.1}}
    ]}};
}

export function behaviorGuide(){
  const library=behaviorLibrary(),sample=library[0];
  const component=(id,op,params,refs={})=>({action:'insert',kind:'component',id,spec:{name:id,op,params,refs}});
  return {id:'behavior',title:'Behavior Workbench · state machines, timers, feedback controllers, PID, LQR and quaternion control',
    steps:['For arbitrary Python logic, call of_catalog section guides id python-controller for step(sample, memory) and the approved controller run protocol.',
      'Search of_catalog section examples for coordinated survey to try a working bus and camera with daylight, target access, calibration and eclipse modes.',
      'Insert a component op behavior. Bind refs by alias to scalar, vector, interval or condition IDs. Vectors expand to aliasX, aliasY and aliasZ. Supply params.program as JSON text, stepSeconds and engine auto, wasm or js.',
      'Program v1 uses states in one-based order, optional initial state name, numeric constants and memory. At each tick t in seconds, evaluate sense equations in order. Use mode, elapsed, tick and dt. Conditions are 0 or 1. Use nested if(), min(), max() and comparisons.',
      'First eligible rule wins. Fields are from, when, to, edge (level, rising or falling), hold and after in seconds, and set. On a transition run exit[old], set, enter[new] then ordered signals. Read transition (one-based or 0) and entered. Simultaneous update equations write memory for the next tick. vectors are named triples, normalized in TEME.',
      'Optional plant integrates body torque at each tick. Inertia is diagonal kg m², q is active xyzw, omega is body rad/s, torque expressions give N m. Read qx qy qz qw wx wy wz and xAxis yAxis zAxis. Only pure formulas compile to WASM.',
      'Insert behaviorMode, behaviorValue or behaviorDirection with refs.controller and params.key to expose channels. Use a mode as a device pointingRules when or spacecraft schedule conditionId, or use a direction as command or workbench:<id> alignment. Avoid same-tick feedback through consuming objects.',
      'Use of_commands inspect with request mode explain for a trace at time in UTC ms. Run a saved report via of_run for time series. Preview changes before commit. Reuse a library entry by serializing its program, rebinding ports and using its stepSeconds.'],
    library,example:{version:1,commands:[
      component('sequencer','behavior',{program:JSON.stringify(sample.program),stepSeconds:sample.stepSeconds}),
      component('observe','behaviorMode',{key:'Observe'},{controller:'sequencer'}),
      component('cycles','behaviorValue',{key:'passes',unit:'1'},{controller:'sequencer'}),
      {action:'insert',kind:'report',id:'sequence-log',spec:{name:'Survey log',channels:['sequencer','observe','cycles'],stepSeconds:1}}
    ]}};
}

// The same civil mission ships as a scenario and an editable MCP command example.
export function surveyCommands(start){
  const sat='sat:3000000701',end=start+1200000;
  const vehicle={action:'insert',kind:'vehicle',id:sat,spec:{kind:'ideal',epoch:start,name:'Survey',
    perigeeKm:550,inclination:51.6,anomaly:15.615872688076593,raan:331.4154844234457,propagator:'two-body'}};
  const point={action:'insert',kind:'point',id:'point:dc',spec:{label:'Washington DC',latitude:38.9,longitude:-77.036,heightKm:0}};
  const camera={action:'insert',kind:'device',id:'camera',spec:{parent:sat,target:point.id,kind:'sensor',name:'Camera',
    law:'nadir',mask:5,halfCone:5,rateDegS:3,acceleration:1,stepSeconds:.5,limitFrame:'body'}};
  const component=(id,op,params,refs={})=>({action:'insert',kind:'component',id,spec:{op,name:id,params,refs}});
  const program={version:1,states:['Sun','Eclipse','Survey','Calibrate'],memory:{captures:0},
   rules:[{to:'Calibrate',when:'cal'},{from:'Calibrate',to:'Sun',when:'min(1-cal,lit)'},{from:'Calibrate',to:'Eclipse',when:'1-max(cal,lit)'},{to:'Survey',when:'min(contact,1-cal)',hold:3},{to:'Sun',when:'min(lit,1-max(contact,cal))'},{to:'Eclipse',when:'1-max(lit,max(contact,cal))'}],
   enter:{Survey:{captures:'captures+1'}},signals:{payloadOn:'mode==3'}};
  const ctrl=component('supervisor','behavior',{stepSeconds:1,engine:'auto',program:JSON.stringify(program)},{lit:'sunlit',contact:'visibility',cal:'calibration'});
  const modes=program.states.map((key,i)=>component('mode'+(i+1),'behaviorMode',{key},{controller:'supervisor'}));
  const cmds=[vehicle,point,component('sunlit','sunlit',{},{satellite:sat}),component('visibility','access',{mask:5},{from:sat,to:point.id}),
   component('calibration','window',{startSeconds:400,endSeconds:460}),ctrl,...modes,component('visits','behaviorValue',{key:'captures'},{controller:'supervisor'})];
  const attitudeProgram={version:1,epoch:start,schedule:{start,end,mode:'priority',step:1},rules:[
   {name:'Survey',kind:'target',target:point.id,constrain:'normal',priority:8,conditionId:'mode3'},
   {name:'Calibrate',kind:'fixed',frame:'LVLH',roll:45,priority:9,conditionId:'mode4'},
   {name:'Charge',kind:'align',align:'sun',constrain:'normal',priority:4,conditionId:'mode1'},
   {name:'Rest',kind:'fixed',frame:'LVLH'}]};
  camera.spec.availability='mode3';
  camera.spec.pointingRules=[{when:'mode4',law:'velocity'},{when:'mode3',law:'target'}];
  cmds.push({...vehicle,action:'replace',spec:{...vehicle.spec,attitudeProgram,busRateDegS:2,busAcceleration:.5,busStepSeconds:.5}},
   camera,component('bus-mode','pointingRule',{},{satellite:sat}),component('bus-rate','busRate',{},{satellite:sat}),
   {action:'insert',kind:'report',id:'flight-log',spec:{name:'Coordinated survey',channels:['supervisor','bus-mode','camera-rule','visits','bus-rate','camera-mount-rate','camera-command-error','camera-visible','camera-pointing','camera'],stepSeconds:1}});
  return cmds;
}
