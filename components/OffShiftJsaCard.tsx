import React, { useCallback, useEffect, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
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

type LocalPeriod = { id: string; open: boolean; pending: boolean; endedOnPhone: boolean };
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
  const [cloudCloseError, setCloudCloseError] = useState('');
  useFocusEffect(useCallback(() => {
    let active = true;
    if (owner) void preparedShiftJsa.localOffShiftStatus().then(
      ({ periods }: { periods: LocalPeriod[] }) => { if (active) setLocal({ owner, periods }); },
      () => { if (active) setLocal({ owner, periods: [] }); },
    );
    return () => { active = false; };
  }, [owner, home.state, revision]));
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
  if (!periodId && !waiting && !locallyEnded && !cloudEndedLocally) return null;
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
      {cloudEndedLocally && cloudCloseError === cloudPeriodId ? (
        <TouchableOpacity accessibilityRole="button" onPress={() => setRevision(value => value + 1)}>
          <Text>{t('Retry JSA close sync')}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
