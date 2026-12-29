const fs=require('fs'),ts=require('typescript'),assert=require('node:assert/strict'),test=require('node:test');
const src=fs.readFileSync('services/driverSettings.ts','utf8');
const build=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
const data=new Map();
const storage={getItem:async k=>data.get(k)||null,setItem:async(k,v)=>data.set(k,v)};
const scope={driverId:'driver',companyId:'company',shiftId:'shift-a'};
let units={...scope,truck:'temporary',trailer:''},active=scope;
const mods={'react-native':{},'@react-native-async-storage/async-storage':{default:storage},
 './preparedShiftJsa':{preparedShiftJsa:{equipmentScope:async()=>active}},
 'expo-modules-core':{requireOptionalNativeModule:()=>({readShiftUnits:async()=>JSON.stringify(units)})}};
let offline=false,calls=0;
const remote={driverId:scope.driverId,companyId:scope.companyId,truckNumber:'default',trailerNumber:'usual'};
const fetch=async(url,req)=>{
 if(offline)throw Error('offline');
 if(url.endsWith('/saveOwnDriverSettings')){
   const body=JSON.parse(req.body).data;
   assert.deepEqual(Object.keys(body.changes),['trailerNumber']);
   Object.assign(remote,body.changes);calls++;
 }
 return {ok:true,json:async()=>({result:{...remote,ok:true}})};
};
const mockUser=id=>({uid:id,getIdTokenResult:async()=>({claims:{kind:'driver',driverId:id,companyId:'company'}})});
let user=mockUser('driver');
const api={};
new Function('exports','require','fetch',build)(api,id=>mods[id]||{},fetch);
test('offline settings stay driver-scoped and retry only edited fields on reopen',async()=>{
 const client=api.driverSettings(()=>user);
 assert.equal((await client.refresh()).truckNumber,'default');
 offline=true;
 await assert.rejects(client.save({trailerNumber:'new'}));
 const reopened=api.driverSettings(()=>user);
 assert.equal((await reopened.cached()).trailerNumber,'new');
 user=mockUser('other');
 assert.equal(await reopened.cached(),null);
 user=mockUser('driver');offline=false;remote.truckNumber='updated';
 assert.equal((await reopened.refresh()).truckNumber,'updated');
 assert.equal(remote.trailerNumber,'new');
 assert.equal(calls,1);
});
if(api.shiftVehicle)test('temporary assignment including empty trailer never writes defaults or outlives driver or shift',async()=>{
 const old=calls;
 assert.deepEqual(await api.shiftVehicle(scope),{truckNumber:'temporary',trailerNumber:''});
 for(const k of ['driverId','shiftId','companyId'])assert.equal(await api.shiftVehicle({...scope,[k]:'other'}),null);
 active=null;
 assert.equal(await api.shiftVehicle(),null);
 assert.equal(old,calls);
});

test('foreground updates open Settings without writing, clobbering edits or updating a closed screen',async()=>{
 const old=calls; let notify,dirty=false,shown='102';
 mods['react-native'].AppState={addEventListener:(_,cb)=>{notify=cb;return {remove(){notify=null;}}}};
 user=mockUser('driver');offline=false;remote.truckNumber='121';
 const client=api.driverSettings(()=>user);
 const stop=client.onReturn(()=>!dirty,p=>{shown=p.truckNumber;});
 notify('background');assert.equal(shown,'102');
 notify('active');await client.refresh();assert.equal(shown,'121');
 remote.truckNumber='122';notify('active');dirty=true;await client.refresh();assert.equal(shown,'121');
 dirty=false;notify('active');stop();await client.refresh();assert.equal(shown,'121');
 assert.equal(notify,null);assert.equal(calls,old);
});
