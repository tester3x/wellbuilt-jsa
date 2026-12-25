import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { getApp } from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { BrandedAlert } from '../services/brandedAlert';
import {useJsaHome} from '../app/contexts/JsaHomeContext';
import {useLanguage} from '../app/contexts/LanguageContext';
import {useAuth} from '../app/contexts/AuthContext';
import {preparedShiftJsa} from '../services/preparedShiftJsa';

const callPeriod = (body: object) =>
  httpsCallable<object, { periodId: string | null; ended?: boolean }>(
    getFunctions(getApp()), 'jsaOffShiftPeriod',
  )(body);

type LocalPeriod = { id: string; open: boolean; pending: boolean; missing: string[]; endedOnPhone: boolean };
const closeRequests = new Map<string, Promise<void>>();
function finishCloudClose(owner: string, periodId: string): Promise<void> {
  const key = owner + ':' + periodId;
  const pending = closeRequests.get(key);
  if (pending) return pending;
  const close = callPeriod({ operation: 'end', periodId }).then(({ data }) => {
    if (data.ended !== true || data.periodId !== periodId) throw Error('Close unconfirmed');
  }).finally(() => closeRequests.delete(key));
  closeRequests.set(key, close);
  return close;
}

export default function OffShiftJsaCard() {
  const home = useJsaHome();
  const {session} = useAuth();
  const owner = session ? JSON.stringify([session.uid, session.generation, session.companyId, session.driverId]) : '';
  const {t} = useLanguage();
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [local, setLocal] = useState<{ owner: string; periods: LocalPeriod[] }>({ owner: '', periods: [] });
  const [delivery,setDelivery]=useState({owner:'',text:''});
  const [attempt,retry]=useState(0);
  const [cloudCloseError, setCloudCloseError] = useState('');
  useFocusEffect(useCallback(() => {
    let active = true;
    let running=false;
    async function refresh(){
      if(!active||running||!owner)return;
      running=true;
      const show=(text:string)=>{if(active)setDelivery({owner,text});};
      try{
        const before:LocalPeriod[]=(await preparedShiftJsa.localOffShiftStatus()).periods;
        if(!active)return;
        setLocal({owner,periods:before});
        const ids=before.flatMap(p=>p.missing);
        if(!ids.length){show('');return;}
        show('Syncing saved JSA updates');
        const outcomes=await preparedShiftJsa.drain(ids);
        if(!active)return;
        const after:LocalPeriod[]=(await preparedShiftJsa.localOffShiftStatus()).periods;
        if(!active)return;
        setLocal({owner,periods:after});
        const left=new Set(after.flatMap(p=>p.missing));
        if(!left.size){show('');return;}
        const failed=outcomes.find((r:any)=>!r.confirmed&&left.has(r.id));
        const reason=failed?.code==='job_owner'?'Job missing or owner unverified':failed?.code==='off_shift_period_conflict'?'JSA period conflict':'Confirmation unavailable';
        show([reason,failed?.at?new Date(failed.at).toLocaleString():'',failed?.jobRef?'Job '+failed.jobRef:''].filter(Boolean).join(' / '));
      }catch{show('Could not verify JSA sync');}
      finally{running=false;}
    }
    void refresh();
    const sub=AppState.addEventListener('change',s=>{if(s==='active')void refresh();});
    return () => { active = false;sub.remove(); };
  }, [owner, revision,attempt]));
  const periods = local.owner === owner ? local.periods : [];
  const cloudPeriodId = owner && !home.state?.offline && home.state?.shiftState === 'none'
    && home.state.action === 'resume' ? home.state.jsaPeriodId : undefined;
  const localOpen = home.state?.shiftState === 'open' && !home.state.offline ? undefined : periods.find(p => p.open);
  const cloudEndedLocally = !!cloudPeriodId && periods.some(p => p.id === cloudPeriodId && p.endedOnPhone);
  const periodId = cloudEndedLocally ? localOpen?.id : localOpen?.id || cloudPeriodId;
  const waiting = periods.some(p => p.id !== periodId && !p.open && p.pending);
  const locallyEnded = periods.some(p => p.endedOnPhone && p.pending);
  useEffect(() => {
    if (!cloudPeriodId || !cloudEndedLocally) return;
    let active = true;
    void finishCloudClose(owner, cloudPeriodId).then(() => {
      if (active) { setCloudCloseError(''); void home.refresh(true); }
    }, () => { if (active) setCloudCloseError(cloudPeriodId); });
    return () => { active = false; };
  }, [owner, cloudPeriodId, cloudEndedLocally, home.refresh, revision]);
  async function end() {
    if (!periodId) return;
    setBusy(true);
    try {
      if (localOpen?.id === periodId) {
        await preparedShiftJsa.endLocalOffShift(periodId);
        await home.refresh(true);
        setRevision(value => value + 1);
      } else {
        await finishCloudClose(owner, periodId);
        await home.refresh(true);
      }
    } catch {
      BrandedAlert.alert('End JSA', 'The JSA close could not be confirmed. Reopen this screen and retry.');
    } finally {
      setBusy(false);
    }
  }
  const status=delivery.owner===owner?delivery.text:'';
  const sending=status==='Syncing saved JSA updates';
  if (!periodId && !waiting && !locallyEnded && !cloudEndedLocally && !status) return null;
  return (
    <View style={{ padding: 12, gap: 8 }}>
      {periodId ? <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <View style={{ flexShrink: 1 }}>
        <Text>{t('Open off-shift JSA')}</Text>
        {localOpen?.id === periodId && localOpen.id !== cloudPeriodId
          ? <Text>{t(localOpen.pending ? 'Open on this phone · Pending sync' : 'Open on this phone')}</Text> : null}
      </View>
      <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() =>
        BrandedAlert.alert('End JSA?', 'Your signed JSA stays available in Saved JSAs.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'End JSA', onPress: () => void end() },
        ])
      }><Text>{t(busy ? 'Ending…' : 'End JSA')}</Text></TouchableOpacity>
      </View> : null}
      {locallyEnded || cloudEndedLocally ? <Text>{t('Ended on this phone · Pending sync')}</Text>
        : waiting ? <Text>{t('Earlier offline JSA · Pending sync')}</Text> : null}
      {!!status&&<View>
        <Text accessibilityLiveRegion="polite">{t(status)}</Text>
        {!sending&&<TouchableOpacity accessibilityRole="button" style={{paddingVertical:14}} onPress={()=>retry(n=>n+1)}>
          <Text style={{fontWeight:'700'}}>{t('Retry JSA sync')}</Text>
        </TouchableOpacity>}
      </View>}
      {cloudEndedLocally && cloudCloseError === cloudPeriodId ? (
        <TouchableOpacity accessibilityRole="button" onPress={() => setRevision(value => value + 1)}>
          <Text>{t('Retry JSA close sync')}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
