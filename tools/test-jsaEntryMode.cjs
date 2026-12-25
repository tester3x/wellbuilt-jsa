const fs=require('node:fs'),ts=require('typescript'),assert=require('node:assert/strict');
const source=fs.readFileSync('app/(tabs)/index.tsx','utf8');
// Exercise the actual launch branch inside the owner-checked shift refresh.
const start=source.indexOf('const launch = await loadLaunchContext();',source.indexOf('setAuthoritySurface(decision.surface)'));
const end=source.indexOf('const usable = await loadUsableGovernedSession();',start);
assert(start>=0&&end>start);
const js=ts.transpileModule('async function resolveMode(){'+source.slice(start,end)+'} return resolveMode();',
 {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
async function run({launch=null,verified=false,id=null,fail=false,owner=true}){
 const result={required:false,shiftId:null};
 const apply=new Function('loadLaunchContext','owned','decision','setIsSsoMode','setSsoShiftId',js);
 const execute=()=>apply(async()=>{if(fail)throw Error('unavailable');return launch;},()=>owner,
  {mayLabelActive:verified,activeShiftId:id},v=>result.required=v,v=>result.shiftId=v);
 if(fail||!owner)await assert.rejects(execute(),fail?/unavailable/:/shift_refresh_superseded/);
 else await execute();
 return result;
}
(async()=>{
 assert.deepEqual(await run({verified:true,id:'active-shift'}),{required:false,shiftId:null});
 assert.deepEqual(await run({}),{required:false,shiftId:null});
 assert.deepEqual(await run({launch:{requestId:'r'},verified:true,id:'active-shift'}),{required:true,shiftId:'active-shift'});
 assert.deepEqual(await run({launch:{requestId:'r'},verified:false,id:'cached'}),{required:false,shiftId:null});
 assert.deepEqual(await run({fail:true}),{required:false,shiftId:null});
 assert.deepEqual(await run({launch:{requestId:'r'},verified:true,id:'stale',owner:false}),{required:false,shiftId:null});
 // Mode alone cannot authorize a standalone form. Required launch isolation
 // and the server-authorized standalone access gate remain in the renderer.
 assert(source.includes('!standaloneAllowed || isSsoMode || !workflowIsolation.mountForm'));
 assert(source.includes('hasGovernedLaunch: !!launch'));
 console.log('PASS: 6 actual entry callback cases and required/standalone form gates');
})().catch(e=>{console.error(e);process.exitCode=1});
