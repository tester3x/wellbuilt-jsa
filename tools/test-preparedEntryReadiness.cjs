const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function harness(){
 let focused=true,completed=false;const navigation={isFocused:()=>focused};
 let ready=false,id='r'.repeat(43),reads=0,fail=false,ended=false,release=null,proofs=0,returns=0,returnUrl='';
 let cursor=0;const slots=[],effects=[],pending=[];
 const react={createElement:(type,props,...children)=>({type,props:{...props,children}}),
  useState:initial=>{const n=cursor++;if(!(n in slots))slots[n]=initial;return [slots[n],v=>{slots[n]=typeof v==='function'?v(slots[n]):v;}];},
  useMemo:fn=>fn(),useEffect:(fn,deps)=>{const n=cursor++,old=effects[n];
   if(!old||deps.some((d,i)=>d!==old.deps[i])){old?.cleanup?.();effects[n]={deps};pending.push(()=>{effects[n].cleanup=fn();});}}};
 const current={request:{job:{jobRef:'job',operator:'Operator',wellName:'Well',jobType:'Production Water',truckNumber:'102'},grant:{id:'grant',policyDay:'2026-10-29'}},
  assessment:{contentHash:'frozen',steps:[{id:'step'}]}};
 const modules={react,'react-native':{ActivityIndicator:'Spinner',BackHandler:{addEventListener:()=>({remove(){}})},
  Linking:{openURL:async url=>{returns++;returnUrl=url;}},Pressable:'Button',Text:'Text',View:'View'},
  'expo-router':{useNavigation:()=>navigation,Stack:{Screen:'Screen'},useLocalSearchParams:()=>({requestId:id})},
  '@react-native-async-storage/async-storage':{getItem:async()=>null},
  '../modules/wellbuilt-platform/AccountGate':{useAccountReady:()=>ready},
  '../services/PreparedJsaFlow':{PreparedReadContext:{Provider:'PreparedProvider'},resolvePreparedRead:async()=>{reads++;if(release)await new Promise(r=>{release=r;});if(ended)throw Object.assign(Error('ended'),{code:'jsa/offline-not-ready',reason:'period-ended',requestId:id});if(fail)throw Error('not yet ready');return current;},recordPreparedRead:async()=>{}},
  '../services/sso/jsaStartOwner':{supersedeStartForPreparedEntry:async()=>{}},
  '../services/driverSettings':{shiftVehicle:async()=>({truckNumber:'TEST-S24',trailerNumber:'T-9'})},
  '../services/preparedShiftJsa':{preparedShiftJsa:{proof:async()=>{proofs++;return completed?{}:null;}}},
  '../services/sso/jsaAttestationScope':{readAttestationDraft:async()=>({stepAcks:{}}),writeAttestationDraft:async()=>true},
  '../services/driverAuth':{fetchDriverProfile:async()=>null},
  './steps':()=>null,'./ppe':()=>null,'./signoff':()=>null,'./contexts/ThemeContext':{useTheme:()=>({accent:'gold'})}};
 const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('app/offline-job.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText,
  {exports,require:name=>{assert.ok(Object.hasOwn(modules,name),name);return modules[name];},console,Error});
 async function settle(){for(let i=0;i<30;i++)await Promise.resolve();}
 let mountedKey;
 function render(){cursor=0;const boundary=exports.default();
  if(boundary.props.key!==mountedKey){effects.forEach(e=>e?.cleanup?.());slots.length=0;effects.length=0;pending.length=0;mountedKey=boundary.props.key;}
  const tree=boundary.type(boundary.props);pending.splice(0).forEach(fn=>fn());return tree;}
 function button(tree){if(!tree||typeof tree!=='object')return null;if(tree.type==='Button')return tree;for(const child of tree.props?.children||[]){if(Array.isArray(child)){for(const c of child){const b=button(c);if(b)return b;}}else{const b=button(child);if(b)return b;}}return null;}
 return {focus:v=>{focused=v;},completed:v=>{completed=v;},render,settle,button,current,get reads(){return reads;},get proofs(){return proofs;},get returns(){return returns;},
  get returnUrl(){return returnUrl;},ended:v=>{ended=v;},ready:v=>{ready=v;},fail:v=>{fail=v;},id:v=>{id=v;},delay:()=>{release=true;},resume:()=>{release();release=null;}};
}
test('same first job waits for account restoration then opens original populated flow without a second Tickets launch',async()=>{
 const h=harness();h.render();await h.settle();assert.equal(h.reads,0);
 h.ready(true);h.render();await h.settle();const tree=h.render();
 assert.equal(h.reads,1);assert.equal(tree.type,'PreparedProvider');assert.equal(tree.props.value.params.wellName,'Well');
 assert.equal(tree.props.value.params.truckNumber,'TEST-S24');assert.equal(tree.props.value.params.trailerNumber,'T-9');assert.equal(h.returns,0);
});
test('retry retains the protected request rather than creating a standalone JSA',async()=>{
 const h=harness();h.ready(true);h.fail(true);h.render();await h.settle();let tree=h.render();
 assert.notEqual(tree.type,'PreparedProvider');const retry=h.button(tree);assert.ok(retry);
 h.fail(false);retry.props.onPress();h.render();await h.settle();tree=h.render();
 assert.equal(tree.type,'PreparedProvider');assert.equal(h.reads,2);assert.equal(h.returns,0);
});
test('superseded first request cannot return a completion or query proof after delayed owner read',async()=>{
 const h=harness();h.ready(true);h.delay();h.render();await h.settle();h.id('s'.repeat(43));
 // Clean up the old request, leave the new request waiting for account restoration.
 h.ready(false);h.render();h.resume();await h.settle();
 assert.equal(h.proofs,0);assert.equal(h.returns,0);assert.notEqual(h.render().type,'PreparedProvider');
});

test('ended protected request returns for fresh policy resolution without claiming completion or reusing a form',async()=>{
 const h=harness();h.ready(true);h.ended(true);h.render();await h.settle();const tree=h.render();
 assert.equal(h.returns,1);assert.match(h.returnUrl,/status=period_ended$/);assert.doesNotMatch(h.returnUrl,/completed/);
 assert.equal(h.proofs,0);assert.notEqual(tree.type,'PreparedProvider');
});


test('second job starts at Steps even when first job was left on signoff; same job foreground keeps its stage',async()=>{
 const h=harness();h.ready(true);h.render();await h.settle();let tree=h.render();
 const stepType=tree.props.children[0].type;
 tree.props.value.navigate({pathname:'/signoff',params:{notes:'first job'}});
 tree=h.render();assert.notEqual(tree.props.children[0].type,stepType);
 assert.notEqual(h.render().props.children[0].type,stepType,'same request retains its stage');
 h.id('s'.repeat(43));h.current.request.job.wellName='Second Well';
 assert.notEqual(h.render().type,'PreparedProvider','old job must disappear immediately');await h.settle();tree=h.render();
 assert.equal(tree.type,'PreparedProvider');assert.equal(tree.props.children[0].type,stepType);
 assert.equal(tree.props.value.params.wellName,'Second Well');assert.equal(tree.props.value.params.notes,undefined);
 assert.equal(h.returns,0);
});

for(const result of ['completed','ended']){
 test('covered job cannot auto-return '+result+' while a new job owns the screen',async()=>{
  const h=harness();h.ready(true);h[result](true);h.delay();h.render();await h.settle();
  h.focus(false);h.resume();await h.settle();assert.equal(h.returns,0);
 });
}
test('current job with an existing proof still returns once',async()=>{
 const h=harness();h.ready(true);h.completed(true);h.render();await h.settle();h.render();
 assert.equal(h.returns,1);assert.match(h.returnUrl,/status=completed$/);
});
