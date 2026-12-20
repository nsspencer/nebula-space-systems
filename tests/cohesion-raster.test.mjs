import assert from 'node:assert/strict';
import test from 'node:test';
import {drawDayRaster} from '../public/orbit-raster.mjs';

test('Both stored orders put the north pole at the top even on translated and zoomed maps',()=>{
  for(const southFirst of [true,false]){
    const image={first:southFirst?'south':'north'};
    let offset=9,scale=1.25,stack=[],draws=0;
    const ctx={
      save(){stack.push([offset,scale]);},
      restore(){[offset,scale]=stack.pop();},
      translate(x,y){offset+=scale*y;},
      scale(x,y){scale*=y;},
      drawImage(r,x,y,w,h){
        assert.equal(r,image);
        assert.equal(w,720);
        assert.equal(offset+scale*(y+(r.first==='south'?h:0)),9+1.25*(-123));
        assert.equal(offset+scale*(y+(r.first==='north'?h:0)),9+1.25*237);
        draws++;
      }
    };
    drawDayRaster(ctx,{image,southFirst},0,-123,720,360);
    assert.deepEqual([draws,offset,scale,stack.length],[1,9,1.25,0]);
  }
});
