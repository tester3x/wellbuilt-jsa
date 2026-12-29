import { ticketsAssessmentId } from '../services/ticketsAssessmentLink';
import {canBrowseJsaHome} from '../services/jsaHomePresentation';
import BrandedAlertHost from '../components/BrandedAlertHost';
import { DarkTheme, DefaultTheme, ThemeProvider as NavThemeProvider } from '@react-navigation/native';
import { Stack, usePathname, useRouter, useGlobalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Linking from 'expo-linking';
import * as NavigationBar from 'expo-navigation-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

import { useColorScheme } from '@/hooks/use-color-scheme';
import { LanguageProvider, useLanguage } from './contexts/LanguageContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import LoginScreen from '../components/LoginScreen';
import MoreMenu from '../components/MoreMenu';
import { View, ActivityIndicator, StyleSheet, Text, TouchableOpacity } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { getUnfinishedJsas, discardJsa, type UnfinishedJsa } from '../services/jsaStatus';
import UnfinishedJsasModal from '../components/UnfinishedJsasModal';
import WelcomeModal from '../components/WelcomeModal';
import ShiftAuthorityGate from '../components/ShiftAuthorityGate';
import GovernedIsolationSurface from '../components/GovernedIsolationSurface';
import {
  decideUnauthenticatedOverlay,
  type GovernedReturnTarget,
} from '../services/shiftAuthority';
import {
  isCurrentShiftVerified,
  readGovernedReturnTarget,
  markGovernedReturnRequired,
} from '../services/shiftAuthorityStore';
import { WBT_READ_REQUEST_KEY } from '../services/wbtReadRequest';
import {
  authoritativeContextMatchesLaunch,
  decideJobDetailsIsolation,
  launchResolutionBlocksContent,
  unresolvedJobDetailsIsolation,
  GOVERNED_RESOLVING_COPY,
} from '../services/sso/jsaJobDetailsIsolation';
import { terminalFailureMatches } from '../services/sso/jsaGovernedAuth';
import type { LogoutWatcherBinding } from '../services/sso/jsaLogoutWatcherContract';

import { colors } from '../constants/colors';
import JsaAppBackground from '../components/JsaAppBackground';
import {JsaHomeProvider} from './contexts/JsaHomeContext';

// Module-scoped session flag — once "Remind me later" is tapped, the
// unfinished-JSA modal stays suppressed for the remainder of this app
// process even if the persistent AsyncStorage write loses or the modal
// re-mounts. Cold-start of the app process resets the flag (intended:
// at cold start we re-evaluate scope + persisted dismiss). Pairs with
// the per-shift persistent key written by onClose below.
let sessionUnfinishedSuppressed = false;

export const unstable_settings = {
  anchor: '(tabs)',
};

/** Renders the main navigation stack with dynamic accent-colored header */
function NavigationStack() {
  const { accent } = useTheme();
  const { t } = useLanguage();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: accent },
        headerTintColor: '#FFFFFF',
        headerTitleStyle: { fontWeight: '600', color: '#FFFFFF' },
        headerBackTitleStyle: { fontSize: 12 },
        headerTransparent: false,
        contentStyle: { backgroundColor: 'transparent', overflow: 'hidden' },
        headerRight: () => <MoreMenu />,
      }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="logout" options={{ headerShown: false }} />
      <Stack.Screen name="start" options={{ headerShown: false }} />
      <Stack.Screen name="sso-callback" options={{ headerShown: false }} />
      <Stack.Screen name="offline-job" options={{ title: t('Job Safety Analysis') }} />
      <Stack.Screen name="app-open" options={{ headerShown: false }} />
      <Stack.Screen name="acknowledge" options={{ headerTitleAlign: 'center', headerTitleStyle: { fontWeight: '800', color: '#FFFFFF' } }} />
      <Stack.Screen name="governed-status" options={{ headerShown: false }} />
      <Stack.Screen name="settings" options={{ title: t('Settings'), headerBackTitle: t('Back'), headerTitleAlign: 'center', headerTitleStyle: { fontWeight: '800', color: '#FFFFFF' } }} />
      <Stack.Screen name="switcher" options={{ title: t('Back to WB S'), headerBackTitle: t('Back') }} />
      <Stack.Screen name="steps" options={{ headerTitleAlign: 'center', headerTitleStyle: { fontWeight: '800', color: '#FFFFFF' } }} />
      <Stack.Screen name="ppe" options={{ headerTitleAlign: 'center', headerTitleStyle: { fontWeight: '800', color: '#FFFFFF' } }} />
      <Stack.Screen name="signoff" options={{ headerTitleAlign: 'center', headerTitleStyle: { fontWeight: '800', color: '#FFFFFF' } }} />
      <Stack.Screen name="completed" options={{ headerTitleAlign: 'center', headerTitleStyle: { fontWeight: '800', color: '#FFFFFF' } }} />
      <Stack.Screen name="viewJsa" options={{ title: t('JSA Details'), headerBackTitle: t('Back'), headerTitleAlign: 'center', headerTitleStyle: { fontWeight: '800', color: '#FFFFFF' } }} />
      <Stack.Screen name="modal" options={{ presentation: 'modal', title: t('Modal') }} />
    </Stack>
  );
}

/** Inner component that gates on auth state + handles SSO deep links */
function AppContent() {
  const platformAccountReady=require('../modules/wellbuilt-platform/AccountGate').useAccountReady() as boolean;
  const colorScheme = useColorScheme();
  const baseNavigationTheme = colorScheme === 'dark' ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...baseNavigationTheme,
    colors: {
      ...baseNavigationTheme.colors,
      background: 'transparent',
    },
  };
  const { t } = useLanguage();
  const { mode, session, isAuthenticated, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const preparedEntryPath = pathname === '/offline-job' || pathname === '/app-open';
  const screenParams=useGlobalSearchParams();
  const screenParamsJson=JSON.stringify(screenParams);
  // Catch Android's new intent even when the home screen is already mounted
  // or the shared account is still restoring. Live links outrank the boot URL.
  const liveDelivery = useRef(0);
  const [assessment, setAssessment] = useState<{id:string; generation:number} | null>(null);
  useEffect(() => {
    let mounted = true;
    const deliver = (url:string | null, generation:number) => {
      if (!mounted || liveDelivery.current !== generation) return;
      const id = ticketsAssessmentId(url);
      setAssessment(id ? {id, generation} : null);
    };
    const subscription = Linking.addEventListener('url', ({url}) => deliver(url, ++liveDelivery.current));
    void Linking.getInitialURL().then(url => deliver(url, 0)).catch(() => {});
    return () => { mounted = false; subscription.remove(); };
  }, []);
  useEffect(() => {
    if (!platformAccountReady || !assessment || assessment.generation !== liveDelivery.current) return;
    setAssessment(null);
    // Don't reset a request already on PPE or sign-off. The route verifies
    // the current account, period, and job before showing any assessment.
    if (pathname === '/offline-job' && screenParams.requestId === assessment.id) return;
    router.replace({pathname:'/offline-job', params:{requestId:assessment.id}} as any);
  }, [assessment, platformAccountReady, pathname, screenParams.requestId, router]);

  const [preparedRequestReady,setPreparedRequestReady]=useState(false);
  useEffect(()=>{let live=true;setPreparedRequestReady(false);
    if(platformAccountReady&&pathname==='/offline-job'&&typeof screenParams.requestId==='string')void import('../services/preparedShiftJsa').then(async m=>{const request=await m.preparedShiftJsa.readRequest(screenParams.requestId);if(live)setPreparedRequestReady(!!request);}).catch(()=>{});
    return()=>{live=false;};
  },[pathname,screenParams.requestId,platformAccountReady]);

  useEffect(()=>{void import('../services/jsaScreenResume').then(m=>m.rememberJsaScreen(pathname,JSON.parse(screenParamsJson))).catch(()=>{});},[pathname,screenParamsJson]);
  const [ssoInProgress, setSsoInProgress] = useState(true); // suppress login overlay until we check initial URL
  // Count of governed /start candidates being processed — published by
  // the owner choke point (subscribeStartResolving), so EVERY entry
  // (route, Linking, getInitialURL, stored resume) raises the overlay.
  // While > 0 the root shows only the connecting surface — historical
  // local content (Job Details, saved acknowledgments, "Already
  // completed") must not paint as the active launch (field 8/13).
  const [startResolving, setStartResolving] = useState(0);
  useEffect(() => {
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;
    (async () => {
      const { subscribeStartResolving } = await import('../services/sso/jsaStartLive');
      if (cancelled) return;
      unsubscribe = subscribeStartResolving((count) => setStartResolving(count));
    })();
    return () => { cancelled = true; if (unsubscribe) unsubscribe(); };
  }, []);

  // Unfinished-JSA compliance modal — shown when driver has prior-day JSAs
  // with wells stamped but never signed off.
  const [unfinished, setUnfinished] = useState<UnfinishedJsa[]>([]);
  const [showUnfinished, setShowUnfinished] = useState(false);
  // Welcome is scoped to this authenticated entry or required read request.
  // Suppressed while the unfinished-JSA modal is showing.
  const [showWelcome, setShowWelcome] = useState(false);
  const [welcomeName, setWelcomeName] = useState('');
  const [welcomeRequestId, setWelcomeRequestId] = useState<string | null>(null);
  const welcomeKeyRef = useRef('');
  const welcomeInspectionRef = useRef(0);
  const [welcomeOwner, setWelcomeOwner] = useState('');
  const [unauthSurface, setUnauthSurface] = useState<'legacy_login' | 'unverified_gate'>('legacy_login');
  const [returnTarget, setReturnTarget] = useState<GovernedReturnTarget>('suite');
  const [governedSessionReady, setGovernedSessionReady] = useState(false);
  const [hasActiveGovernedLaunch, setHasActiveGovernedLaunch] = useState(false);
  const [authWorkflowIsolation, setAuthWorkflowIsolation] = useState(unresolvedJobDetailsIsolation);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const [identityInspectionPending, setIdentityInspectionPending] = useState(true);
  const identityInspectionGeneration = useRef(0);
  const [governedWatcherBinding, setGovernedWatcherBinding] = useState<LogoutWatcherBinding | null>(null);

  const completeVerifiedLogout = async (onVerified?: () => void | Promise<void>) => {
    const result = await logout();
    if (!result.verified) {
      setLogoutFailed(true);
      return false;
    }
    setLogoutFailed(false);
    await onVerified?.();
    return true;
  };

  const checkUnfinishedJsas = async () => {
    try {
      if (!session?.driverId) return;

      const todayStr = new Date().toISOString().slice(0, 10);
      const activeShiftId = await AsyncStorage.getItem('wellbuilt-current-shift-id').catch(() => null);

      // "Remind me later" persistence — keyed by current scope so a new
      // shift on the same calendar day re-arms the prompt (driver
      // explicitly started a new shift; we shouldn't carry over the
      // prior shift's dismissal). Falls back to date keying when no
      // shift is active.
      //
      // Two layers of suppression:
      //   1. session-level (module-scoped sessionUnfinishedSuppressed)
      //      — survives modal re-mount within the same app process,
      //        immune to AsyncStorage write failures.
      //   2. persistent (AsyncStorage @jsa/unfinishedDismissed:{scope})
      //      — survives app restart within the same shift/day.
      const dismissKey = activeShiftId
        ? `@jsa/unfinishedDismissed:${activeShiftId}`
        : `@jsa/unfinishedDismissed:date:${todayStr}`;
      const persistedDismissAt = await AsyncStorage.getItem(dismissKey).catch(() => null);
      const remindLaterSuppressed = sessionUnfinishedSuppressed || !!persistedDismissAt;

      const list = await getUnfinishedJsas(session.driverId);

      // Strict scope filter — fixes fresh-install bug where prior-date
      // unfinished JSAs surfaced during an active shift. The active
      // screen shows ONLY current-shift records; prior days remain
      // accessible from the Saved JSAs tab.
      //
      //   activeShiftId present → keep j.shiftId === activeShiftId
      //   activeShiftId absent  → keep j.date    === todayStr
      //
      // Records failing the predicate are counted as historicalSuppressed
      // (not deleted, not auto-discarded — just hidden from the active
      // surface, accessible via Saved JSAs).
      const filtered: UnfinishedJsa[] = [];
      let historicalSuppressed = 0;
      for (const j of list) {
        const passes = activeShiftId
          ? !!j.shiftId && j.shiftId === activeShiftId
          : j.date === todayStr;
        if (passes) filtered.push(j);
        else historicalSuppressed++;
      }

      const willShow = filtered.length > 0 && !remindLaterSuppressed;
      console.log(JSON.stringify({
        tag: '[JSA-unfinished.modal]',
        totalFetched: list.length,
        currentScopeShown: filtered.length,
        historicalSuppressed,
        remindLaterSuppressed,
        currentShiftId: activeShiftId || null,
        currentDate: todayStr,
        willShow,
      }));

      setUnfinished(filtered);
      setShowUnfinished(willShow);
    } catch (err) {
      console.warn('[JSA] checkUnfinishedJsas failed:', err);
    }
  };

  const maybeShowWelcome = async (inspection: number) => {
    try {
      if (!session) return;
      if (pathname !== '/' && pathname !== '/(tabs)') return;
      const { loadUsableGovernedSession } = await import('../services/sso/jsaGovernedAuthLive');
      const { loadLaunchContext, loadRequestContext, loadGovernedTerminalFailure } = await import('../services/sso/jsaRuntime');
      const { decideGovernedJobPopulate } = await import('../services/sso/jsaGovernedJobFields');
      const owner = await loadUsableGovernedSession();
      if (!owner || owner.uid !== session.uid || owner.generation !== session.generation) return;
      const { welcomeAlreadyEntered } = await import('../services/jsaStayReturn');
      const launch = await loadLaunchContext();
      if (!launch && welcomeAlreadyEntered(owner.uid, owner.generation)) return;
      const context = await loadRequestContext();
      const failure = await loadGovernedTerminalFailure();
      const populated = decideGovernedJobPopulate({ launchRequestId: launch?.requestId, context, explicitFailure: terminalFailureMatches(failure, launch?.requestId ?? null) });
      if (launch && populated.kind !== 'populate') return;
      if (!launch && !(await (await import('../services/standaloneJsa')).standaloneAccess())) return;
      const current = await loadUsableGovernedSession();
      if (!current || current.uid !== owner.uid || current.generation !== owner.generation) return;
      if (welcomeInspectionRef.current !== inspection) return;
      const key = `${owner.uid}:${owner.companyId}:${launch?.requestId || 'standalone'}`;
      if (welcomeKeyRef.current === key) return;
      welcomeKeyRef.current = key;
      setWelcomeOwner(`${owner.uid}:${owner.generation}`);
      setWelcomeRequestId(populated.kind === 'populate' ? populated.requestId : null);
      const fullName = session.legalName || session.displayName || '';
      const firstName = fullName.trim().split(/\s+/)[0] || '';
      setWelcomeName(firstName);
      setShowWelcome(true);
    } catch {}
  };

  const resolveUnauthSurface = async () => {
    if(!platformAccountReady)return;
    const inspection = ++identityInspectionGeneration.current;
    setIdentityInspectionPending(true);
    try {
      const target = await readGovernedReturnTarget();
      const pending = await AsyncStorage.getItem(WBT_READ_REQUEST_KEY);
      const returnTo = await AsyncStorage.getItem('jsa_returnTo');
      const { loadLaunchContext, loadGovernedTerminalFailure, loadRequestContext } = await import('../services/sso/jsaRuntime');
      const { hasPendingLogoutFailure } = await import('../services/logoutJsaCompletely');
      const { inspectGovernedIdentityStartupDetailed } = await import('../services/sso/jsaIdentityStartupLive');
      const { strictStartupPresentation } = await import('../services/sso/jsaIdentityStartupContract');
      const governedLaunch = await loadLaunchContext();
      const identityInspection = await inspectGovernedIdentityStartupDetailed({preferCached:true});
      const identityState = identityInspection.state;
      const presentation = strictStartupPresentation(identityState);
      const markerRequiresRetry = await hasPendingLogoutFailure();
      const marker = await loadGovernedTerminalFailure();
      const ctx = await loadRequestContext();
      if (inspection !== identityInspectionGeneration.current) return;
      setHasActiveGovernedLaunch(!!governedLaunch);
      setLogoutFailed(markerRequiresRetry || presentation.retrySignOutVisible);
      setGovernedSessionReady(presentation.governedReady);
      setGovernedWatcherBinding((previous) => {
        const next = identityInspection.binding;
        if (!previous || !next) return next;
        return previous.uid === next.uid && previous.driverId === next.driverId && previous.companyId === next.companyId
          ? previous : next;
      });
      const surface = decideUnauthenticatedOverlay({
        governedReturnRequired: !!target,
        hasPendingRequest: !!pending || !!governedLaunch,
        isGovernedLaunch: returnTo === 'wbt' || returnTo === 'wbs' || returnTo === 'wellbuilt-suite' || !!governedLaunch,
      });
      setUnauthSurface(governedLaunch ? surface : 'legacy_login');
      if (target) setReturnTarget(target);
      const match = authoritativeContextMatchesLaunch({
        launchRequestId: governedLaunch?.requestId,
        contextRequestId: ctx?.requestId,
      });
      const failed = terminalFailureMatches(marker, governedLaunch?.requestId ?? null);
      const isolation = presentation.protectedContentBlocked
        ? unresolvedJobDetailsIsolation()
        : decideJobDetailsIsolation({
          resolved: true,
          authoritySurface: surface === 'unverified_gate' ? 'unverified_gate' : null,
          explicitGovernedFailure: failed,
          hasGovernedLaunch: !!governedLaunch,
          hasUsableGovernedSession: presentation.governedReady,
          hasMatchingAuthoritativeContext: match,
          authPending: !!governedLaunch && identityState === 'standalone' && !failed,
        });
      setAuthWorkflowIsolation(isolation);
    } catch {
      if (inspection !== identityInspectionGeneration.current) return;
      setLogoutFailed(true);
      setGovernedSessionReady(false);
      setGovernedWatcherBinding(null);
      setUnauthSurface('legacy_login');
      setAuthWorkflowIsolation(unresolvedJobDetailsIsolation());
    } finally {
      if (inspection === identityInspectionGeneration.current) setIdentityInspectionPending(false);
    }
  };

  useEffect(() => {
    if(!platformAccountReady)return;
    let unsubscribe: (() => void) | null = null;
    let disposed = false;
    let unsubscribeWorkflow: (() => void) | null = null;
    void import('../services/sso/jsaRuntime').then(({ subscribeGovernedSessionRevision, subscribeGovernedWorkflowRevision }) => {
      if (disposed) return;
      unsubscribe = subscribeGovernedSessionRevision(() => {
        void resolveUnauthSurface();
      });
      unsubscribeWorkflow = subscribeGovernedWorkflowRevision(() => {
        void resolveUnauthSurface();
      });
    }).catch(() => { if (!disposed) setLogoutFailed(true); });
    return () => { disposed = true; unsubscribe?.(); unsubscribeWorkflow?.(); };
  }, [platformAccountReady]);

  const leaveGovernedForStandalone = async () => {
    await completeVerifiedLogout(() => {
      setHasActiveGovernedLaunch(false);
      setGovernedSessionReady(false);
      setGovernedWatcherBinding(null);
      setUnauthSurface('legacy_login');
      setAuthWorkflowIsolation(decideJobDetailsIsolation({
        resolved: true, authoritySurface: null, explicitGovernedFailure: false,
        hasGovernedLaunch: false, hasUsableGovernedSession: false,
        hasMatchingAuthoritativeContext: false, authPending: false,
      }));
      router.replace('/login');
    });
  };

  // Clear SSO suppression once auth succeeds
  useEffect(() => {
    if (isAuthenticated && ssoInProgress) setSsoInProgress(false);
  }, [isAuthenticated, ssoInProgress]);

  // On successful auth, check for unfinished JSAs + welcome.
  useEffect(() => {
    if (isAuthenticated) {
      checkUnfinishedJsas();
    } else {
      setShowWelcome(false);
      resolveUnauthSurface();
    }
  }, [isAuthenticated]);

  useEffect(() => {
    const inspection = ++welcomeInspectionRef.current;
    if (!isAuthenticated || (pathname !== '/' && pathname !== '/(tabs)')) setShowWelcome(false);
    else void maybeShowWelcome(inspection);
    return () => { ++welcomeInspectionRef.current; };
  }, [isAuthenticated, session?.uid, session?.generation, pathname, governedSessionReady]);

  useEffect(() => {
    resolveUnauthSurface();
  }, [platformAccountReady]);

  // Authenticated artifact settlement — independent of navigation/screen.
  // Direct-icon and foreground recoveries must persist even when home
  // immediately routes a completed context to governed-status.
  useEffect(() => {
    const settleIfUsable = () => {
      void import('../services/sso/jsaArtifactLive')
        .then((m) => m.settleGovernedArtifactQueueIfAuthenticated())
        .catch(() => {});
    };
    settleIfUsable();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') settleIfUsable();
    });
    return () => sub.remove();
  }, []);

  // Direct-icon / cold start: begin Suite PKCE automatically. Never
  // substitute manual login for governed auth.
  useEffect(() => {
    if(!platformAccountReady)return;
    if(preparedEntryPath)return;
    let cancelled = false;
    const generation = liveDelivery.current;
    (async () => {
      try {
        const { mintAttempt } = await import('../services/sso/jsaRuntime');
        const { loadUsableGovernedSession } = await import('../services/sso/jsaGovernedAuthLive');
        const { decideBootstrap } = await import('../services/sso/jsaBootstrap');
        const { isLegacyJsaLaunchUrl } = await import('../services/sso/jsaLaunch');
        const { buildAuthorizeUrl } = await import('../services/sso/jsaPkce');
        const url = await Linking.getInitialURL();
        if (!url) await AsyncStorage.setItem('@jsa/installationSeen', '1').catch(() => {});
        if(url && /^jsaapp:\/\/(?:app-open|offline-job)(?:[/?#]|$)/i.test(url))return; // Canonical owner-aware entry route owns this delivery.
        const session = await loadUsableGovernedSession();
        const decision = decideBootstrap({
          hasPersistedSession: !!session || isAuthenticated,
          incomingUrl: url,
          isCallback: !!url && url.includes('sso-callback'),
          isLaunch: !!url && url.includes('://start'),
          isLegacyLaunch: !!url && isLegacyJsaLaunchUrl(url),
          isDirectIcon: !url,
        });
        if (cancelled) return;
        if (decision.action === 'handle_launch' && url) {
          const { consumeJsaStart, hrefAfterStart } = await import('../services/sso/jsaStartLive');
          // Bootstrap url comes from getInitialURL — INITIAL provenance.
          // This effect re-runs on isAuthenticated false→true, replaying
          // the task's ORIGINAL intent; it must never masquerade as live.
          const result = await consumeJsaStart(url, 'initial');
          if(cancelled)return;
          // Stale replay / superseded / not-a-start: return IMMEDIATELY.
          // An ignored bootstrap delivery navigates nowhere, exposes no
          // stale local content, and triggers no protected get.
          if (result.kind === 'ignored') return;
          if (result.kind === 'need_auth' || result.kind === 'duplicate') {
            setSsoInProgress(true);
            return;
          }
          const href = await hrefAfterStart(result);
          if (!cancelled && href) router.replace(href as any);
          return;
        }
        if (decision.action === 'resume_session') {
          const { lastJsaScreen } = await import('../services/jsaScreenResume');
          const href = await lastJsaScreen();
          if (!cancelled && generation === liveDelivery.current) {
            setSsoInProgress(false);
            router.replace((href || '/(tabs)') as any);
          }
          return;
        }
        if (decision.action === 'open_suite_authorize') {
          const Crypto = await import('expo-crypto');
          const attempt = await mintAttempt({
            purpose: 'app_access',
            randomBytes: (n) => Crypto.getRandomBytesAsync(n),
            sha256Hex: async (s) => {
              const hex = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, s);
              return hex;
            },
            nowMs: () => Date.now(),
          });
          await Linking.openURL(buildAuthorizeUrl(attempt));
        }
      } catch {
        await resolveUnauthSurface();
      }
    })();
    return () => { cancelled = true; };
  }, [isAuthenticated,platformAccountReady,preparedEntryPath]);

  // Keep system navigation visible while forms and action bars respect safe areas.
  useEffect(() => {
    const showNavBar = () => {
      if (Platform.OS === 'android') {
        NavigationBar.setVisibilityAsync('visible').catch(() => {});
        NavigationBar.setBehaviorAsync('inset-touch').catch(() => {});
        NavigationBar.setBackgroundColorAsync('#00000000').catch(() => {});
        NavigationBar.setButtonStyleAsync('light').catch(() => {});
      }
    };
    showNavBar();
    // One authenticated canonical logoutAt listener replaces vc20's
    // three-second full-profile callable polling. Resume performs one
    // immediate bound read; network/auth errors are explicitly ignored.
    let active = AppState.currentState === 'active';
    let checking = false;
    let disposed = false;
    let stopMountedWatcher: (() => void) | null = null;
    const handleSignal = async () => {
      if (!active || checking) return;
      checking = true;
      try {
        await completeVerifiedLogout(() => router.replace('/login'));
      } finally { checking = false; }
    };
    if (governedSessionReady && governedWatcherBinding) void import('../services/sso/jsaLogoutWatcherLive').then(async (watcher) => {
      stopMountedWatcher = () => watcher.governedWatcherCoordinator.dispose();
      if (disposed) return;
      await watcher.governedWatcherCoordinator.activate(governedWatcherBinding,
        (expected) => watcher.startGovernedLogoutWatcher(handleSignal, () => {}, expected));
    }).catch(() => {});
    const appStateSub = AppState.addEventListener('change', (state) => {
      active = state === 'active';
      if (state === 'active') {
        showNavBar();
        void import('../services/sso/jsaRuntime').then(async ({ loadGovernedSession }) => {
          if (await loadGovernedSession()) {
            const { checkGovernedLogoutSignalOnce } = await import('../services/sso/jsaLogoutWatcherLive');
            if (await checkGovernedLogoutSignalOnce()) await handleSignal();
          }
        }).catch(() => {});
        if (isAuthenticated) {
          // Re-surface unfinished-JSA nag on foreground
          checkUnfinishedJsas();
        }
      }
    });
    return () => {
      disposed = true;
      stopMountedWatcher?.();
      appStateSub.remove();
    };
  }, [isAuthenticated, governedSessionReady, governedWatcherBinding, logout, router]);

  // Handle SSO deep links while app is running (warm start).
  // Cold-start deep links are handled by the /login route directly.
  useEffect(() => {
    if(!platformAccountReady)return;
    const handleDeepLink = async (event: { url: string }) => {
      if(/^jsaapp:\/\/offline-job(?:[/?#]|$)/i.test(event.url)){
        await (await import('../services/sso/jsaStartOwner')).supersedeStartForPreparedEntry();
        return;
      }
      try {
        // Cascade logout from WB S — only if this session was started via SSO
        if (event.url?.includes('logout')) {
          const authMethod = await SecureStore.getItemAsync('jsa_authMethod');
          const { loadGovernedSession } = await import('../services/sso/jsaRuntime');
          if (authMethod !== 'sso' && !(await loadGovernedSession())) {
            console.log('[JSA] Ignoring logout deep link — session is manual, not SSO');
            return;
          }
          console.log('[JSA] Logout deep link received from WB S — clearing SSO session');
          await completeVerifiedLogout(() => router.replace('/login'));
          return;
        }

        if (event.url?.includes('sso-callback')) {
          const { consumeJsaSsoCallback, hrefAfterJsaCallback } = await import('../services/sso/jsaCallbackLive');
          const result = await consumeJsaSsoCallback(event.url);
          if (result.kind === 'exchanged' || result.kind === 'duplicate') {
            await resolveUnauthSurface();
            const href = await hrefAfterJsaCallback(result);
            router.replace(href as any);
          } else {
            await markGovernedReturnRequired('suite');
            await resolveUnauthSurface();
          }
          setSsoInProgress(false);
          return;
        }

        const parsed = Linking.parse(event.url);
        if (parsed.path === 'login' && parsed.queryParams?.hash && parsed.queryParams?.name) {
          const { beginSuiteCardAuthorization } = await import('../services/sso/jsaSuiteCardLive');
          const result = await beginSuiteCardAuthorization();
          if (result === 'usable') router.replace('/(tabs)');
          else if (result === 'fail_closed') {
            router.replace({ pathname: '/governed-status', params: { mode: 'fail', refusal: 'unauthenticated' } } as any);
          } else setSsoInProgress(true);
          return;
        }

        // Governed WB-T launch — shared start owner. Never hash/name login.
        {
          const { isJsaStartUrl, consumeJsaStart, hrefAfterStart } =
            await import('../services/sso/jsaStartLive');
          if (isJsaStartUrl(event.url)) {
            await AsyncStorage.setItem('jsa_returnTo', 'wbt').catch(() => {});
            // Linking 'url' event — a fresh LIVE delivery.
            const result = await consumeJsaStart(event.url, 'live');
            // Stale replay / superseded run — a launch that is not the
            // owned one may not touch UI or overlay state at all.
            if (result.kind === 'ignored') return;
            if (result.kind === 'fail_closed') {
              await markGovernedReturnRequired('wbt');
            }
            if (result.kind === 'need_auth' || result.kind === 'duplicate') {
              setSsoInProgress(true);
              return;
            }
            const href = await hrefAfterStart(result);
            if (href) router.replace(href as any);
            setSsoInProgress(result.kind === 'ready');
            return;
          }
        }

        // JSA auto-fill from WB T / WB S / WB M: jsaapp://start?driverName=...&wellName=...&returnTo=...
        if (parsed.path === 'start' && parsed.queryParams) {
          console.log('[JSA] Start deep link received with params:', Object.keys(parsed.queryParams));
          // SSO login if hash provided — never during a governed request.
          let ssoOk = false;
          const { loadLaunchContext } = await import('../services/sso/jsaRuntime');
          if (await loadLaunchContext()) {
            await markGovernedReturnRequired('wbt');
            router.replace({ pathname: '/governed-status', params: { mode: 'fail', refusal: 'malformed' } } as any);
            return;
          }
          if (parsed.queryParams.hash && parsed.queryParams.name) {
            const { beginSuiteCardAuthorization } = await import('../services/sso/jsaSuiteCardLive');
            ssoOk = (await beginSuiteCardAuthorization()) !== 'fail_closed';
          }
          const explicitShift = typeof parsed.queryParams.shiftId === 'string'
            ? parsed.queryParams.shiftId
            : '';
          const governed = !!(
            parsed.queryParams.hash ||
            parsed.queryParams.returnTo === 'wbt' ||
            parsed.queryParams.returnTo === 'wellbuilt-suite' ||
            parsed.queryParams.returnTo === 'wbs'
          );
          if (governed && (!/^\d{4}-\d{2}-\d{2}_\d{6}$/.test(explicitShift) || (parsed.queryParams.hash && parsed.queryParams.name && !ssoOk))) {
            await markGovernedReturnRequired(parsed.queryParams.returnTo === 'wbt' ? 'wbt' : 'suite');
          }
          // Store params for auto-fill — home screen reads these on mount
          await AsyncStorage.setItem('jsa_autofill', JSON.stringify(parsed.queryParams));
          // ALSO persist jsa_returnTo here (in addition to (tabs)/index.tsx
          // line 180 which reads from autofill on hydration). This is the
          // canonical write path for the source-app return label — landing
          // here from WB T was previously relying on autofill consumption,
          // which was gated on autofillConsumedRef and only fired once per
          // mount. Writing the key immediately at deep-link-arrival makes
          // the label correct regardless of (tabs) mount state.
          if (parsed.queryParams.returnTo) {
            await AsyncStorage.setItem('jsa_returnTo', String(parsed.queryParams.returnTo)).catch(() => {});
          }
          // WB-T fresh-read RECEIPT request (8/6) — same capture as the
          // cold-start route: valid → replace stored context (explicit
          // restart); absent/invalid → clear it (one request can never be
          // satisfied by another flow's parameters).
          {
            const { captureReadRequestFromParams } = await import('../services/wbtReadRequest');
            await captureReadRequestFromParams(parsed.queryParams as Record<string, unknown>);
          }
          // Navigate to home tab to start the JSA
          if (router.canDismiss()) router.dismissAll();
          router.replace('/(tabs)');
        }
      } catch (err) {
        console.error('[JSA] Deep link parse error:', err);
      }
    };

    // Listen for deep links while app is running
    const subscription = Linking.addEventListener('url', handleDeepLink);

    // Cold start: check initial URL for SSO login or logout
    Linking.getInitialURL().then(async (url) => {
      if (liveDelivery.current) return;
      if (!url) {
        await AsyncStorage.setItem('@jsa/installationSeen', '1').catch(() => {});
        setSsoInProgress(false);
        return;
      }
      if(/^jsaapp:\/\/offline-job(?:[/?#]|$)/i.test(url)){setSsoInProgress(false);return;}
      if (url.includes('logout')) {
        const authMethod = await SecureStore.getItemAsync('jsa_authMethod');
        const { loadGovernedSession } = await import('../services/sso/jsaRuntime');
        if (authMethod === 'sso' || await loadGovernedSession()) {
          console.log('[JSA] Cold start logout deep link from WB S');
          await completeVerifiedLogout(() => router.replace('/login'));
        }
        setSsoInProgress(false);
        return;
      }
      if (url.includes('sso-callback')) {
        const { consumeJsaSsoCallback, hrefAfterJsaCallback } = await import('../services/sso/jsaCallbackLive');
        const result = await consumeJsaSsoCallback(url);
        if (result.kind === 'exchanged' || result.kind === 'duplicate') {
          await resolveUnauthSurface();
          const href = await hrefAfterJsaCallback(result);
          router.replace(href as any);
        } else {
          await markGovernedReturnRequired('suite');
          await resolveUnauthSurface();
        }
        setSsoInProgress(false);
        return;
      }
      // Start deep link — shared owner. Do not defer to start.tsx mounting.
      if (url.includes('/start') || url.includes('://start')) {
        const { isJsaStartUrl, consumeJsaStart, hrefAfterStart } =
          await import('../services/sso/jsaStartLive');
        const { isLegacyJsaLaunchUrl, parseJsaLaunchUrl } = await import('../services/sso/jsaLaunch');
        if (isJsaStartUrl(url) || isLegacyJsaLaunchUrl(url) || parseJsaLaunchUrl(url).ok) {
          await AsyncStorage.setItem('jsa_returnTo', 'wbt').catch(() => {});
          // getInitialURL — INITIAL provenance: legitimate on cold start,
          // but a warm re-read replays the task's original intent and must
          // never displace a live delivery.
          const result = await consumeJsaStart(url, 'initial');
          // Stale replay / superseded run — never steers UI.
          if (result.kind === 'ignored') return;
          if (result.kind === 'fail_closed') {
            await markGovernedReturnRequired('wbt');
          }
          if (result.kind === 'need_auth' || result.kind === 'duplicate') {
            setSsoInProgress(true);
            return;
          }
          const href = await hrefAfterStart(result);
          if (href) router.replace(href as any);
          setSsoInProgress(result.kind === 'ready');
          return;
        }
        console.log('[JSA] Cold start deep link with params — start.tsx will handle');
        const parsed = Linking.parse(url);
        const qp = parsed.queryParams || {};
        let ssoOk = false;
        if (qp.hash && qp.name) {
          // Legacy identity fields are ignored; use governed Suite PKCE.
          const { beginSuiteCardAuthorization } = await import('../services/sso/jsaSuiteCardLive');
          ssoOk = (await beginSuiteCardAuthorization()) !== 'fail_closed';
        }
        // Persist returnTo immediately on cold start too (mirrors warm-
        // start handler above). start.tsx also writes this, but it only
        // fires when start.tsx is the routed screen — _layout.tsx warm
        // start path bypasses start.tsx entirely.
        if (qp.returnTo) {
          await AsyncStorage.setItem('jsa_returnTo', String(qp.returnTo)).catch(() => {});
        }
        const explicitShift = typeof qp.shiftId === 'string' ? qp.shiftId : '';
        const governed = !!(qp.hash || qp.returnTo === 'wbt' || qp.returnTo === 'wellbuilt-suite' || qp.returnTo === 'wbs');
        if (governed && (!/^\d{4}-\d{2}-\d{2}_\d{6}$/.test(explicitShift) || (qp.hash && qp.name && !ssoOk))) {
          await markGovernedReturnRequired(qp.returnTo === 'wbt' ? 'wbt' : 'suite');
        }
        setSsoInProgress(false);
        return;
      }
      // SSO login deep link — login.tsx handles the actual auth,
      // but we keep the overlay suppressed until auth state settles
      if (url.includes('login') && url.includes('hash=')) {
        const { loadUsableGovernedSession } = await import('../services/sso/jsaGovernedAuthLive');
        if (await loadUsableGovernedSession()) {
          const { lastJsaScreen } = await import('../services/jsaScreenResume');
          const previous = await lastJsaScreen();
          if (liveDelivery.current) return;
          router.replace((previous || '/(tabs)') as any);
          setSsoInProgress(false);
          return;
        }
        console.log('[JSA] Cold start Suite card launch without a usable session — starting governed authorization');
        const { beginSuiteCardAuthorization } = await import('../services/sso/jsaSuiteCardLive');
        const result = await beginSuiteCardAuthorization();
        if (result === 'usable') router.replace('/(tabs)');
        else if (result === 'fail_closed') {
          router.replace({ pathname: '/governed-status', params: { mode: 'fail', refusal: 'unauthenticated' } } as any);
        } else setSsoInProgress(true);
        return;
      }
      setSsoInProgress(false);
    });

    return () => subscription.remove();
  }, [logout,platformAccountReady]);

  // IMPORTANT: Always render the Stack so Expo Router can match deep link routes.
  // If we return null or a plain View here, deep links like jsaapp://login?hash=...
  // get "Unmatched Route" because the navigation tree isn't mounted.
  // Splash/LoginScreen overlay on top when not authenticated.
  return (
    <ThemeProvider>
      <NavThemeProvider value={navigationTheme}>
        <JsaHomeProvider ordinaryEntryVerified={canBrowseJsaHome({authenticated:isAuthenticated,identityReady:governedSessionReady,ownerMatches:!!session&&!!governedWatcherBinding&&governedWatcherBinding.uid===session.uid&&governedWatcherBinding.driverId===session.driverId&&governedWatcherBinding.companyId===session.companyId,inspectionPending:identityInspectionPending,hasGovernedLaunch:hasActiveGovernedLaunch,isolationBlocked:authWorkflowIsolation.blocked})}>
        <View style={{ flex: 1, backgroundColor: 'transparent' }}>
          <JsaAppBackground />
          <NavigationStack />
          <BrandedAlertHost />

          {/* Welcome greeting — scoped to the authenticated entry/request, unless an unfinished-JSA
              nag is also pending (compliance takes priority). */}
          {isAuthenticated && !preparedRequestReady && (
            <WelcomeModal
              visible={showWelcome && !showUnfinished && welcomeOwner === `${session?.uid}:${session?.generation}`}
              driverFirstName={welcomeName}
              nextStep={welcomeRequestId ? 'read' : 'details'}
              onDismiss={() => {
                setShowWelcome(false);
                if (welcomeRequestId) router.setParams({ welcomeReadRequestId: welcomeRequestId });
              }}
            />
          )}

          {/* Unfinished JSA compliance modal — shown on auth + on foreground */}
          {isAuthenticated && !preparedRequestReady && (
            <UnfinishedJsasModal
              visible={showUnfinished}
              list={unfinished}
              onResume={(date, wellNames) => {
                // Stash resume target so (tabs)/index.tsx can pre-fill form
                // with the correct date + wells.
                AsyncStorage.setItem(
                  'jsa_resume',
                  JSON.stringify({ date, wellNames }),
                ).catch(() => {});
                setShowUnfinished(false);
                if (router.canDismiss()) router.dismissAll();
                router.replace('/(tabs)');
              }}
              onDiscard={async (date, reason) => {
                if (!session?.driverId) return;
                const ok = await discardJsa(session.driverId, date, reason);
                if (ok) {
                  setUnfinished(prev => prev.filter(j => j.date !== date));
                  // Auto-close modal if this was the last unfinished one
                  setTimeout(() => {
                    setUnfinished(current => {
                      if (current.length === 0) setShowUnfinished(false);
                      return current;
                    });
                  }, 0);
                }
              }}
              onClose={async () => {
                // Two-layer "Remind me later" suppression:
                //   1. Module-scoped session flag — instant, immune to
                //      AsyncStorage failure, and short-circuits any
                //      subsequent re-check within this app process.
                //   2. Persistent AsyncStorage flag keyed by the
                //      current scope (shiftId when active, date when
                //      not) so the suppression survives app restart
                //      but a NEW shift legitimately re-arms the prompt.
                sessionUnfinishedSuppressed = true;
                const todayStr = new Date().toISOString().slice(0, 10);
                const activeShiftId = await AsyncStorage.getItem('wellbuilt-current-shift-id').catch(() => null);
                const dismissKey = activeShiftId
                  ? `@jsa/unfinishedDismissed:${activeShiftId}`
                  : `@jsa/unfinishedDismissed:date:${todayStr}`;
                await AsyncStorage.setItem(dismissKey, new Date().toISOString()).catch(() => {});
                setShowUnfinished(false);
              }}
            />
          )}

          {/* Splash overlay while checking auth */}
          {!preparedRequestReady && (mode === 'checking' || identityInspectionPending) && (
            <View style={[styles.splash, styles.overlay]}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          )}

          {/* Governed /start resolving — fail-closed presentation. While a
              valid launch candidate is being processed, only this
              connecting surface shows; historical local records never
              paint as the active launch. */}
          {!preparedRequestReady && launchResolutionBlocksContent(startResolving) && (
            <View style={[styles.splash, styles.overlay]}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={{ color: colors.textMuted, marginTop: 12, fontSize: 15 }}>
                {t(GOVERNED_RESOLVING_COPY)}
              </Text>
            </View>
          )}

          {/* Unauthenticated overlay. A governed launch / leftover SSO
              session that could not be verified must NOT fall through to
              manual name/passcode as a substitute for governed auth. */}
          {!preparedRequestReady && mode !== 'checking' && !isAuthenticated && !ssoInProgress && !governedSessionReady && (
            <View style={styles.overlay}>
              {unauthSurface === 'unverified_gate' ? (
                <ShiftAuthorityGate variant="overlay" returnTarget={returnTarget}
                  hasGovernedLaunch={hasActiveGovernedLaunch}
                  onOpenStandalone={() => { void leaveGovernedForStandalone(); }}
                  onSignOut={() => { void leaveGovernedForStandalone(); }} />
              ) : (
                <LoginScreen />
              )}
            </View>
          )}
          {!preparedRequestReady && mode !== 'checking' && isAuthenticated && authWorkflowIsolation.blocked && pathname !== '/settings' && (
            <View style={styles.overlay}>
              <GovernedIsolationSurface
                kind={authWorkflowIsolation.surface}
                returnTarget={returnTarget}
                variant="overlay"
                hasGovernedLaunch={hasActiveGovernedLaunch}
                onOpenStandalone={() => { void leaveGovernedForStandalone(); }}
                onSignOut={() => { void leaveGovernedForStandalone(); }}
                onOpenSettings={() => router.push('/settings')}
              />
            </View>
          )}
          {logoutFailed && (
            <View style={[styles.overlay, styles.logoutFailureOverlay]}>
              <View style={styles.logoutFailureCard}>
                <Text style={styles.logoutFailureTitle}>{t('Sign out incomplete')}</Text>
                <Text style={styles.logoutFailureCopy}>{t('Authentication could not be cleared and verified. Retry before opening standalone or changing drivers.')}</Text>
                <TouchableOpacity style={styles.logoutRetry} onPress={() => { void completeVerifiedLogout(() => router.replace('/login')); }}>
                  <Text style={styles.logoutRetryText}>{t('Retry sign out')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
        <StatusBar style="light" />
        </JsaHomeProvider>
      </NavThemeProvider>
    </ThemeProvider>
  );
}

function JsaRootContent() {
  useEffect(()=>require('../services/driverSettings').settings.observe(),[]);
  useEffect(()=>{let off:(()=>void)|undefined;let active=true;void import('../services/standaloneJsa').then(m=>{if(active)off=m.installStandaloneDelivery();});return()=>{active=false;off?.();};},[]);
  useEffect(()=>{let off:(()=>void)|undefined;let active=true;void import('../services/sso/jsaArtifactLive').then(m=>{if(active)off=m.installJsaArtifactDelivery();});return()=>{active=false;off?.();};},[]);
  return (
    <SafeAreaProvider>
      <LanguageProvider>
        <AuthProvider>
          <AppContent />
        </AuthProvider>
      </LanguageProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.background,
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  logoutFailureOverlay: { backgroundColor: colors.background, justifyContent: 'center', padding: 24, zIndex: 30 },
  logoutFailureCard: { backgroundColor: colors.card, padding: 24, borderRadius: 14, borderWidth: 1, borderColor: colors.border },
  logoutFailureTitle: { color: colors.textDark, fontSize: 20, fontWeight: '800', textAlign: 'center' },
  logoutFailureCopy: { color: colors.textMuted, fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 12 },
  logoutRetry: { backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 14, marginTop: 20, alignItems: 'center' },
  logoutRetryText: { color: '#000', fontSize: 16, fontWeight: '800' },
});

const DeviceAccountGate=require('../modules/wellbuilt-platform/AccountGate');
const restoreDeviceAccount=()=>import('../services/deviceAccount').then(m=>m.restoreJsaDeviceAccount());
const clearDeviceAccount=async()=>{await import('../services/logoutJsaCompletely').then(m=>m.logoutJsaCompletely(()=>{}));};
export default function RootLayout(){return <DeviceAccountGate restore={restoreDeviceAccount} returnToHub={()=>{void import('react-native').then(m=>m.Linking.openURL('wellbuilt-suite://home'));}} clearLocal={clearDeviceAccount}><JsaRootContent /></DeviceAccountGate>;}
