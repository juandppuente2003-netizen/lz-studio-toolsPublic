import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,generate,dimensions,innerDimensions} from './web/box/geometry.js';
import {modelInfo,modelPresets} from './web/box/models.js';
import {arrange,freeze} from './web/box/layout-plus.js';
import {prepareK40Job,k40Preview,placeK40Job} from './web/box/k40-job.js';
import {mountK40} from './web/box/k40-control.js';
import {registerFont} from './web/box/text-shapes.js?v=1';
import {readFileSync} from 'node:fs';
for(const id of ['alfa-slab-one','pacifico','anton'])registerFont(id,readFileSync(new URL(`./web/box/fonts/${id}.woff`,import.meta.url)));

function example(extra={}){
 const state={...defaults,...extra},panels=generate(state),packed=arrange(panels,state);
 return {state,panels,packed,valid:true};
}
test('26 models × 3 layouts produce M2 snapshots for every sheet',()=>{
 let combinations=0;
 for(const model of Object.keys(modelInfo))for(const layoutMode of ['rows','compact','shared']){
  const app=example({...modelPresets[model],model,layoutMode});
  for(let sheet=0;sheet<app.packed.count;sheet++){
   const job=prepareK40Job(app,{sheet});assert.equal(job.board,'M2');assert.ok(job.paths.length);
   assert.ok(job.paths.every(p=>p.points.every(([x,y])=>x>=0&&y>=0&&x<=400&&y<=400)));
   let outer=false;for(const p of job.paths){if(p.role==='outer')outer=true;else assert.equal(outer,false);}
  }combinations++;
 }assert.equal(combinations,78);
});
test('overlap, outside, unplaced and invalid model block sending',()=>{
 const app=example(),positions=freeze(app.packed),[a,b]=app.panels;
 positions[b.id]={...positions[a.id]};
 const state={...app.state,placements:positions};assert.throws(()=>prepareK40Job({...app,state,packed:arrange(app.panels,state)}),/superpuestas/);
 positions[b.id]={...positions[a.id],x:-40};assert.throws(()=>prepareK40Job({...app,state,packed:arrange(app.panels,state)}),/fuera|superpuestas/);
 assert.throws(()=>prepareK40Job({...app,valid:false}),/válido/);
 assert.throws(()=>prepareK40Job({...app,packed:{...app.packed,unplaced:['x']}}),/sin acomodar/);
});
test('machine limits, empty sheets, numeric input and integer passes are enforced',()=>{
 const app=example();
 for(const options of [{bedWidth:300},{offsetX:1},{speed:Infinity},{speed:0},{passes:1.5},{sheet:0.5}])assert.throws(()=>prepareK40Job(app,options));
 assert.throws(()=>prepareK40Job({...app,packed:{...app.packed,count:2}},{sheet:1}),/vacía/);
});
test('kerf is preserved once, offsets transform coordinates without altering the source',()=>{
 const app=example({sheetW:300,sheetH:300}),before=JSON.stringify(app);
 const zero=prepareK40Job(app),shift=prepareK40Job(app,{offsetX:10,offsetY:20,passes:2});
 assert.equal(shift.paths[0].points[0][0],zero.paths[0].points[0][0]+10);
 assert.equal(shift.paths[0].points[0][1],zero.paths[0].points[0][1]+20);
 assert.equal(shift.summary.cutLengthMm,zero.summary.cutLengthMm*2);
 assert.equal(JSON.stringify(app),before);assert.match(k40Preview(shift),/viewBox="0 0 400 400"/);
});
test('UI: home, one jog per click, current origin, priority cancellation and remembered auto-connection',async()=>{
 const {JSDOM}=await import('jsdom');
 const dom=new JSDOM('<div class="export-actions"></div>',{url:'https://www.lzstudiotools.com/box/index.html'});
 const previous={document:globalThis.document,fetch:globalThis.fetch,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};globalThis.document=dom.window.document;
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;};
 let pollTick;globalThis.setInterval=fn=>{pollTick=fn;return 12345678;};globalThis.clearInterval=()=>{};
 const requests=[];let phase='idle',position=null,connected=false,operation=null,pending=null,oldBridge=false,delayRun=false,releaseRun;
 const info=()=>({protocol:'lz-k40-m2/v1',board:'M2',bed:{width:400,height:400},simulation:false,position,connected,operation,operationAccepted:phase==='idle'&&['home','jog'].includes(operation),sessionId:'test-session',features:oldBridge?[]:['persistent-pairing','disconnect','priority-stop','jog','current-origin','automatic-completion','pause-resume','automatic-cancel-recovery','rigid-registration','rapid-command-acceptance','rapid-frame-acceptance','timed-pulse','cancel-keeps-usb']});
 globalThis.fetch=async(url,options)=>{
  const path=new URL(url).pathname,body=options.body?JSON.parse(options.body):null;requests.push({path,body});
  if(path==='/connect')connected=true;
  if(path==='/prepare'){pending=body.origin==='current'?[...position]:[0,0];return {ok:true,json:async()=>({id:'test-job',...info()})};}
  if(path==='/motion'){operation=body.action;position=body.action==='home'?[0,0]:[position[0]+body.dx,position[1]+body.dy];phase='idle';}
  if(path==='/run'){phase='sent';position=null;operation='cut';if(delayRun){delayRun=false;await new Promise(resolve=>{releaseRun=resolve;});}}
  if(path==='/pause')phase='pausing';
  if(path==='/resume')phase='resuming';
  if(path==='/cancel'){phase='cancelling';position=null;pending=null;}
  if(path==='/acknowledge'){if(phase==='cancelled')connected=false;position=pending;phase='idle';}
  if(path==='/disconnect'){phase='idle';position=null;connected=false;}
  return {ok:true,json:async()=>({state:phase,message:'Estado '+phase,percent:100,...info()})};
 };
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 try{
  const app={...example(),onUpdate(){},setView(){}};const {dialog}=mountK40(app),$=id=>dialog.querySelector('#'+id),open=()=>dom.window.document.querySelector('#k40Open').click();
  open();$('k40Remember').checked=false;$('k40Token').value='test-code';$('k40Connect').click();await settle();
  assert.equal($('k40Confirm'),null);assert.equal($('k40Home').disabled,false);assert.equal($('k40Right').disabled,true);
  $('k40Home').click();$('k40Home').click();await settle();await settle();
  assert.equal(requests.filter(r=>r.path==='/motion').length,1);assert.equal($('k40Right').disabled,false);assert.match($('k40Position').textContent,/0.00/);
  assert.equal($('k40State').textContent,'ORDEN ACEPTADA');assert.equal($('k40Frame').disabled,false);
  $('k40TargetX').value='20';$('k40TargetY').value='30';$('k40Goto').click();await settle();await settle();
  assert.deepEqual(requests.filter(r=>r.path==='/motion').at(-1).body,{action:'goto',dx:20,dy:30,confirmed:true});
  $('k40Home').click();await settle();await settle();
  $('k40Down').click();await settle();await settle();assert.deepEqual(position,[0,5]);
  $('k40Up').click();await settle();await settle();assert.deepEqual(position,[0,0]);
  $('k40Right').click();$('k40Right').click();await settle();await settle();assert.deepEqual(position,[5,0]);
  $('k40UsePosition').click();assert.equal($('k40Origin').value,'current');assert.equal($('k40Run').disabled,false);
  $('k40Run').click();$('k40Run').click();await settle();await settle();
  assert.equal(requests.filter(r=>r.path==='/run').length,1);assert.equal(requests.find(r=>r.path==='/prepare').body.origin,'current');
  assert.equal($('k40Stop').disabled,false);assert.equal($('k40Acknowledge'),null);$('k40Close').click();assert.equal(dialog.open,true);
  $('k40Stop').click();$('k40Stop').click();await settle();
  assert.equal(requests.filter(r=>r.path==='/pause').length,1);assert.equal($('k40PausePanel').hidden,false);assert.equal($('k40Resume').disabled,true);
  phase='paused';await pollTick();await settle();assert.equal($('k40Resume').disabled,false);assert.equal($('k40Run').disabled,true);
  $('k40Resume').click();$('k40Resume').click();await settle();assert.equal(requests.filter(r=>r.path==='/resume').length,1);assert.equal(requests.filter(r=>r.path==='/run').length,1);
  phase='sent';await pollTick();await settle();assert.equal($('k40Stop').disabled,false);
  phase='idle';position=pending;await pollTick();await settle();assert.equal($('k40Right').disabled,false);assert.equal(requests.filter(r=>r.path==='/acknowledge').length,0);assert.equal($('k40Connect').disabled,true);assert.match($('k40Position').textContent,/5.00/);
  $('k40Origin').value='home';app.machineControl.setRemoteOwner(true);
  // v62: el celular elige el origen; el recorrido respeta exactamente el elegido.
  await app.machineControl.remoteCommand('jog',{dx:5,dy:5});
  await app.machineControl.remoteCommand('frame');
  assert.equal(requests.filter(r=>r.path==='/prepare').at(-1).body.origin,'home');
  phase='idle';position=pending;await pollTick();await settle();
  await app.machineControl.remoteCommand('origin',{value:'current'});assert.equal($('k40Origin').value,'current');
  await app.machineControl.remoteCommand('frame');
  assert.equal(requests.filter(r=>r.path==='/prepare').at(-1).body.origin,'current');
  phase='idle';position=pending;await pollTick();await settle();
  await app.machineControl.remoteCommand('cut');
  assert.equal(requests.filter(r=>r.path==='/prepare').at(-1).body.origin,'current');
  phase='idle';position=pending;await pollTick();await settle();app.machineControl.setRemoteOwner(false);
  delayRun=true;$('k40Run').click();await settle();
  assert.equal(typeof releaseRun,'function');assert.equal($('k40Stop').disabled,false);$('k40Stop').click();await settle();$('k40Cancel').click();await settle();assert.equal(phase,'cancelling');
  releaseRun();await settle();await settle();assert.equal($('k40Acknowledge'),null);assert.match($('k40Status').textContent,/cancelling/);
  phase='recovering';await pollTick();await settle();assert.equal($('k40Run').disabled,true);
  phase='idle';connected=false;await pollTick();await settle();assert.equal($('k40Reconnect').hidden,false);assert.equal(requests.filter(r=>r.path==='/acknowledge').length,0);
  $('k40Reconnect').click();await settle();assert.equal(connected,true);assert.equal($('k40Right').disabled,true);
  $('k40Close').click();await settle();assert.equal(dialog.open,false);
  open();$('k40Origin').value='home';$('k40Origin').dispatchEvent(new dom.window.Event('input'));$('k40Token').value='remembered-code';$('k40Remember').checked=true;$('k40Connect').click();await settle();
  assert.equal(dom.window.localStorage.getItem('lzbox-k40-pairing-v1'),'remembered-code');$('k40Close').click();await settle();assert.equal(dialog.open,false);
  const sends=requests.filter(r=>r.path==='/run'||r.path==='/motion').length,connections=requests.filter(r=>r.path==='/connect').length;
  open();await settle();await settle();assert.equal(requests.filter(r=>r.path==='/connect').length,connections+1);assert.equal(requests.filter(r=>r.path==='/run'||r.path==='/motion').length,sends);assert.equal($('k40Confirm'),null);
  $('k40Forget').click();await settle();await settle();assert.equal(dom.window.localStorage.getItem('lzbox-k40-pairing-v1'),null);$('k40Close').click();
  oldBridge=true;open();$('k40Token').value='old-code';const attempts=requests.filter(r=>r.path==='/connect').length;$('k40Connect').click();await settle();assert.equal(requests.filter(r=>r.path==='/connect').length,attempts);assert.match($('k40Status').textContent,/Actualiza/);$('k40Close').click();
 }finally{globalThis.document=previous.document;globalThis.fetch=previous.fetch;globalThis.setInterval=previous.setInterval;globalThis.clearInterval=previous.clearInterval;dom.window.close();}
});

test('WebUSB probe filters CH341, claims/releases it and sends no device commands',async()=>{
 const {probeM2USB}=await import('./web/box/k40-usb.js');
 const calls=[];
 const device={vendorId:0x1a86,productId:0x5512,productName:'CH341',opened:false,
  configuration:{interfaces:[{interfaceNumber:0,alternates:[{endpoints:[{type:'bulk',direction:'out'},{type:'bulk',direction:'in'}]}]}]},
  async open(){calls.push('open');this.opened=true;},async claimInterface(n){calls.push('claim:'+n);},async releaseInterface(n){calls.push('release:'+n);},async close(){calls.push('close');this.opened=false;}
 };
 const usb={async requestDevice(options){assert.deepEqual(options.filters,[{vendorId:0x1a86,productId:0x5512}]);return device;}};
 const result=await probeM2USB(usb);assert.equal(result.vendorId,0x1a86);assert.deepEqual(calls,['open','claim:0','release:0','close']);
 calls.length=0;device.claimInterface=async()=>{throw Object.assign(Error('busy'),{name:'NetworkError'});};
 await assert.rejects(()=>probeM2USB(usb),/WinUSB/);assert.deepEqual(calls,['open','close']);
 await assert.rejects(()=>probeM2USB(undefined),/WebUSB/);
 await assert.rejects(()=>probeM2USB({requestDevice:async()=>{throw Object.assign(Error(),{name:'NotFoundError'});}}),/No seleccionaste/);
});

test('Current-origin preview aligns actual design bounds and rejects overflow',()=>{
 const original=prepareK40Job(example()),placed=placeK40Job(original,[10,20]);
 for(const axis of [0,1])assert.equal(Math.min(...placed.paths.flatMap(path=>path.points.map(p=>p[axis]))),[10,20][axis]);
 assert.throws(()=>placeK40Job(original,null),/Home/);assert.throws(()=>placeK40Job(original,[399,399]),/excede/);
 assert.notEqual(placed.paths,original.paths);
});
test('v62: archivo importado — sin envíos automáticos, trabajo armado solo al pulsar, problemas bloquean y conector 0.6.4 limita',async()=>{
 const {JSDOM}=await import('jsdom');
 const dom=new JSDOM('<div class="export-actions"></div>',{url:'https://www.lzstudiotools.com/box/index.html'});
 const previous={document:globalThis.document,fetch:globalThis.fetch,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};globalThis.document=dom.window.document;
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 globalThis.setInterval=()=>1;globalThis.clearInterval=()=>{};
 const requests=[];let features=['persistent-pairing','disconnect','priority-stop','jog','current-origin','automatic-completion','pause-resume','automatic-cancel-recovery','rigid-registration','rapid-command-acceptance','rapid-frame-acceptance','timed-pulse','cancel-keeps-usb','operations-v2','raster-1bit','job-outcome'];
 const info=()=>({protocol:'lz-k40-m2/v1',board:'M2',bed:{width:400,height:400},simulation:true,position:[0,0],connected:true,sessionId:'s',features});
 globalThis.fetch=async(url,options)=>{const path=new URL(url).pathname,body=options.body?JSON.parse(options.body):null;requests.push({path,body});
  if(path==='/prepare')return {ok:true,json:async()=>({id:'job',...info()})};
  if(path==='/run')return {ok:true,json:async()=>({state:'simulated',message:'sim',...info()})};
  if(path==='/acknowledge')return {ok:true,json:async()=>({state:'idle',message:'ok',outcome:{operation:'cut',result:'simulated'},...info()})};
  return {ok:true,json:async()=>({state:'idle',message:'ok',...info()})};};
 const settle=()=>new Promise(r=>setImmediate(r));
 let problem='',built=0;
 const source={isActive:()=>true,name:()=>'Placa',describe:()=>({preview:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"></svg>',compact:'<svg xmlns="http://www.w3.org/2000/svg"></svg>',summary:'Placa · Tiempo estimado: 10 s.',seconds:10,problem}),
  support:f=>f.includes('operations-v2')?{ok:true}:{ok:false,message:'Actualiza a 0.7.0'},buildJob:async()=>{built++;return {protocol:'lz-k40-m2/v2',board:'M2',bed:{width:400,height:400},name:'Placa',operations:[{type:'vector',name:'Corte',speed:10,passes:1,paths:[{points:[[0,0],[10,0]],closed:false}]}]};}};
 try{
  const app={...example(),onUpdate(){},setView(){}};const {dialog}=mountK40(app,{jobSource:source}),$=id=>dialog.querySelector('#'+id);
  dom.window.document.querySelector('#k40Open').click();$('k40Remember').checked=false;$('k40Token').value='x';$('k40Connect').click();await settle();await settle();
  app.machineControl.refresh(true);
  assert.equal(built,0,'abrir y previsualizar no arma ni envía el trabajo');assert.equal(requests.filter(r=>r.path==='/prepare').length,0);
  assert.equal($('k40Run').disabled,false);assert.match($('k40Summary').textContent,/Placa/);
  $('k40Run').click();$('k40Run').click();for(let i=0;i<6;i++)await settle();
  assert.equal(built,1);assert.equal(requests.filter(r=>r.path==='/prepare').length,1,'sin envíos duplicados');
  assert.equal(requests.find(r=>r.path==='/prepare').body.job.protocol,'lz-k40-m2/v2');
  assert.equal($('k40State').textContent,'SIMULACIÓN TERMINADA');
  problem='El diseño sale de la cama.';app.machineControl.refresh(true);assert.equal($('k40Run').disabled,true);assert.equal($('k40Frame').disabled,true);
  problem='';features=features.filter(f=>f!=='operations-v2');$('k40Disconnect').click();await settle();$('k40Connect').click();await settle();await settle();app.machineControl.refresh(true);
  assert.equal($('k40Run').disabled,true);assert.match($('k40Status').textContent,/0\.7\.\d/);
 }finally{dom.window.close();Object.assign(globalThis,previous);}
});
test('altar de muertos: 2–7 niveles, ranuras cerradas por pieza, retablo opcional y validación',()=>{
 const base={...defaults,...modelPresets.altar,model:'altar'};
 for(const extra of [{},{levels:2},{levels:4,height:260,depth:240,archRise:90},{archRise:0},{decoration:false,altarPhoto:false},{levels:7,height:385,depth:330,width:330,archRise:0,sheetW:600,sheetH:600}]){
  const s={...base,...extra},parts=generate(s),N=s.levels,left=parts.find(p=>p.id==='left'),members=parts.filter(p=>!['left','right'].includes(p.id));
  assert.equal(members.length,2*N+1);
  const tabCount=members.reduce((n,p)=>n+(p.p.filter(([x,y])=>Math.abs(x)<1e-9&&y<s.height-1e-6).length/2),0);
  assert.equal(left.jointHoles.length,tabCount,'una ranura por pestaña');
  assert.ok(members.every(p=>p.connections.includes('left')&&p.connections.includes('right')));
  const back=parts.find(p=>p.id==='back');assert.equal(back.h>s.height,s.archRise>0);
  if(extra.decoration===false&&extra.altarPhoto===false)assert.equal(back.holes.length,0);
  if(!extra.sheetW){const app=example(s);assert.ok(prepareK40Job(app,{sheet:0}).paths.length);}
 }
 assert.throws(()=>generate({...base,levels:8}),/2 a 7 niveles/);
 assert.throws(()=>generate({...base,measure:'inner'}),/exteriores/);
 assert.throws(()=>generate({...base,levels:7}),/fondo|alto/);
});
test('modo liso con pegamento: paneles sin peines en los modelos aptos y sin efecto en los demás',async()=>{
 const {glueModels,glueReady,modelPresets:mp}=await import('./web/box/models.js');
 const s={...defaults,model:'box',width:180,depth:120,height:100,thickness:3,jointMode:'glue'},parts=generate(s),t=3,by=id=>parts.find(p=>p.id===id);
 const box=p=>{const xs=p.p.map(v=>v[0]),ys=p.p.map(v=>v[1]);return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];};
 for(const p of parts)assert.equal(p.p.length,4,p.id+' debe ser un rectángulo liso');
 assert.deepEqual(box(by('front')),[0,0,180,100]);assert.deepEqual(box(by('left')),[t,0,120-t,100]);assert.deepEqual(box(by('bottom')),[t,t,180-t,120-t]);
 for(const m of glueModels){const q={...defaults,...(mp[m]||{}),model:m};const a=generate({...q,jointMode:'finger'}),b=generate({...q,jointMode:'glue'});const v=ps=>ps.reduce((n,p)=>n+p.p.length,0);assert.ok(v(b)<v(a),m);assert.equal(a.length,b.length,m);}
 for(const m of['sliding','bridge','bag','altar']){const q={...defaults,...(mp[m]||{}),model:m};assert.equal(glueReady(q),false);assert.deepEqual(generate({...q,jointMode:'glue'}).map(p=>p.p),generate({...q,jointMode:'finger'}).map(p=>p.p),m);}
 assert.equal(glueReady({...defaults,model:'box',shape:'hex'}),false);
});
test('terrario: uniones interiores, puerta en su canal, sin rendijas y ventilación fina',()=>{
 const s={...defaults,...modelPresets.terrarium,model:'terrarium'},parts=generate(s),by=id=>parts.find(p=>p.id===id),t=+s.thickness;
 for(const id of['front','back','left','right','bottom','top','terr-dam','terr-rail-left','terr-rail-right','terr-door','terr-pin'])assert.ok(by(id),id);
 assert.ok(parts.every(p=>p.material==='acrylic'));
 const door=by('terr-door'),dam=by('terr-dam');assert.equal(door.frame.o[1],dam.frame.o[1]);assert.ok(Math.abs(door.frame.o[2]-(dam.frame.o[2]+dam.h))<1e-9,'la puerta descansa en la parte fija');
 const top=by('top'),gapFront=top.frame.o[1]+Math.min(...top.p.map(v=>v[1]))-door.frame.o[1];assert.ok(gapFront>0&&gapFront<1,'ranura de la tapa ajustada a la puerta');
 const vents=by('left').holes.filter(h=>h.length===12);assert.ok(vents.length>20);for(const h of vents){const xs=h.map(v=>v[0]);assert.ok(Math.max(...xs)-Math.min(...xs)<=2+1e-9);}
 assert.throws(()=>generate({...s,ventHole:3}),/ventilación/);
 {const bp=by('bottom'),xs=bp.p.map(v=>v[0]);assert.ok(Math.min(...xs)===0&&bp.frame.o[2]>0,'base por dentro, levantada, con pestañas a los laterales');assert.ok(by('left').p.length>8,'laterales con peines en las esquinas');}
 {const dam=by('terr-dam'),zs=dam.p.map(v=>v[1]);assert.ok(dam.p.length>4,'la parte fija lleva dientes');assert.equal(Math.min(...zs),0);const bottom=by('bottom');assert.ok(bottom.p.length>generate({...s,width:+s.width}).find(p=>p.id==='bottom').p.length-1,'base con muescas');}
 for(const [id,side] of[['terr-rail-left','left'],['terr-rail-right','right']]){const r=by(id),xs=r.p.map(v=>v[0]);assert.ok(Math.max(...xs)-Math.min(...xs)>r.w-1e-9-0,'riel con dientes');const slots=by(side).holes.filter(h=>h.length===4&&Math.abs(Math.min(...h.map(v=>v[0]))-(r.frame.o[1]-t-Math.max(+s.clearance,.3)/2))<1e-9);assert.equal(slots.length,2,'dos ranuras del riel en '+side);}
});
test('caja con tapa completa: base por dentro, tapa de todo el fondo y medidas libres',()=>{
 for(const extra of[{},{width:120,depth:90,height:70},{width:300,depth:200,height:150,clearance:.2}]){
  const s={...defaults,...modelPresets.lidbox,model:'lidbox',...extra},parts=generate(s),by=id=>parts.find(p=>p.id===id),d=dimensions(s);
  assert.deepEqual([d.W,d.D,d.H],[+s.width,+s.depth,+s.height]);
  for(const id of['front','back','left','right','bottom','hinged-lid'])assert.ok(by(id),id);assert.ok(!by('rear-header'));
  const b=by('bottom');assert.ok(b.frame.o[2]>0);for(const id of['left','right']){const w=by(id);assert.ok(w.holes.length>=3,'ranuras de base + pivote en '+id);}
 }
});
test('caja para termo: tapa completa sin puente y tipos de termo predefinidos',async()=>{
 const {thermosTypes,modelPresets:mp}=await import('./web/box/models.js');
 for(const p of Object.values(thermosTypes)){const s={...defaults,...mp.thermos,...p,model:'thermos'},parts=generate(s),d=dimensions(s),lid=parts.find(x=>x.id==='hinged-lid'),h=lid.hinge;
  assert.ok(!parts.find(x=>x.id==='rear-header'));
  const end=h.axisY+h.tail,reach=Math.hypot(h.tail,d.t/2);assert.ok(end<d.D-d.t,'la tapa no toca el fondo cerrada');assert.ok(h.axisY+reach<d.D-d.t+1e-9,'la cola libra el fondo al girar');
  const left=parts.find(x=>x.id==='left'),xs=left.holes[0].map(v=>v[0]);assert.ok(Math.max(...xs)<=d.D-d.t-2*d.t+1e-6,'alma de MDF entre pivote y fondo');}
});
test('caja para termo: caja calculada, plaquita con hueco del termo y ranuras en las cuatro paredes',()=>{
 const base={...defaults,...modelPresets.thermos,model:'thermos'};
 for(const extra of [{},{thermosLength:260,thermosTop:75,thermosBottom:75,thermosGap:15,thermosLevel:45},{thickness:5,clearance:.2,thermosFit:3,thermosGap:16}]){
  const s={...base,...extra},parts=generate(s),d=dimensions(s),t=+s.thickness,ins=parts.find(p=>p.id==='thermos-insert');
  assert.ok(ins&&parts.find(p=>p.id==='hinged-lid'));
  assert.ok(Math.abs(d.W-(s.thermosLength+2*s.thermosFit+2*s.thermosGap+2*t))<1e-9);
  const xs=ins.holes[0].map(v=>v[0]),ys=ins.holes[0].map(v=>v[1]);
  assert.ok(Math.abs(Math.max(...xs)-Math.min(...xs)-(s.thermosLength+2*s.thermosFit))<1e-9);
  assert.ok(Math.max(...ys)-Math.min(...ys)<=Math.max(s.thermosTop,s.thermosBottom)+2*s.thermosFit+1e-9);
  for(const id of['front','back']){const w=parts.find(p=>p.id===id);assert.ok(w.holes.length<=1,'sin ranuras de plaquita en '+id);}
  const ribs=parts.filter(p=>p.id.startsWith('thermos-rib-')),zp=ins.frame.o[2],sf=Math.max(+s.clearance,.3);assert.equal(ribs.length,2);
  for(const r of ribs){const zs=r.p.map(v=>v[1]);assert.ok(Math.abs(Math.max(...zs)-zp)<1e-9,'la costilla llega a la plaquita');assert.equal(Math.min(...zs),0);}
  const bottom=parts.find(p=>p.id==='bottom'),slots=bottom.holes.slice(-4);for(const h of slots){const ys=h.map(v=>v[1]);assert.ok(Math.abs(Math.max(...ys)-Math.min(...ys)-(t+sf))<1e-9);}
  const ixs=ins.p.map(v=>v[0]);assert.ok(Math.abs(Math.max(...ixs)-Math.min(...ixs)-(d.W-2*t-2*(s.thermosSlack??.6)))<1e-9,'plaquita suelta con holgura');
  const inner=innerDimensions(s);assert.ok(inner.h>=Math.max(s.thermosTop,s.thermosBottom)+s.thermosFit);
 }
 assert.throws(()=>generate({...base,thermosGap:4}),/espacio/);
 assert.throws(()=>generate({...base,thermosSlack:3}),/holgura de la plaquita/);
 assert.throws(()=>generate({...base,thermosPlateZ:95}),/plaquita/);
 const bottle={...base,thermosShape:'bottle',thermosLength:300,bottleBody:75,bottleNeck:28,bottleNeckLength:90},bp=generate(bottle),bh=bp.find(p=>p.id==='thermos-insert').holes[0],bys=bh.map(v=>v[1]);
 assert.ok(Math.max(...bys)-Math.min(...bys)<=75+2*bottle.thermosFit+1e-9);assert.ok(bh.length>8,'el hueco sigue cuerpo y cuello');
 const rect={...base,thermosShape:'rect',thermosLength:150,objWidth:90,objHeight:50},rh=generate(rect).find(p=>p.id==='thermos-insert').holes[0],rys=rh.map(v=>v[1]);assert.ok(Math.abs(Math.max(...rys)-Math.min(...rys)-(90+2*rect.thermosFit))<1e-9);
 const custom={...base,thermosBoxMode:'custom',width:260,depth:150,height:130,thermosPlateZ:40},cd=dimensions(custom);assert.deepEqual([cd.W,cd.D,cd.H],[260,150,130]);assert.ok(generate(custom).find(p=>p.id==='thermos-insert').frame.o[2]===40);
 assert.throws(()=>generate({...base,thermosBoxMode:'custom',width:150,depth:100,height:80}),/al menos/);
});
test('placa con base: ranura = espesor + holgura del centro, pestaña capturada y validación',()=>{
 const base={...defaults,...modelPresets.plaque,model:'plaque'};
 for(const extra of [{},{thickness:5,clearance:.2,plaqueMargin:10,plaqueRadius:6},{plaqueMaterial:'mdf'}]){
  const s={...base,...extra},parts=generate(s),b=parts.find(p=>p.id==='base'),p=parts.find(p=>p.id==='plaque'),slot=b.holes[0],ys=slot.map(v=>v[1]);
  assert.equal(parts.length,2);assert.ok(Math.abs(Math.max(...ys)-Math.min(...ys)-(+s.thickness+Math.max(+s.clearance,+s.slotFit)))<1e-5);
  const tab=p.p.filter(([,y])=>y===0).map(([x])=>x),xs=slot.map(v=>v[0]);assert.ok(Math.abs((Math.max(...xs)-Math.min(...xs))-(Math.max(...tab)-Math.min(...tab))-Math.max(+s.clearance,+s.slotFit))<1e-5);
  assert.equal(p.material,s.plaqueMaterial==='mdf'?undefined:'acrylic');
 }
 assert.throws(()=>generate({...base,depth:12}),/fondo|espesor/);
});
test('base para termo: piezas, armado, agujeros de la mesa y marcas',async()=>{
 const {termoBaseTypes}=await import('./web/box/termobase-model.js'),{assemblyPlan}=await import('./web/box/assembly.js'),{ringSelfIntersects,layout}=await import('./web/box/geometry.js');
 const base={...defaults,...modelPresets.termobase,model:'termobase',tbStyle:'full',tbMount:'slots',tbTop:128},small={tbStyle:'compact',tbTop:118},area=r=>r.reduce((a,b,i)=>{const c=r[(i+1)%r.length];return a+b[0]*c[1]-c[0]*b[1];},0);
 for(const p of Object.values(termoBaseTypes))for(const extra of[{},{thickness:5},{tbMount:'grid',tbPitchX:50,tbPitchY:25},{kerf:.6},{...small,tbMount:'none'},{...small,tbMount:'slots'},{...small,tbMount:'grid',tbPitchX:25},{...small,tbMount:'none',kerf:.6,thickness:5}]){
  const s={...base,...p,...extra},parts=generate(s),d=dimensions(s);assert.equal(parts.length,s.tbStyle==='compact'?(s.tbMount==='none'?4:5):s.thickness===5?9:12);for(const q of parts)for(const c of q.connections)assert.ok(parts.some(x=>x.id===c),c);assert.equal(assemblyPlan(s,parts).length,parts.length);
  for(const q of parts){for(const r of[q.p,...q.holes]){assert.ok(area(r)>0,q.id);assert.ok(!ringSelfIntersects(r),q.id);}
   for(const[u,v]of q.p)for(const n of[0,d.t])q.frame.o.forEach((o,i)=>{const w=o+u*q.frame.u[i]+v*q.frame.v[i]+n*q.frame.n[i];assert.ok(w>-1e-6&&w<[d.W,d.D,d.H][i]+1e-6,`${q.id} dentro de la envolvente`);});assert.ok(q.engrave.areas.length,q.id+' lleva marca');}
  layout(parts,s);
 }
 assert.throws(()=>generate({...base,tbMount:'four',tbDx:100,tbDy:60}),/chocan/);assert.throws(()=>generate({...base,tbMouth:10}),/boca/);
});
test('la probeta manda: toda ranura cerrada usa la holgura del centro, en todos los modelos y con cualquier grosor',async()=>{
 const {coupon,compensate}=await import('./web/box/geometry.js'),{modelInfo}=await import('./web/box/models.js'),{termoBaseTypes}=await import('./web/box/termobase-model.js');
 const box=r=>{const X=r.map(p=>p[0]),Y=r.map(p=>p[1]);return[Math.max(...X)-Math.min(...X),Math.max(...Y)-Math.min(...Y)];};let checked=0;
 for(const cal of[{thickness:3,clearance:0,slotFit:.3,kerf:.15},{thickness:2.75,clearance:.05,slotFit:.1,kerf:.2},{thickness:3.1,clearance:0,slotFit:0,kerf:.1},{thickness:3,clearance:.1,slotFit:.45,kerf:.3}]){
  const t=cal.thickness,want=Math.max(cal.clearance,cal.slotFit),probe=coupon({...defaults,...cal}),slot=probe.find(p=>p.id==='test-b').holes[0];assert.equal(probe.length,2);assert.ok(probe.reduce((n,p)=>n+p.w*p.h,0)<900,'probeta chica');{const w=probe[0].w/3,near=(p,x)=>p.p.some(v=>Math.abs(v[0]-x)<1e-3);/* dientes: misma holgura de orilla */assert.ok(near(probe[0],w-cal.clearance/2)&&near(probe[1],w+cal.clearance/2));}
  assert.ok(Math.abs(Math.min(...box(slot))-t-want)<1e-6);const cutProbe=Math.min(...box(compensate(slot,-cal.kerf/2)));
  const cases=Object.keys(modelInfo).filter(m=>m!=='letters').map(m=>[m,{}]);cases.push(['box',{jointMode:'internal',type:'closed'}],['tray',{jointMode:'internal'}],['box',{grid:{enabled:true,cols:2,rows:2,height:60,x:[],y:[],removed:[]}}],['termobase',{tbStyle:'full',tbMount:'slots',tbTop:128}],['termobase',{tbMount:'slots'}],['termobase',{tbMount:'slots',...termoBaseTypes.yeti30}]);
  for(const[m,x]of cases){const s={...defaults,...modelPresets[m],model:m,...cal,...x};let parts;try{parts=generate(s);}catch(e){if(m==='sliding'&&/guías/.test(e.message)){parts=generate({...s,railWidth:20});}else throw Error(`${m} ${JSON.stringify(x)} ${t}: ${e.message}`);}
   for(const p of parts)for(const i of p.jointHoles||[]){const h=p.holes[i];if(h.length>40)continue;/* pernos */
    const sides=h.map((a,k)=>{const b=h[(k+1)%h.length];return Math.hypot(b[0]-a[0],b[1]-a[1]);}),dims=h.length===4?sides:box(h),cut=box(compensate(h,-cal.kerf/2));
    const special=(m==='sliding'||m==='showcase')&&dims.some(v=>Math.abs(v-t-.3)<.01)||m==='terrarium'&&dims.some(v=>Math.abs(v-t-.6-Math.max(0,cal.clearance))<.02);if(special)continue;/* guías y pasador que deslizan */
    const twin=m==='termobase'&&dims.some(v=>Math.abs(v-2*t-want)<.01);if(twin)continue;/* dos costillas juntas */
    assert.ok(dims.some(v=>Math.abs(v-t-want)<.01),`${m} ${JSON.stringify(x)} ${p.id}: ranura ${dims.map(v=>(v-t).toFixed(2))} sobre el grosor; la probeta usa ${want}`);if(h.length===4&&!['bag','heart'].includes(m))assert.ok(cut.some(v=>Math.abs(v-cutProbe)<.01),`${m} ${p.id}: ya cortada no mide lo que la probeta`);checked++;}
   // Cruces a media madera (base para termo y divisiones): misma holgura.
   for(const p of parts.filter(p=>p.role==='compartment-divider'||m==='termobase'&&/larguero|costilla/.test(p.id))){const r=p.p,n=r.length;let found=0;const horiz=r.map((a,k)=>[a,r[(k+1)%n]]).filter(([a,b])=>Math.abs(a[0]-b[0])<1e-6&&Math.abs(a[1]-b[1])>t*1.4);for(const A of horiz)for(const B of horiz)if(Math.abs(B[0][0]-A[0][0]-t-want)<.006)found++;const crossed=m==='termobase'||r.length>12;if(crossed)assert.ok(found>=1,`${m} ${p.id}: el cruce no usa la holgura de la probeta`);}
  }
 }
 assert.ok(checked>900,String(checked));
});
