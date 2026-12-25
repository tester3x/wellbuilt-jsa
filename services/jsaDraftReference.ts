import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { loadUsableGovernedSession } from './sso/jsaGovernedAuthLive';
import { loadLaunchContext } from './sso/jsaRuntime';

type Owner = NonNullable<Awaited<ReturnType<typeof loadUsableGovernedSession>>>;
type DraftReference = { sessionId: string; recordId: string; createdAtMs: number; number: string };

const sessionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const chicagoTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export async function standaloneJsaRecordId(owner: Pick<Owner, 'companyId' | 'driverId'>, payloadId: string) {
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,
    `${owner.companyId}:${owner.driverId}:${payloadId}`);
  return hash.slice(0, 43);
}

async function makeReference(owner: Owner, sessionId: string, createdAtMs: number): Promise<DraftReference> {
  const recordId = await standaloneJsaRecordId(owner, `standalone_${sessionId}`);
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `JSA-${recordId.toUpperCase()}`);
  const parts = Object.fromEntries(chicagoTime.formatToParts(createdAtMs).map(p => [p.type, p.value]));
  const suffix = (parseInt(hash.slice(0, 12), 16) % 1000000).toString().padStart(6, '0');
  const number = `JSA-${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second}-${suffix}`;
  return { sessionId, recordId, createdAtMs, number };
}

function draftKey({ uid, companyId, driverId }: Owner, sessionId: string) {
  return '@jsa/draft-reference/v1/' + encodeURIComponent(JSON.stringify([uid, companyId, driverId, sessionId]));
}

async function standaloneOwner() {
  const owner = await loadUsableGovernedSession();
  return owner && !await loadLaunchContext() ? owner : null;
}

async function assertSameOwner(owner: Owner) {
  const current = await standaloneOwner();
  if (!current || current.uid !== owner.uid || current.companyId !== owner.companyId ||
      current.driverId !== owner.driverId || current.generation !== owner.generation) {
    throw new Error('JSA draft owner changed');
  }
}

export async function createStandaloneDraftReference(): Promise<DraftReference> {
  const owner = await standaloneOwner();
  if (!owner) throw new Error('JSA draft owner unavailable');
  const draft = await makeReference(owner, Crypto.randomUUID(), Date.now());
  await assertSameOwner(owner);
  await AsyncStorage.setItem(draftKey(owner, draft.sessionId), JSON.stringify({ createdAtMs: draft.createdAtMs }));
  await assertSameOwner(owner);
  return draft;
}

export async function readStandaloneDraftReference(sessionId: string): Promise<DraftReference | null> {
  if (!sessionPattern.test(sessionId)) return null;
  const owner = await standaloneOwner();
  if (!owner) return null;
  const raw = await AsyncStorage.getItem(draftKey(owner, sessionId));
  if (!raw) return null;
  const { createdAtMs } = JSON.parse(raw);
  if (!Number.isSafeInteger(createdAtMs) || createdAtMs <= 0 || createdAtMs > 8.64e15) {
    throw new Error('Invalid JSA draft creation time');
  }
  const draft = await makeReference(owner, sessionId, createdAtMs);
  await assertSameOwner(owner);
  return draft;
}

type HomeScope = Pick<import('./jsaHome').JsaHomeState,'companyId'|'driverId'|'shiftId'|'jsaPeriodId'|'active'>;
const chicagoDay = new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',dateStyle:'short'});
const fields = ['driverName','truckNumber','jobActivityName','operator','pusher','wellName','wells','otherInfo','location','locations','date','jsaSessionId'];
function formParams(input: Record<string,unknown>) {
  return Object.fromEntries(fields.filter(k=>typeof input[k]==='string').map(k=>[k,input[k] as string]));
}
function scopeKey(s:HomeScope) {
  return JSON.stringify([s.companyId,s.driverId,s.shiftId,s.jsaPeriodId,s.active?.id]);
}

export async function rememberStandalone(params: Record<string,unknown>, state: HomeScope) {
  const owner = await standaloneOwner();
  if (!owner || owner.companyId!==state.companyId || owner.driverId!==state.driverId ||
      !await readStandaloneDraftReference(String(params.jsaSessionId))) throw Error('JSA draft unavailable');
  await assertSameOwner(owner);
  await AsyncStorage.setItem(draftKey(owner,'latest'),JSON.stringify({scope:scopeKey(state),params:formParams(params)}));
  await assertSameOwner(owner);
}

export async function unfinishedStandalone(state: HomeScope) {
  const owner = await standaloneOwner();
  if (!owner || owner.companyId!==state.companyId || owner.driverId!==state.driverId) return null;
  const raw = await AsyncStorage.getItem(draftKey(owner,'latest'));
  if (!raw) return null;
  const saved = JSON.parse(raw);
  if (saved?.scope!==scopeKey(state) || !saved.params) return null;
  const params = formParams(saved.params);
  const draft = await readStandaloneDraftReference(params.jsaSessionId);
  if (!draft || draft.recordId===state.active?.id ||
      (!state.shiftId && !state.jsaPeriodId && chicagoDay.format(draft.createdAtMs)!==chicagoDay.format(Date.now()))) return null;
  await assertSameOwner(owner);
  return params;
}

export async function finishStandalone(sessionId:string) {
  const owner = await standaloneOwner();
  if (!owner || !sessionPattern.test(sessionId)) return;
  const key=draftKey(owner,'latest');
  const raw=await AsyncStorage.getItem(key);
  if (raw && JSON.parse(raw)?.params?.jsaSessionId===sessionId) await AsyncStorage.removeItem(key);
}
