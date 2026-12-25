const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const storage = new Map();
let owner = { uid: 'user', companyId: 'company', driverId: 'driver', generation: 1 };
let launch = null;
let nextId = 0;
const hash = value => createHash('sha256').update(value).digest('hex');
const mocks = {
  '@react-native-async-storage/async-storage': {
    removeItem: async key => storage.delete(key),
    getItem: async key => storage.get(key) ?? null,
    setItem: async (key, value) => { storage.set(key, value); },
  },
  'expo-crypto': {
    CryptoDigestAlgorithm: { SHA256: 'sha256' },
    digestStringAsync: async (_, value) => hash(value),
    randomUUID: () => '00000000-0000-4000-8000-' + String(++nextId).padStart(12, '0'),
  },
  './sso/jsaGovernedAuthLive': { loadUsableGovernedSession: async () => owner },
  './sso/jsaRuntime': { loadLaunchContext: async () => launch },
};
function loadDraftService() {
  const source = readFileSync(path.resolve(__dirname, '../services/jsaDraftReference.ts'), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const exports = {};
  new Function('exports', 'require', code)(exports, name => mocks[name]);
  return exports;
}

async function main() {
  const firstClock = Date.parse('2026-12-14T06:30:01Z');
  const realNow = Date.now;
  Date.now = () => firstClock;
  try {
    const draft = await loadDraftService().createStandaloneDraftReference();
    const canonicalId = hash('company:driver:standalone_' + draft.sessionId).slice(0, 43);
    const suffix = (parseInt(hash('JSA-' + canonicalId.toUpperCase()).slice(0, 12), 16) % 1000000)
      .toString().padStart(6, '0');
    assert.equal(draft.recordId, canonicalId);
    assert.equal(draft.number, 'JSA-20261214-003001-' + suffix);
    assert.equal(draft.createdAtMs, firstClock);
    assert.deepEqual([...storage.values()].map(JSON.parse), [{ createdAtMs: firstClock }]);

    Date.now = () => firstClock + 86400000;
    const reopened = loadDraftService();
    assert.deepEqual(await reopened.readStandaloneDraftReference(draft.sessionId), draft);
    const next = await reopened.createStandaloneDraftReference();
    assert.notEqual(next.recordId, draft.recordId);
    assert.match(next.number, /^JSA-20261215-003001-/);
    assert.deepEqual(await reopened.readStandaloneDraftReference(draft.sessionId), draft);

    const state={...owner,shiftId:null,active:null};
    const params={jsaSessionId:next.sessionId,wellName:'Well'};
    await reopened.rememberStandalone({...params,requestId:'ignore'},state);
    assert.deepEqual(await reopened.unfinishedStandalone(state),params);
    assert.equal(await reopened.unfinishedStandalone({...state,shiftId:'next'}),null);
    assert.equal(await reopened.unfinishedStandalone({...state,driverId:'other'}),null);
    await reopened.finishStandalone(draft.sessionId);
    assert.deepEqual(await reopened.unfinishedStandalone(state),params);
    await reopened.finishStandalone(next.sessionId);
    assert.equal(await reopened.unfinishedStandalone(state),null);
    launch = { requestId: 'required-job' };
    assert.equal(await reopened.readStandaloneDraftReference(draft.sessionId), null);
    await assert.rejects(reopened.createStandaloneDraftReference(), /owner unavailable/);
    launch = null;
    owner = { ...owner, driverId: 'other-driver' };
    assert.equal(await reopened.readStandaloneDraftReference(draft.sessionId), null);
    assert.equal(await reopened.readStandaloneDraftReference('legacy-session-id'), null);
    assert.equal(storage.size, 2);
  } finally {
    Date.now = realNow;
  }
}

main().then(() => console.log('JSA draft reference: canonical identity, Central time, restart stability, owner isolation and abandoned draft separation passed.'))
  .catch(error => { console.error(error); process.exitCode = 1; });
