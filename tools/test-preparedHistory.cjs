const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const {createPreparedJsaRuntime}=require('../modules/wellbuilt-platform/preparedJsa');
function leaf(file){const m={exports:{}};new Function('module','exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText)(m,m.exports);return m.exports;}
const {projectPreparedJsaHistory,mergePreparedHistory}=leaf('services/preparedJsaHistory.ts');
function fixture(deliver){
 const disk=new Map(),owner={uid:'uid',companyId:'company',driverId:'driver',grantId:'login'};let now=100,count=0;
 const a={contentHash:'hash',steps:[{id:'s',title:'Original frozen assessment',items:[]}],preparedItems:[{id:'p'}],ppeItems:[]};
 const g={version:1,id:'a'.repeat(64),companyId:'company',driverId:'driver',shiftId:'2026-11-01_090000',binding:{jsaPeriodId:'period'},issuedAtMs:1,expiresAtMs:1000,mode:'per_job',allowAcknowledge:true,operators:['Operator'],assessments:[a]};
 const runtime=createPreparedJsaRuntime({owner:async()=>owner,now:()=>now,mint:async()=>String(++count).padStart(43,'r'),hash:async()=>'',call:async body=>body.operation==='commit'&&deliver?deliver(body):({version:1,grant:g}),
 store:{keys:async()=>[...disk.keys()],read:async k=>disk.get(k)||null,write:async(k,v)=>{disk.set(k,v);},writeBatch:async rows=>rows.forEach(r=>disk.set(r.key,r.value))}});
 return {runtime,disk,g,a,owner,setNow:n=>now=n};
}
test('November signed read remains in historical list after end, expiry, login refresh and restart; ACK is not a second signature',async()=>{
 const f=fixture();await f.runtime.preload();await f.runtime.request({jobRef:'job',operator:'Operator',wellName:'Well 1',jobType:'Water'});
 await f.runtime.record('job','Operator','read',{assessmentHash:'hash',snapshot:{printedName:'Driver',stepsAcknowledged:true,stepAcks:{s:true},prepared:{p:true},signature:{mimeType:'image/png',data:'iVBORw0KGgo='},formDate:'2026-11-01'}});
 await f.runtime.record('job2','Operator','acknowledged');await f.runtime.endShift(f.g.shiftId);f.setNow(2000);f.owner.grantId='refreshed-login';
 const before=[...f.disk.entries()],reports=projectPreparedJsaHistory(await f.runtime.history(),f.owner);
 assert.equal(reports.length,1);assert.equal(reports[0].date,'2026-11-01');assert.equal(reports[0].wellName,'Well 1');
 assert.equal(reports[0].assessmentSteps[0].title,'Original frozen assessment');assert.equal(reports[0].signatureImage,'data:image/png;base64,iVBORw0KGgo=');
 assert.equal(reports[0].workflow,'prepared');assert.equal(reports[0].coveredJobs.length,2);assert.deepEqual([...f.disk.entries()],before);
 await assert.rejects(f.runtime.inspect('job','Operator')); // history never authorizes a new job
 f.owner.driverId='foreign';assert.deepEqual(await f.runtime.history(),[]);
});
test('local frozen assessment wins over cloud authored-only projection, without duplicating or changing legacy records',()=>{
 const legacy={id:'legacy',signatureImage:'old',workflow:'standalone'},cached={id:'signed',assessmentArchiveUnavailable:true},local={id:'signed',assessmentSteps:[{title:'Frozen'}]};
 const rows=mergePreparedHistory([legacy],[cached],[local]);assert.equal(rows.length,2);assert.equal(rows.find(r=>r.id==='signed'),local);assert.equal(rows.find(r=>r.id==='legacy'),legacy);
});
test('an unsynced off-shift JSA can end locally and keep its exact signature and event',async()=>{
 const f=fixture(),periodId='b'.repeat(48);
 const grant={...f.g,shiftId:null,binding:{jsaPeriodId:periodId},accountGrantId:f.owner.grantId};
 f.disk.set('bundle/'+grant.id,JSON.stringify(grant));
 f.disk.set('head/1_'+grant.id,JSON.stringify({...f.owner,id:grant.id,accountGrantId:f.owner.grantId}));
 const snapshot={printedName:'Driver',stepsAcknowledged:true,stepAcks:{s:true},prepared:{p:true},
  signature:{mimeType:'image/png',data:'iVBORw0KGgo='},formDate:'2026-11-01'};
 const event=await f.runtime.record('offline-job','Operator','read',{assessmentHash:'hash',snapshot},grant.id);
 const eventKey='event/'+periodId+'_'+event.id, original=f.disk.get(eventKey);
 assert.deepEqual((await f.runtime.localOffShiftStatus()).periods.map(p=>[p.open,p.pending,p.endedOnPhone]),[[true,true,false]]);
 await f.runtime.endLocalOffShift(periodId);
 await f.runtime.endLocalOffShift(periodId);
 assert.deepEqual((await f.runtime.localOffShiftStatus()).periods.map(p=>[p.open,p.pending,p.endedOnPhone]),[[false,true,true]]);
 assert.equal(f.disk.get(eventKey),original);
 assert.equal(f.disk.has('receipt/'+event.id),false);
 assert.equal(projectPreparedJsaHistory(await f.runtime.history(),f.owner)[0].signatureImage,'data:image/png;base64,iVBORw0KGgo=');
 await assert.rejects(f.runtime.record('next-job','Operator','read',{assessmentHash:'hash',snapshot},grant.id),/ended/);
 f.owner.driverId='other';
 assert.deepEqual((await f.runtime.localOffShiftStatus()).periods,[]);
});
test('foreign owner and mismatched frozen assessment are refused',()=>{
 const e={companyId:'company',driverId:'driver',grantId:'a',kind:'read',occurredAtMs:1,snapshot:{signature:{data:'png'}}},g={companyId:'company',driverId:'driver',id:'a',assessments:[]};
 assert.deepEqual(projectPreparedJsaHistory([{event:e,grant:g}],{companyId:'company',driverId:'driver'}),[]);
 assert.deepEqual(projectPreparedJsaHistory([{event:e,grant:g}],{companyId:'company',driverId:'other'}),[]);
});

test('explicit same-owner local/server link yields one immutable signed card retaining all supplemental history',()=>{
 const local={id:'local-save',governedRequestRef:'server-read',companyId:'c',driverHash:'d',signatureImage:'original',assessmentSteps:[{id:'frozen'}],wells:[{name:'Thor'}],additions:[{location:'Original addition'}]};
 const server={id:'server-read',workflow:'prepared',companyId:'c',driverId:'d',locations:['Hydro Clear'],coveredJobs:[{wellName:'Gabriel 7'}],historyContext:{coveredJobs:[{wellName:'Thor',dropOff:'Hydro Clear'}]},additions:[{location:'Later addition'}]};
 const before=JSON.stringify([local,server]);const rows=mergePreparedHistory([local],[server],[]);
 assert.equal(rows.length,1);assert.equal(rows[0].id,'server-read');assert.equal(rows[0].signatureImage,'original');assert.equal(rows[0].assessmentSteps,local.assessmentSteps);assert.equal(rows[0].wells,local.wells);assert.equal(rows[0].additions,local.additions);assert.equal(rows[0].historyAliases[0],'local-save');assert.equal(rows[0].historyContext.coveredJobs.length,2);assert.equal(rows[0].historyContext.locations[0],'Hydro Clear');assert.equal(rows[0].historyContext.additions[0].location,'Later addition');assert.equal(JSON.stringify([local,server]),before);
 assert.equal(mergePreparedHistory([{...local,driverHash:'other'}],[server],[]).length,2);
 assert.equal(mergePreparedHistory([{...local,companyId:'other'}],[server],[]).length,2);
 assert.equal(mergePreparedHistory([{...local,governedRequestRef:'other'}],[server],[]).length,2);
 assert.equal(mergePreparedHistory([local],[],[])[0],local,'offline local record remains accessible');
});
test('retry only missing off-shift evidence, retain refused event and clear only after matching receipt',async()=>{
 let refuse=true,attempts=0;
 const f=fixture(({event})=>{
   attempts++;
   if(refuse)throw Object.assign(Error('review'),{details:{reason:'job_owner'}});
   return {version:1,state:'confirmed',eventId:event.id,eventHash:'',recordId:'confirmed'};
 });
 const id='b'.repeat(48),g={...f.g,shiftId:null,binding:{jsaPeriodId:id},accountGrantId:f.owner.grantId};
 f.disk.set('bundle/'+g.id,JSON.stringify(g));
 f.disk.set('head/1_'+g.id,JSON.stringify({...f.owner,id:g.id,accountGrantId:f.owner.grantId}));
 const event=await f.runtime.record('job','Operator','read',{assessmentHash:'hash',snapshot:{printedName:'Driver',stepsAcknowledged:true,stepAcks:{s:true},prepared:{p:true},signature:{mimeType:'image/png',data:'iVBORw0KGgo='},formDate:'2026-11-01'}},g.id);
 const status=async()=>(await f.runtime.localOffShiftStatus()).periods[0];
 assert.deepEqual((await status()).missing,[event.id]);
 assert.equal((await f.runtime.drain([event.id]))[0].code,'job_owner');
 assert.equal((await status()).pending,true);
 refuse=false;
 await f.runtime.drain((await status()).missing);
 assert.equal((await status()).pending,false);
 await f.runtime.drain((await status()).missing);
 assert.equal(attempts,2);
 assert.equal((await f.runtime.readEvent(event.id)).snapshot.signature.data,'iVBORw0KGgo=');
});

test('home action follows current request, signature and closure without mutating the journal',async()=>{
 const f=fixture(),state={...f.owner,shiftId:f.g.shiftId,jsaPeriodId:'period'};
 await f.runtime.preload();
 assert.equal(await f.runtime.homeAction(state),null);
 const id=await f.runtime.request({jobRef:'job',operator:'Operator'});
 const before=[...f.disk];
 assert.deepEqual(await f.runtime.homeAction(state),{kind:'ticket',id});
 assert.deepEqual([...f.disk],before);
 for(const wrong of [{driverId:'other'},{shiftId:null},{jsaPeriodId:'other'}])
  assert.equal(await f.runtime.homeAction({...state,...wrong}),null);
 const event=await f.runtime.record('job','Operator','read',{assessmentHash:'hash',snapshot:{printedName:'Driver',stepsAcknowledged:true,stepAcks:{s:true},prepared:{p:true},signature:{mimeType:'image/png',data:'iVBORw0KGgo='},formDate:'2026-11-01'}});
 assert.deepEqual(await f.runtime.homeAction(state),{kind:'local',id:event.id});
 await f.runtime.endShift(f.g.shiftId);
 assert.deepEqual(await f.runtime.homeAction(state),{kind:'new'});
});
test('off-shift Resume expires with the protected request',async()=>{
 const f=fixture(),state={...f.owner,shiftId:null};
 const grant={...f.g,shiftId:null,accountGrantId:f.owner.grantId};
 f.disk.set('bundle/'+grant.id,JSON.stringify(grant));
 f.disk.set('head/1_'+grant.id,JSON.stringify(grant));
 const id=await f.runtime.request({jobRef:'job',operator:'Operator'});
 assert.deepEqual(await f.runtime.homeAction(state),{kind:'ticket',id});
 f.setNow(2000);
 assert.equal(await f.runtime.homeAction(state),null);
});
