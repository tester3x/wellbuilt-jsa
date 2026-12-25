const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript');
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
const entry={};
new Function('exports',compile(fs.readFileSync('services/ticketsAssessmentLink.ts','utf8')))(entry);
const layout=fs.readFileSync('app/_layout.tsx','utf8');
const hooks=layout.slice(layout.indexOf('const liveDelivery ='),layout.indexOf('const [preparedRequestReady'));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const a='a'.repeat(43), b='b'.repeat(43), link=id=>'jsaapp://offline-job?requestId='+id;
function harness(){
 let boot,listener,pending=null,cleanup;
 const generation={current:0},navigated=[];
 const Linking={getInitialURL:()=>new Promise(resolve=>{boot=resolve;}),addEventListener:(_,fn)=>{listener=fn;return {remove(){listener=null;}};}};
 const render=new Function('useState','useRef','useEffect','Linking','router','ticketsAssessmentId','platformAccountReady','pathname','screenParams',compile(hooks));
 const paint=(ready=true,current)=>render(()=>[pending,v=>{pending=v;}],()=>generation,(fn,deps)=>{
  if(deps.length)fn();else if(!cleanup)cleanup=fn();
 },Linking,{replace:x=>navigated.push(x)},entry.ticketsAssessmentId,ready,current?'/offline-job':'/',{requestId:current});
 paint(false);
 return {paint,navigated,initial:url=>boot(url),live:url=>listener({url}),finish:()=>cleanup()};
}
test('cold Tickets entry waits for account restore and opens the exact request once',async()=>{
 const h=harness();h.initial(link(a));await tick();h.paint(false);assert.equal(h.navigated.length,0);
 h.paint();h.paint();assert.deepEqual(h.navigated,[{pathname:'/offline-job',params:{requestId:a}}]);h.finish();
});
test('warm request beats stale boot and does not reset a same-job assessment',async()=>{
 const h=harness();h.live(link(b));h.initial(link(a));await tick();h.paint();
 h.live(link(b));h.paint(true,b);assert.equal(h.navigated.length,1);assert.equal(h.navigated[0].params.requestId,b);
 h.live(link(a));h.paint(true,b);assert.equal(h.navigated[1].params.requestId,a);h.finish();
});
test('later Suite launch supersedes pending Tickets entry and malformed URLs cannot select jobs',async()=>{
 const h=harness();h.live(link(a));h.live('jsaapp://app-open');h.paint();assert.deepEqual(h.navigated,[]);
 for(const url of [null,link('short'),link(b)+'&requestId='+a,link(b)+'#other','jsaapp://start?requestId='+b])assert.equal(entry.ticketsAssessmentId(url),null);
 h.finish();
});
