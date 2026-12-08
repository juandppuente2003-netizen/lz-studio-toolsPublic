import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,generate,innerDimensions,dimensions} from './web/box/geometry.js';
import {modelPresets} from './web/box/models.js';
import {assemblyPlan} from './web/box/assembly.js';

test('vitrina booster: medidas interiores, tapa con peines que se levanta y todo en acrílico',()=>{
 const s={...defaults,...modelPresets.booster,model:'booster'},parts=generate(s),by=id=>parts.find(p=>p.id===id),{W,D,H,t}=dimensions(s);
 assert.deepEqual(innerDimensions(s),{w:142,d:80,h:127});
 for(const id of['front','back','left','right','bottom','top'])assert.ok(by(id),id);
 assert.equal(parts.length,6);
 assert.ok(parts.every(p=>p.material==='acrylic'));
 const lid=by('top');assert.ok(lid.p.length>4,'la tapa lleva peines');assert.equal(lid.motion,'slide');assert.deepEqual(lid.slideAxis,[0,0,1]);
 assert.ok(by('front').p.length>4,'las paredes llevan peines');
 // aunque se pida pegamento, la vitrina siempre lleva peines
 assert.ok(generate({...s,jointMode:'glue'}).find(p=>p.id==='top').p.length>4);
});
test('vitrina booster: plan de armado completo',()=>{
 const s={...defaults,...modelPresets.booster,model:'booster'},parts=generate(s),plan=assemblyPlan(s,parts);
 assert.equal(plan.length,parts.length);
});
