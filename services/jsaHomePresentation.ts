/** Read-only home visibility. Never authorizes forms, shifts or submissions. */
export function canBrowseJsaHome(input:{authenticated:boolean;identityReady:boolean;ownerMatches:boolean;inspectionPending:boolean;hasGovernedLaunch:boolean;isolationBlocked:boolean}):boolean {
 return input.authenticated&&input.identityReady&&input.ownerMatches&&!input.inspectionPending&&!input.hasGovernedLaunch&&!input.isolationBlocked;
}

export type JsaPrimary = {kind:'new'|'current'} | {kind:'local'|'ticket';id:string} | {kind:'draft';params:Record<string,string>};

export function choosePrimary(state:{action:string},local:JsaPrimary|null,draft:Record<string,string>|null):JsaPrimary {
 if(local?.kind==='ticket'||local?.kind==='new')return local;
 if(draft)return {kind:'draft',params:draft};
 if(state.action==='resume')return {kind:'current'};
 return local??{kind:'new'};
}

export function jsaHomeMessage(home:{primary?:JsaPrimary|null;checking:boolean;error:string;state:null|{offline?:boolean;action:string;shiftState:string}}):string {
 if(home.checking)return 'Checking your shift and JSA…';
 if(home.error||!home.state)return 'Could not verify your shift and JSA.';
 if(home.state.offline)return 'Saved JSA status. Will refresh when connected.';
 if(home.primary?.kind==='ticket'||home.primary?.kind==='draft')return 'Your assessment is unfinished. Use Resume JSA below.';
 if(home.primary?home.primary.kind!=='new':home.state.action==='resume')return home.state.shiftState==='open'
  ?'Your current shift has an open JSA. Use View Current JSA below.'
  :'You have an open off-shift JSA. Use View Current JSA below.';
 return home.state.shiftState==='open'?'Your shift has no open JSA. Use New JSA below.':'You are off shift. Use New JSA below.';
}
