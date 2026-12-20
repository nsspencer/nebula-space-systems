import * as library from '/assets/satellite.mjs';
import {workerDispatcher} from './worker-protocol.mjs';
import {analyzeLunar} from './lunar-study.mjs';
self.onmessage=workerDispatcher({
  analyze:(input,progress)=>analyzeLunar(input,library,{progress}),
  tables:async(input,progress)=>(await import('./automation-lunar.mjs')).lunarTables(input,library,progress)
});
