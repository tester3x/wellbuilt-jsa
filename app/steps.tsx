import {usePreparedRead} from '../services/PreparedJsaFlow';
import { assignedJsaNumber } from '../services/jsaResumeProjection';
import { readStandaloneDraftReference } from '../services/jsaDraftReference';
import { BrandedAlert as Alert } from '../services/brandedAlert';
import {loadTaskSelectionDraft,freezeTaskSelectionDraft} from '../services/jsaTaskSelectionDraft';
import TaskAssessmentPicker from '../components/TaskAssessmentPicker';
import {assembleTaskAssessments,loadTaskAssessments} from '../services/jsaTaskTemplates';
import MoreMenu from '../components/MoreMenu';
import { jsaFlowFooterStyles as footer } from '../components/jsaFlowFooterStyles';
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Animated, {
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withSequence,
    withTiming
} from "react-native-reanimated";

import { JsaSummaryCard, buildLocationActivityRows } from "../components/jsa";
import { colors } from "../constants/colors";
import { JSA_STEPS, type JSAStep } from "../constants/jsaTemplate";
import { useLanguage } from "./contexts/LanguageContext";
import { useTheme } from "./contexts/ThemeContext";
import GovernedIsolationSurface from "../components/GovernedIsolationSurface";
import type { IsolationReason } from "../services/sso/jsaJobDetailsIsolation";
import {
  applyGovernedJobHandoff,
  decideGovernedJobPopulate,
  decideGovernedJobScreen,
  type GovernedJobPopulate,
} from "../services/sso/jsaGovernedJobFields";

// BYOJSA: Use company template if available, fall back to hardcoded default

// Extended colors specific to steps screen — derive from accent in render
const stepColors = {
  primarySoft: "#FFF3D6",    // light gold tint
  borderStrong: "#CFCFCF",
};

export default function StepsScreen() {
  const preparedRead=usePreparedRead();
  const router = useRouter();
  const [stepsGuard, setStepsGuard] = useState<'unresolved' | 'allowed' | 'denied'>('unresolved');
  const [guardReason, setGuardReason] = useState<IsolationReason>('unresolved');
  const [jobPopulate, setJobPopulate] = useState<GovernedJobPopulate>({
    kind: 'none',
    reason: 'unset',
  });
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if(preparedRead){const verified=await preparedRead.resolve();if(!cancelled){setJobPopulate(verified.populate);setStepsGuard('allowed');}return;}
        const {
          authoritativeContextMatchesLaunch,
          decideJobDetailsIsolation,
          stepsRouteAllowed,
        } = await import('../services/sso/jsaJobDetailsIsolation');
        const { loadLaunchContext, loadGovernedTerminalFailure, loadRequestContext } =
          await import('../services/sso/jsaRuntime');
        const { loadUsableGovernedSession } = await import('../services/sso/jsaGovernedAuthLive');
        const { isCurrentShiftVerified } =
          await import('../services/shiftAuthorityStore');
        const { terminalFailureMatches } = await import('../services/sso/jsaGovernedAuth');
        const launch = await loadLaunchContext();
        const usable = await loadUsableGovernedSession();
        const marker = await loadGovernedTerminalFailure();
        const ctx = await loadRequestContext();
        const verified = await isCurrentShiftVerified();
        const match = authoritativeContextMatchesLaunch({
          launchRequestId: launch?.requestId,
          contextRequestId: ctx?.requestId,
        });
        const failed = terminalFailureMatches(marker, launch?.requestId ?? null);
        const isolation = decideJobDetailsIsolation({
          resolved: true,
          authoritySurface: (!verified && !!launch) ? 'unverified_gate' : null,
          explicitGovernedFailure: failed,
          hasGovernedLaunch: !!launch,
          hasUsableGovernedSession: !!usable,
          hasMatchingAuthoritativeContext: match,
          authPending: !!launch && !usable && !failed,
        });
        if (cancelled) return;
        const pop = decideGovernedJobPopulate({
          launchRequestId: launch?.requestId,
          context: ctx,
          explicitFailure: failed,
        });
        setJobPopulate(pop);
        setGuardReason(isolation.reason);
        const dest = decideGovernedJobScreen(pop);
        if (dest === 'fail') {
          setStepsGuard('denied');
          router.replace({ pathname: '/governed-status', params: { mode: 'fail', refusal: 'malformed' } } as any);
          return;
        }
        if (dest === 'completed') {
          setStepsGuard('denied');
          const { resolveCompletedTerminalHref } = await import('../services/sso/jsaGovernedRoute');
          router.replace((await resolveCompletedTerminalHref()) as any);
          return;
        }
        if (dest === 'acknowledge') {
          setStepsGuard('denied');
          router.replace('/acknowledge' as any);
          return;
        }
        if (!stepsRouteAllowed(isolation.blocked)) {
          setStepsGuard('denied');
          router.replace(
            isolation.reason === 'governed_failed'
              ? ({ pathname: '/governed-status', params: { mode: 'fail', refusal: 'unauthenticated' } } as any)
              : ('/(tabs)' as any),
          );
          return;
        }
        setStepsGuard('allowed');
      } catch {
        if (!cancelled) {
          setGuardReason('unresolved');
          setStepsGuard('denied');
          if (preparedRead) { preparedRead.retryEntry(); return; }
          router.replace('/(tabs)' as any);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [router,preparedRead]);

  if (stepsGuard !== 'allowed') {
    return (
      <SafeAreaView edges={["left", "right", "bottom"]} style={styles.safeArea}>
        <GovernedIsolationSurface
          kind={guardReason === 'governed_failed' ? 'governed_failed'
            : guardReason === 'unverified_gate' ? 'unverified_gate'
              : 'connecting'}
          variant="overlay"
        />
      </SafeAreaView>
    );
  }

  return <StepsWorkflow jobPopulate={jobPopulate} />;
}

export function StepsWorkflow({
  jobPopulate = { kind: 'none', reason: 'unset' },
}: {
  jobPopulate?: GovernedJobPopulate;
}) {
  const router = useRouter();
  const preparedRead=usePreparedRead();
  const routeParams = useLocalSearchParams<{
    operator?:string;
  driverName?: string;
  truckNumber?: string;
  location?: string;
  locations?: string;
  wells?: string;
  locationAcks?: string;
  task?: string;
  date?: string;
  jobActivityName?: string;
  pusher?: string;
  wellName?: string;
  otherInfo?: string;
  jsaSessionId?: string;
  jsaNumber?: string;
}>();
  const params = preparedRead?.params || routeParams;

  const jobHandoff = applyGovernedJobHandoff({
    populate: jobPopulate,
    wellsParam: (params.wells as string) || '[]',
    wellNameParam: (params.wellName as string) || '',
    jobActivityParam: (params.jobActivityName as string) || '',
  });

const driverName = (params.driverName as string) || "";
const truckNumber = (params.truckNumber as string) || "";
const location = (params.location as string) || "";
const locations = (params.locations as string) || "[]";
const wells = jobHandoff.wells;
const locationAcks = (params.locationAcks as string) || "";
const task = (params.task as string) || "";
const date = (params.date as string) || "";
const jobActivityName = jobHandoff.jobActivityName;
const pusher = (params.pusher as string) || "";
const wellName = jobHandoff.wellName;
const otherInfo = (params.otherInfo as string) || "";
const jsaSessionId = (params.jsaSessionId as string) || "";
  const [standaloneReference, setStandaloneReference] = useState<{sessionId:string;number:string} | null>(null);
  useEffect(() => {
    let active = true;
    setStandaloneReference(null);
    if (jobHandoff.source === 'nav_params' && !preparedRead) {
      void readStandaloneDraftReference(jsaSessionId).then(draft => {
        if (active) setStandaloneReference(draft);
      }).catch(() => {});
    }
    return () => { active = false; };
  }, [jobHandoff.source, jsaSessionId, preparedRead]);

// Parse wells and locations arrays
const wellsList = useMemo(() => {
  try {
    const parsed = JSON.parse(wells);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // ignore
  }
  return [];
}, [wells]);

const locationsList = useMemo(() => {
  try {
    const parsed = JSON.parse(locations);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // ignore
  }
  return [];
}, [locations]);

  const { t } = useLanguage();
  const { accent, jsaTemplate, setBackgroundPackageId, resolveBackgroundPackageForJob } = useTheme();
  const [taskSelection,setTaskSelection]=useState<ReturnType<typeof assembleTaskAssessments>|null>(null);
  const activeTaskScope=useRef('');
  activeTaskScope.current=jsaSessionId+':'+jobHandoff.source;
  const [taskDraftLoading,setTaskDraftLoading]=useState(true);
  const [taskDraftError,setTaskDraftError]=useState('');
  const [taskCatalogVersion,setTaskCatalogVersion]=useState<number|null>(null);
  const [taskLoadRetry,setTaskLoadRetry]=useState(0);
  useEffect(()=>{
    let live=true;setTaskSelection(null);setTaskDraftLoading(true);setTaskDraftError('');setTaskCatalogVersion(null);
    if(jobHandoff.source!=='nav_params' || !jsaSessionId){setTaskDraftLoading(false);return;}
    loadTaskSelectionDraft(jsaSessionId).then(async selection=>{
      // A frozen draft can resume offline. A new read must verify the catalog;
      // failed branding/template REST requests must not substitute default steps.
      const version=selection?2:(await loadTaskAssessments()).schemaVersion;
      if(live){setTaskSelection(selection);setTaskCatalogVersion(version);}
    })
      .catch(e=>{if(live)setTaskDraftError(e.message);}).finally(()=>{if(live)setTaskDraftLoading(false);});
    return()=>{live=false;};
  },[jsaSessionId,jobHandoff.source,taskLoadRetry]);
  const chooseTasks=async(selection:ReturnType<typeof assembleTaskAssessments>)=>{
    const scope=activeTaskScope.current;
    setTaskDraftLoading(true);setTaskDraftError('');
    try{await freezeTaskSelectionDraft(jsaSessionId,selection);if(scope===activeTaskScope.current)setTaskSelection(selection);}
    catch(e){if(scope===activeTaskScope.current)setTaskDraftError(e instanceof Error?e.message:String(e));}
    finally{if(scope===activeTaskScope.current)setTaskDraftLoading(false);}
  };
  const steps: JSAStep[] = preparedRead?.assessment.steps ?? taskSelection?.steps ?? jsaTemplate?.steps ?? JSA_STEPS;
  useEffect(() => {
    setBackgroundPackageId(taskSelection?.packageId || resolveBackgroundPackageForJob(jobActivityName));
  }, [jobActivityName, taskSelection?.packageId, resolveBackgroundPackageForJob, setBackgroundPackageId]);
  const requiredStepIds = useMemo(() => steps.map((s) => s.id), [steps]);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set());
  const [stepAcks, setStepAcks] = useState<Record<string, boolean>>({});
  const [attestScope, setAttestScope] = useState<{ kind: 'governed' | 'standalone'; scopeId: string } | null>(null);
  const stepsLoadedRef = useRef(false);
  const checkScale = useSharedValue(0);
  const checkOpacity = useSharedValue(0);

  useEffect(() => {
    let cancelled = false;
    stepsLoadedRef.current = false;
    void (async () => {
      const {
        decideAttestationScope,
        readAttestationDraft,
      } = await import('../services/sso/jsaAttestationScope');
      const { buildStepEvidence } = await import('../services/sso/jsaGovernedFormEvidence');
      const dec = decideAttestationScope({
        source: jobHandoff.source,
        governedRequestId: jobHandoff.requestId,
        standaloneSessionId: jsaSessionId,
      });
      if (jobHandoff.source === 'governed_snapshot' && dec.kind !== 'ready') {
        router.replace({ pathname: '/governed-status', params: { mode: 'fail', refusal: 'malformed' } } as any);
        return;
      }
      if (dec.kind === 'ready') {
        const draft = await readAttestationDraft(AsyncStorage, dec.scope);
        if (cancelled) return;
        const evidence = buildStepEvidence(requiredStepIds, draft.stepAcks);
        const acked = new Set<number>();
        steps.forEach((s, i) => {
          if (evidence.stepAcks[s.id] === true) acked.add(i);
        });
        setAttestScope(dec.scope);
        setStepAcks(evidence.stepAcks);
        setCompletedSteps(acked);
        const firstOpen = steps.findIndex((s) => evidence.stepAcks[s.id] !== true);
        setCurrentStepIndex(firstOpen === -1 ? Math.max(0, steps.length - 1) : firstOpen);
      } else {
        setAttestScope(null);
        setStepAcks({});
        setCompletedSteps(new Set());
        setCurrentStepIndex(0);
      }
      stepsLoadedRef.current = true;
    })();
    return () => { cancelled = true; };
  }, [jobHandoff.source, jobHandoff.requestId, jsaSessionId, requiredStepIds, router]);
  const checkStyle = useAnimatedStyle(() => ({
    transform: [{ scale: checkScale.value }],
    opacity: checkOpacity.value,
  }));

  const currentStep = steps[currentStepIndex];
  const totalSteps = steps.length;
  const isFirst = currentStepIndex === 0;
  const isLast = currentStepIndex === totalSteps - 1;

  const persistStepEvidence = useCallback((acks: Record<string, boolean>) => {
    if (!attestScope) return;
    void import('../services/sso/jsaGovernedFormEvidence').then(({ buildStepEvidence }) => {
      const evidence = buildStepEvidence(requiredStepIds, acks);
      void import('../services/sso/jsaAttestationScope').then(({ writeAttestationDraft }) => {
        writeAttestationDraft(AsyncStorage, attestScope, {
          stepAcks: evidence.stepAcks,
          stepsAcknowledged: evidence.stepsAcknowledged,
        }).catch(() => {});
      });
    });
  }, [attestScope, requiredStepIds]);

  const markStep = useCallback((index: number) => {
    const id = steps[index]?.id;
    if (!id) return;
    setCompletedSteps((prev) => new Set(prev).add(index));
    setStepAcks((prev) => {
      const next = { ...prev, [id]: true };
      persistStepEvidence(next);
      return next;
    });
  }, [steps, persistStepEvidence]);

  const triggerCheck = useCallback(() => {
    checkScale.value = 1;
    checkOpacity.value = 0;
    checkOpacity.value = withSequence(
      withTiming(1, { duration: 120 }),
      withDelay(200, withTiming(0, { duration: 150 }))
    );
  }, [checkOpacity, checkScale]);

  const renderStepCard = (step: JSAStep) => {
    return (
      <View key={step.id} style={styles.stepCard}>
        <View style={styles.stepHeader}>
          <Text style={styles.stepBadge}>
            {t("Step")} {currentStepIndex + 1} {t("of")} {totalSteps}
          </Text>
          <Text style={styles.stepTitle}>{t(step.title)}</Text>
        </View>

        <View style={styles.stepBody}>
          {step.items.map((item, index) => (
            <View
              key={`${step.id}-${index}`}
              style={[
                styles.hazardBlock,
                index === step.items.length - 1 && styles.hazardBlockLast
              ]}
            >
              <Text style={styles.hazardRow}>
                <Text style={styles.hazardLabel}>{t("Hazard:")} </Text>
                <Text style={styles.hazardText}>{t(item.hazard)}</Text>
              </Text>
              <Text style={styles.controlsRow}>
                <Text style={styles.controlsLabel}>{t("Controls:")} </Text>
                <Text style={styles.controlsText}>{t(item.controls)}</Text>
              </Text>
            </View>
          ))}
        </View>
      </View>
    );
  };

  if(taskDraftLoading || taskDraftError) return <SafeAreaView edges={["left", "right", "bottom"]} style={styles.safeArea}><Text style={{padding:24}}>{t(taskDraftError || 'Restoring your assessment…')}</Text>{!!taskDraftError&&<TouchableOpacity onPress={()=>setTaskLoadRetry(n=>n+1)} style={{padding:24}}><Text>{t('Retry loading assessment')}</Text></TouchableOpacity>}</SafeAreaView>;
  if(!preparedRead && (taskCatalogVersion===2 || jsaTemplate?.catalogVersion===2) && !taskSelection) return <SafeAreaView edges={["left", "right", "bottom"]} style={styles.safeArea}>{jobHandoff.source==='governed_snapshot' ? <Text>{t('Task-specific required-job assessments are not enabled yet. Return to Suite.')}</Text> : <TaskAssessmentPicker onChoose={selection=>void chooseTasks(selection)}/>}</SafeAreaView>;
  return (
    <SafeAreaView edges={["left", "right", "bottom"]} style={styles.safeArea}>
      <Stack.Screen
        options={{
          title: t("Steps & Hazards"),
          headerBackTitle: t("Job Details"),
          headerRight: () => <MoreMenu />,
        }}
      />
      <View style={styles.flex}>
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.scrollContent}
        >
          {/* Canonical top summary card — shared across Steps, PPE, Review, View.
              Rows are pre-resolved via buildLocationActivityRows so the card
              never has to do fallback lookups. */}
          <JsaSummaryCard
            driverName={driverName}
            trailerNumber={preparedRead?.params.trailerNumber}
            truckNumber={truckNumber}
            rows={buildLocationActivityRows(
              wellsList,
              locationsList,
              jobHandoff.source === 'nav_params'
                ? { jobActivityName, task }
                : { jobActivityName },
            )}
            date={date}
            jsaNumber={standaloneReference?.sessionId === jsaSessionId
              ? standaloneReference.number
              : assignedJsaNumber(params.jsaNumber)}
          />

          {/* Step */}
          <View style={{ marginTop: 16 }}>{renderStepCard(currentStep)}</View>
        </ScrollView>

        {/* Navigation */}
        <View style={footer.bar}>
          <View style={styles.navRow}>
            <View style={styles.progressGroup}>
              <Text style={styles.progressText}>
                {currentStepIndex + 1} / {totalSteps}
              </Text>
              {completedSteps.has(currentStepIndex) ? (
                <View style={[styles.progressCheck, { backgroundColor: accent }]}>
                  <Text style={styles.progressCheckText}>✓</Text>
                </View>
              ) : (
                <Animated.View style={[styles.progressCheck, { backgroundColor: accent }, checkStyle]}>
                  <Text style={styles.progressCheckText}>✓</Text>
                </Animated.View>
              )}
            </View>
            <View style={[footer.row, { alignSelf: 'stretch' }]}>
              <View style={footer.slot}>
              <TouchableOpacity
                style={[
                  footer.button,
                  { borderColor: accent },
                  isFirst && styles.navButtonDisabled,
                ]}
                onPress={() => {
                  markStep(currentStepIndex);
                  const newIndex = Math.max(0, currentStepIndex - 1);
                  setCurrentStepIndex(newIndex);
                }}
                disabled={isFirst}
              >
                <Text
                  style={[
                    footer.text,
                    isFirst && styles.navButtonTextDisabled,
                  ]}
                >
                  {t("Previous")}
                </Text>
              </TouchableOpacity>
              </View>
              <View style={footer.slot}>
              <TouchableOpacity
                style={[footer.button, { borderColor: accent }]}
                onPress={() => {
                  triggerCheck();
                  const proceed = () => {
                    if (isLast) {
                      const id = steps[currentStepIndex]?.id;
                      const nextAcks = id ? { ...stepAcks, [id]: true } : { ...stepAcks };
                      void import('../services/sso/jsaGovernedFormEvidence').then(({ buildStepEvidence, requiredStepEvidencePresent }) => {
                        const evidence = buildStepEvidence(requiredStepIds, nextAcks);
                        if (jobHandoff.source === 'governed_snapshot'
                          && !requiredStepEvidencePresent({
                            requiredStepIds,
                            stepAcks: evidence.stepAcks,
                            stepsAcknowledged: evidence.stepsAcknowledged,
                          })) {
                          Alert.alert(
                            t("Review All Steps"),
                            t("Please review all steps before continuing."),
                            [{ text: t("OK") }],
                          );
                          return;
                        }
                        const allVisited = completedSteps.size >= totalSteps - 1;
                        if (!allVisited) {
                          const missing = [];
                          for (let s = 0; s < totalSteps; s++) {
                            if (s !== currentStepIndex && !completedSteps.has(s)) {
                              missing.push(`Step ${s + 1}`);
                            }
                          }
                          Alert.alert(
                            t("Review All Steps"),
                            t("Please review all steps before continuing.") + (missing.length ? `\n\n${t('Skipped: {steps}', { steps: missing.join(', ') })}` : ''),
                            [{ text: t("OK") }],
                          );
                          return;
                        }
                        markStep(currentStepIndex);
                        persistStepEvidence(nextAcks);
                        (preparedRead?.navigate || router.push)({
                          pathname: "/ppe",
                          params: {
                            driverName,
                            truckNumber,
                            jobActivityName,
                            pusher,
                            wellName,
                            wells,
                            otherInfo,
                            location,
                            locations,
                            locationAcks,
                            task,
                            date,
                            jsaSessionId,
                            stepAcks: JSON.stringify(evidence.stepAcks),
                            stepsAcknowledged: evidence.stepsAcknowledged ? '1' : '0',
                            assessmentSteps: JSON.stringify(steps),
                            assessmentBundle: taskSelection ? JSON.stringify(taskSelection) : undefined,
                            operator: params.operator,
                          },
                        });
                      });
                    } else {
                      markStep(currentStepIndex);
                      const newIndex = Math.min(totalSteps - 1, currentStepIndex + 1);
                      setCurrentStepIndex(newIndex);
                    }
                  };
                  setTimeout(proceed, 350);
                }}
              >
                <Text
                  style={footer.text}
                >
                  {isLast ? t("PPE Checklist") : t("Next")}
                </Text>
              </TouchableOpacity>
              </View>
              <View style={footer.slot}>
              <MoreMenu placement="bottom" compact />
              </View>
            </View>
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "transparent",
  },
  flex: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  summaryCard: {
    backgroundColor: colors.glassSurface,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  summaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 4,
  },
  summaryLabel: {
    fontSize: 14,
    color: colors.textMuted,
  },
  summaryValue: {
    fontSize: 14,
    fontWeight: "500",
    color: colors.textDark,
  },
  separator: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 4,
  },
  stepCard: {
    backgroundColor: stepColors.primarySoft,
    borderRadius: 12,
    marginBottom: 10,
    overflow: "hidden",
    position: "relative",
  },
  stepHeader: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  stepBadge: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.textMuted,
    marginBottom: 4,
  },
  stepTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.textDark,
  },
  stepBody: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: "#FFF2C2",
    gap: 16,
  },
  hazardBlock: {
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(0,0,0,0.08)",
  },
  hazardRow: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.textDark,
    marginBottom: 6,
    lineHeight: 20,
  },
  hazardLabel: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.textDark,
  },
  hazardText: {
    fontSize: 14,
    fontWeight: "600",
  },
  controlsRow: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.textDark,
    marginTop: 8,
    lineHeight: 20,
  },
  controlsLabel: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.textDark,
  },
  controlsText: {
    fontSize: 14,
    color: colors.textDark,
    fontWeight: "600",
  },
  hazardBlockLast: {
    borderBottomWidth: 0,
    paddingBottom: 0,
  },
  progressGroup: {
    position: 'relative',
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  progressCheck: {
    position: 'absolute',
    left: '100%',
    marginLeft: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  progressCheckText: {
    color: colors.textDark,
    fontWeight: "800",
    fontSize: 14,
  },
  navBar: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.card,
  },
  navRow: {
    flexDirection: "column",
    justifyContent: "space-between",
    alignItems: "center",
  },
  progressText: {
    color: colors.textMuted,
    fontSize: 13,
  },
  navButtons: {
    flexDirection: "row",
    alignItems: 'center',
    justifyContent: 'space-between',
    alignSelf: 'stretch',
    gap: 8,
  },
  navButton: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.card,
  },
  navSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navButtonDisabled: {
    borderColor: stepColors.borderStrong,
    backgroundColor: "#F1F1F1",
  },
  navButtonText: {
    color: colors.textDark,
    fontWeight: "700",
  },
  navButtonTextDisabled: {
    color: colors.textMuted,
  },
});
