import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,generate,innerDimensions,dimensions} from './web/box/geometry.js';
import {modelPresets} from './web/box/models.js';
import {assemblyPlan} from './web/box/assembly.js';

test('vitrina booster: medidas interiores, ceja que entra en la boca y todo en acrílico',()=>{
 const s={...defaults,...modelPresets.booster,model:'booster'},parts=generate(s),by=id=>parts.find(p=>p.id===id),{W,D,H,t}=dimensions(s);
 assert.deepEqual(innerDimensions(s),{w:142,d:80,h:127});
 for(const id of['front','back','left','right','bottom','top','lid-lip'])assert.ok(by(id),id);
 assert.ok(parts.every(p=>p.material==='acrylic'));
 const lip=by('lid-lip'),lid=by('top');
 assert.equal(lid.w,W);assert.equal(lid.h,D);
 assert.ok(lip.w<W-2*t&&lip.w>W-2*t-2,'la ceja entra con poca holgura a lo ancho');
 assert.ok(lip.h<D-2*t&&lip.h>D-2*t-2,'la ceja entra con poca holgura a lo hondo');
 assert.equal(lip.frame.o[2],H-t);
});
test('vitrina booster: plan de armado completo',()=>{
 const s={...defaults,...modelPresets.booster,model:'booster'},parts=generate(s),plan=assemblyPlan(s,parts);
 assert.equal(plan.length,parts.length);
});
