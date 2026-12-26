import { useCallback, useEffect, useRef, useState } from 'react';
import { canPlan, fitsControl, savedPlan, type PlannerInput, type PlannerResult } from './planner';
import type { DetectedField } from './fields';
import { extractApplication, needsExtraction } from './applicationExtraction';
import type { User } from './auth';
import { listApplications, loadPreferences, loadProfile, saveApplication, updateApplication, type ApplicationAnswer, type ApplicationRecord } from './data';
import { emptyProfile, type ResumeProfile } from './profile';
import { emptyPreferences, type Preferences } from './preferences';
import { apiOrigin } from './api';
import { completeJobContext, hostPermissionPattern, readApplicationJob, scanActivePage, scanFrame, type ApplicationScan } from './applicationPage';
import { applicationFingerprint, clearWorkspace, loadWorkspace, prepareFill, saveWorkspace } from './applicationWorkspace';
import { applicationDocument, applicationDocumentField, createResumeContext, documentVersionForApplication, recordApplicationDocument, type ApplicationDocumentKind } from './resumeWorkspace';
import { applicationAnchor, applicationsAnchor, captureSubmittedAnswers, submittedAnswers, trackApplication, trackedApplicationFor, type TrackedApplication } from './applicationHistory';
import { matchQuestion } from './questions';
import { beginDiagnosticRun, diagnostic, readDiagnosticLog } from './diagnostics';
import { JobChat, type JobChatContext } from './JobChat';
import { ProfileLinkShortcuts } from './ProfileLinkShortcuts';
import { APPLY_WATCH_TTL_MS, captureJobrightDestination, isJobrightJobUrl, JOBRIGHT_CAPTURE_SOURCE, SAVED_JOB_DESCRIPTION_LIMIT } from './jobright';
import { isSavedJobAuthoritative, listSavedJobs, readApplicationJobChoice, removeSavedJob, resolveSavedJob, saveApplicationJobChoice, saveApplicationJobTarget, saveSavedJob, type JobChoice, type ResolvedSavedJob, type SavedJob } from './savedJobs';
import { JobRightCard, type JobRightCardStatus } from './JobRightCard';
import { ModelPicker, useAiModel } from './ModelPicker';

type UnansweredQuestion = { id: string; label: string; reason: string; frameId?: number };
type SingleFillResponse = {
  filled: number;
  failed?: string[];
  stopped?: boolean;
  skipped?: boolean;
  reason?: string;
  outcomes?: Record<string, 'verified' | 'failed' | 'skipped'>;
};

async function dispatchSingleFill(
  tabId: number,
  field: DetectedField,
  value: string,
  showSteps: boolean,
  resume?: { fieldId: string; data: string; name: string },
): Promise<{ response: SingleFillResponse; transportError: string }> {
  const frameId = field.frameId ?? 0;
  const localId = field.frameFieldId ?? field.id;
  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'APPLYAI_FILL_FIELD',
      fieldId: localId,
      value,
      expectedCurrentValue: field.currentValue ?? '',
      showSteps,
      resume,
    }, { frameId }) as SingleFillResponse | undefined;
    if (!response || typeof response.filled !== 'number') throw new Error('The application script returned no fill result.');
    return { response, transportError: '' };
  } catch (reason) {
    return {
      response: { filled: 0, failed: [localId], outcomes: { [localId]: 'failed' } },
      transportError: reason instanceof Error ? reason.message : 'Could not send answers to an application frame.',
    };
  }
}

async function getActiveApplicationTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tabId = tab?.id;
  if (typeof tabId !== 'number') throw new Error('Could not find the active Chrome tab. Keep the job application open and try again.');
  const { applyAiActiveTab } = await chrome.storage.session.get('applyAiActiveTab');
  const actionContext = applyAiActiveTab as { tabId?: number; origin?: string } | undefined;
  const url = tab.url || (actionContext?.tabId === tabId ? actionContext.origin : undefined);
  if (!url) throw new Error('ApplyAI could not read this page address. Click the ApplyAI toolbar icon while this job page is active, then scan again.');
  if (!/^https?:/.test(url)) throw new Error('Open a job application in a regular HTTP or HTTPS tab before scanning.');
  const pattern = hostPermissionPattern(url);
  return { ...tab, id: tabId, url, pattern, hasSiteAccess: await chrome.permissions.contains({ origins: [pattern] }) };
}

type ApplyWatchResult = { watchId: string; kind: 'newTab' | 'sameTab'; tabId: number; url: string; at: number };

function randomId() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `apply-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function sendToJobrightTab<T>(tabId: number, message: object): Promise<T | undefined> {
  try {
    return await chrome.tabs.sendMessage(tabId, message, { frameId: 0 }) as T;
  } catch {
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['content.js'] });
    return await chrome.tabs.sendMessage(tabId, message, { frameId: 0 }) as T;
  }
}

function cancelApplyWatch(watchId: string) {
  if (!watchId) return;
  try {
    void Promise.resolve(chrome.runtime?.sendMessage?.({ type: 'APPLYAI_CANCEL_APPLY_WATCH', watchId })).catch(() => undefined);
  } catch { /* The watcher may already be gone. */ }
}

function waitForApplyResult(uid: string, watchId: string, timeoutMs: number, register: (cancel: () => void) => void): Promise<ApplyWatchResult | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: ApplyWatchResult | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.runtime?.onMessage?.removeListener?.(onMessage);
      chrome.storage?.onChanged?.removeListener?.(onChanged);
      resolve(result);
    };
    const accept = (value: unknown) => {
      const result = value as Partial<ApplyWatchResult> | undefined;
      if (!result || typeof result !== 'object' || result.watchId !== watchId) return;
      if (typeof result.tabId !== 'number' || typeof result.url !== 'string' || (result.kind !== 'newTab' && result.kind !== 'sameTab')) return;
      finish(result as ApplyWatchResult);
    };
    const onMessage = (message: { type?: string; result?: unknown }) => {
      if (message?.type === 'APPLYAI_APPLY_WATCH_RESULT') accept(message.result);
    };
    const key = `applyAiApplyResult:${uid}`;
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session') accept(changes[key]?.newValue);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    register(() => finish(null));
    if (settled) return;
    chrome.runtime?.onMessage?.addListener?.(onMessage);
    chrome.storage?.onChanged?.addListener?.(onChanged);
    if (watchId) {
      void chrome.storage?.session?.get?.(key).then((stored) => accept(stored?.[key])).catch(() => undefined);
    }
  });
}

async function loadChatJob(previous: JobChatContext | null, uid: string): Promise<JobChatContext> {
  const tab = await getActiveApplicationTab();
  if (!tab.hasSiteAccess && !await chrome.permissions.request({ origins: [tab.pattern] })) {
    throw new Error('Allow ApplyAI access to this job page to use job chat.');
  }
  const { url } = await chrome.tabs.get(tab.id);
  if (!url || hostPermissionPattern(url) !== tab.pattern) throw new Error('The job page changed. Send your question again on the intended page.');
  if (previous?.tabId === tab.id && previous.url === url && previous.job.description.trim()) return previous;
  return { tabId: tab.id, url, job: await readApplicationJob(tab.id, url, uid) };
}

async function rescanApplicationFrames(tabId: number, previous: ApplicationScan, scout: boolean | 'missing' = false): Promise<ApplicationScan> {
  const frameIds = [...new Set(previous.fields.map((field) => field.frameId ?? 0))];
  const results = await Promise.allSettled(frameIds.map(async (frameId) => ({ frameId, scan: await scanFrame(tabId, frameId, false, scout) })));
  const frames = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  if (!frames.length) throw new Error('Could not reach the scanned application frames. Refresh the application page and scan again.');
  return { ...previous, fields: frames.flatMap(({ frameId, scan }) => scan.fields.map((field) => ({ ...field, id: `frame-${frameId}-${field.id}`, frameId, frameFieldId: field.id }))) };
}

async function understandApplication(tabId: number, application: ApplicationScan, allowCloud: boolean, progress: (text: string) => void, previousWarning = '') {
  const browserScan = { ...application, captures: undefined };
  if (previousWarning) return { application: browserScan, warning: previousWarning };
  diagnostic('application_capture_ready', { fieldCount: application.fields.length, frames: application.captures?.map((capture) => ({ frameId: capture.frameId, fields: capture.fields.length, textLength: capture.text.length })) });
  let extracted: ApplicationScan;
  try {
    extracted = await extractApplication(application, allowCloud, progress);
  } catch (reason) {
    diagnostic('application_extraction_fallback', { errorType: reason instanceof Error ? reason.name : 'UnknownError', cloudConfigured: Boolean(apiOrigin) });
    const warning = !apiOrigin
      ? 'AI is not connected in this extension build. Autofill used saved answers for fields it could identify.'
      : 'AI could not refine the form scan. Autofill will use the fields detected by the browser.';
    return { application: browserScan, warning };
  }
  diagnostic('application_extracted', { fields: extracted.fields.map((field) => ({ fieldId: field.id, sourceIds: field.sourceIds, label: field.label, type: field.type, required: field.required, optionCount: field.options.length })), hasJobDescription: Boolean(extracted.description?.trim()) });
  for (const frameId of new Set(extracted.fields.map((field) => field.frameId ?? 0))) {
    const expected = extracted.fields.filter((field) => (field.frameId ?? 0) === frameId);
    const response = await chrome.tabs.sendMessage(tabId, { type: 'APPLYAI_APPLY_EXTRACTION', fields: expected.map((field) => ({ ...field, id: field.frameFieldId ?? field.id })) }, { frameId }) as { fields?: ApplicationScan['fields'] };
    if (!response?.fields || expected.some((field) => !response.fields!.some((actual) => actual.id === (field.frameFieldId ?? field.id)))) throw new Error('The application changed during extraction. Retry Autofill.');
  }
  return { application: await rescanApplicationFrames(tabId, extracted, false), warning: '' };
}

async function markUnansweredOnPage(tabId: number, fields: ApplicationScan['fields'], unanswered: (ApplicationScan['fields'][number] & { reason: string })[]) {
  const frames = new Set([...fields, ...unanswered].map((field) => field.frameId ?? 0));
  if (!frames.size) frames.add(0);
  const unresolvedByFrame = new Map<number, UnansweredQuestion[]>();
  for (const field of unanswered) {
    const frameId = field.frameId ?? 0;
    unresolvedByFrame.set(frameId, [...(unresolvedByFrame.get(frameId) ?? []), { id: field.frameFieldId ?? field.id, label: field.label, reason: field.reason }]);
  }
  const results = await Promise.all([...frames].map(async (frameId) => {
    try {
      const response = await chrome.tabs.sendMessage(tabId, { type: 'APPLYAI_MARK_UNANSWERED', fields: unresolvedByFrame.get(frameId) ?? [] }, { frameId }) as { marked?: boolean; fields?: UnansweredQuestion[] };
      return { marked: response?.marked === true, fields: (response?.fields ?? unresolvedByFrame.get(frameId) ?? []).map((field) => ({ ...field, frameId })) };
    } catch { return { marked: false, fields: (unresolvedByFrame.get(frameId) ?? []).map((field) => ({ ...field, frameId })) }; }
  }));
  return { marked: results.every((result) => result.marked), fields: results.flatMap((result) => result.fields) };
}

export function SidePanel({ user, onLogout }: { user: User; onLogout: () => Promise<void> }) {
  const [profile, setProfile] = useState<ResumeProfile>(emptyProfile());
  const [preferences, setPreferences] = useState<Preferences>(emptyPreferences());
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [scan, setScan] = useState<ApplicationScan | null>(null);
  const [tracking, setTracking] = useState<TrackedApplication | undefined>();
  const [values, setValues] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showSteps, setShowSteps] = useState(false);
  const [paused, setPaused] = useState(false);
  const [unanswered, setUnanswered] = useState<UnansweredQuestion[]>([]);
  const [optionalUnanswered, setOptionalUnanswered] = useState<UnansweredQuestion[]>([]);
  const [filled, setFilled] = useState(false);
  const [submissionRequested, setSubmissionRequested] = useState(false);
  const [plan, setPlan] = useState<PlannerResult | null>(null);
  const [manualDone, setManualDone] = useState<Record<string, boolean>>({});
  const [outcomes, setOutcomes] = useState<Record<string, 'verified' | 'failed' | 'skipped'>>({});
  const [restored, setRestored] = useState(false);
  const [stale, setStale] = useState(false);
  const [diagnosticStatus, setDiagnosticStatus] = useState('');
  const [diagnosticFallback, setDiagnosticFallback] = useState('');
  const editedFields = useRef(new Set<string>());
  const operation = useRef(0);
  const owner = useRef(user.uid);
  owner.current = user.uid;
  const [activeTab, setActiveTab] = useState<{ id: number; url: string; windowId?: number } | null>(null);
  const [savedJobs, setSavedJobs] = useState<SavedJob[]>([]);
  const [jobrightJob, setJobrightJob] = useState<SavedJob | null>(null);
  const [jobrightStatus, setJobrightStatus] = useState<JobRightCardStatus>('idle');
  const [jobrightNonce, setJobrightNonce] = useState(0);
  const [savedJobHint, setSavedJobHint] = useState<ResolvedSavedJob | undefined>();
  const [jobChoice, setJobChoice] = useState<JobChoice | undefined>();
  const [choiceVersion, setChoiceVersion] = useState(0);
  const activeTabIdRef = useRef<number | null>(null);
  const jobrightRead = useRef(0);
  const applyCleanup = useRef<(() => void) | null>(null);
  const jobrightMode = Boolean(activeTab && isJobrightJobUrl(activeTab.url));
  const aiModel = useAiModel();

  const runAutofillPass = async (
    tabId: number,
    rawScan: ApplicationScan,
    currentProfile: ResumeProfile,
    currentPreferences: Preferences,
    token: number,
    uid: string,
    pass: number,
    shared: {
      outcomeMap: Record<string, 'verified' | 'failed' | 'skipped'>;
      skippedReasons: Map<string, string>;
      filledValues: Record<string, string>;
      dispatchedIds: Set<string>;
      transportErrors: string[];
      attemptedDocuments: Set<string>;
      documentErrors: string[];
    },
    previousExtractionWarning = '',
  ): Promise<void> => {
    const sameApplication = scan?.url === rawScan.url && scan?.tabId === rawScan.tabId;
    if (pass === 0 && !sameApplication) { editedFields.current.clear(); setSubmissionRequested(false); }
    const unchangedContext = pass === 0 && sameApplication && scan && scan.description === rawScan.description
      && JSON.stringify(profile) === JSON.stringify(currentProfile)
      && JSON.stringify(preferences) === JSON.stringify(currentPreferences);
    const rememberedAnswers = unchangedContext ? Object.fromEntries(prepareFill(scan, rawScan, plan, values, {}).targets.map(({ field, value }) => [field.id, value])) : {};
    const fixedAnswers = Object.fromEntries([...editedFields.current].map((id) => [id, values[id] ?? '']));

    let stopped = false;
    const pendingFills: Promise<void>[] = [];
    const queueFieldFill = (field: DetectedField, value: string, resume?: { fieldId: string; data: string; name: string }) => {
      if (!resume && shared.dispatchedIds.has(field.id)) return Promise.resolve();
      shared.dispatchedIds.add(field.id);
      const task = dispatchSingleFill(tabId, field, value, showSteps, resume).then(({ response, transportError }) => {
        if (token !== operation.current || owner.current !== uid) return;
        if (transportError) shared.transportErrors.push(transportError);
        if (response.stopped) stopped = true;
        const localId = field.frameFieldId ?? field.id;
        const status = response.outcomes?.[localId] ?? (response.skipped ? 'skipped' : response.failed?.includes(localId) ? 'failed' : 'verified');
        shared.outcomeMap[field.id] = status;
        if (response.skipped && response.reason) shared.skippedReasons.set(field.id, response.reason);
        if (status === 'verified') {
          shared.filledValues[field.id] = value || resume?.name || '';
          setFilled(true);
          if (value) setValues((current) => ({ ...current, [field.id]: value }));
        }
        setOutcomes({ ...shared.outcomeMap });
      });
      pendingFills.push(task);
      return task;
    };

    const rawFields = rawScan.fields;
    const rawSaved = rawFields.length
      ? savedPlan({
          fields: rawFields,
          profile: currentProfile,
          preferences: currentPreferences,
          job: { company: rawScan.company, role: rawScan.role, description: rawScan.description },
          fixedAnswers,
          previousAnswers: { ...rememberedAnswers, ...shared.filledValues },
          allowCloud: Boolean(apiOrigin),
        }, true)
      : [];
    const instantTargets = rawSaved.flatMap((entry) => {
      const field = rawFields.find((item) => item.id === entry.fieldId);
      if (!field || !entry.value || editedFields.current.has(field.id) || shared.dispatchedIds.has(field.id) || needsExtraction(field, rawFields)) return [];
      if (field.currentValue && field.currentValue === entry.value) return [];
      return [{ field, value: entry.value }];
    });
    const instantKnown = Object.fromEntries(instantTargets.map(({ field, value }) => [field.id, value]));
    const attachDocumentForField = async (kind: ApplicationDocumentKind, field: DetectedField) => {
      if (field.currentValue || shared.attemptedDocuments.has(field.id)) return;
      shared.attemptedDocuments.add(field.id);
      try {
        const target = { uid, tabId, url: rawScan.url };
        const choice = await applicationDocument(target, kind, currentProfile.resumePath);
        if (!choice || token !== operation.current || owner.current !== uid) return;
        await queueFieldFill(field, '', { fieldId: field.frameFieldId ?? field.id, ...choice.attachment });
        if (choice.version && shared.outcomeMap[field.id] === 'verified') await recordApplicationDocument(target, kind, choice.version);
      } catch (reason) {
        shared.documentErrors.push(reason instanceof Error ? reason.message : 'Could not download an application document.');
      }
    };
    const queueDocuments = (fields: DetectedField[], cleanOnly: boolean) => (['resume', 'cover_letter'] as const).flatMap((kind) => {
      const field = applicationDocumentField(fields, kind);
      return field && (!cleanOnly || !needsExtraction(field, fields)) ? [attachDocumentForField(kind, field)] : [];
    });

    const instantWork = Promise.all([
      ...instantTargets.map(({ field, value }) => queueFieldFill(field, value)),
      ...queueDocuments(rawFields, true),
    ]);
    const contextWork = (async () => {
      const enriched = await completeJobContext(rawScan, uid, tabId);
      return understandApplication(tabId, enriched, Boolean(apiOrigin), setNotice, previousExtractionWarning);
    })();

    const extracted = await contextWork;
    let application = extracted.application;
    if (token !== operation.current || owner.current !== uid) return;
    if (sameApplication && !application.description?.trim() && scan?.description?.trim()) {
      application = { ...application, description: scan.description, contextWarning: undefined };
    }

    setScan(application); setPlan(null); if (pass === 0) setManualDone({});
    const nextCompany = application.company || (application.platform === 'greenhouse' ? '' : new URL(application.url).hostname.replace(/^www\./, '').split('.')[0] ?? '');
    const nextRole = application.role || application.title;
    setCompany(nextCompany); setRole(nextRole);
    const initialValues = Object.fromEntries(application.fields.map((field) => [field.id, editedFields.current.has(field.id) ? values[field.id] ?? '' : shared.filledValues[field.id] || field.currentValue || '']));
    setValues(initialValues);
    await saveWorkspace({ version: 2, uid, tabId, scan: application, plan: null, values: initialValues, confirmed: {}, manualDone: {}, edited: [...editedFields.current], company: nextCompany, role: nextRole, outcomes: { ...shared.outcomeMap }, submissionRequested: sameApplication && submissionRequested, updatedAt: Date.now() }).catch(() => setError('Could not save the temporary workspace. Keep the panel open.'));
    if (token !== operation.current || owner.current !== uid) return;

    if (!application.fields.length) {
      await instantWork;
      await markUnansweredOnPage(tabId, application.fields, []);
      setNotice('No application fields were found on this page. Open the application form and press Autofill again.');
      return;
    }

    const documentWork = queueDocuments(application.fields, false);

    const targetTab = await chrome.tabs.get(tabId);
    if (targetTab.url !== application.url) throw new Error('The application page changed while answers were being prepared. Press Autofill again on the job application.');

    const plannerInput: PlannerInput = {
      fields: application.fields,
      profile: currentProfile,
      preferences: currentPreferences,
      job: { company: application.company, role: application.role, description: application.description, url: application.url },
      fixedAnswers,
      previousAnswers: { ...rememberedAnswers, ...instantKnown, ...shared.filledValues },
      allowCloud: Boolean(apiOrigin),
    };

    const { planApplication } = await import('./plannerModel');
    if (token !== operation.current || owner.current !== uid) return;
    const applicationPlan = await planApplication(plannerInput, (message) => {
      if (token === operation.current && owner.current === uid) setNotice(message);
    });
    if (extracted.warning) applicationPlan.warnings.unshift(extracted.warning);
    if (token !== operation.current || owner.current !== uid) return;
    diagnostic('writing_context', { hasJobDescription: Boolean(application.description?.trim()), profileWritingAllowed: true });
    setPlan(applicationPlan);
    if (application.tabId !== undefined) {
      const { seedQuestionChat } = await import('./questionChat');
      await seedQuestionChat(uid, application.tabId, application.url, applicationPlan.session).catch(() => setError('Question chat could not save its context. Autofill can continue; retry Autofill to enable chat.'));
    }
    setValues((current) => ({ ...current, ...Object.fromEntries(applicationPlan.entries.filter((entry) => !editedFields.current.has(entry.fieldId)).map((entry) => [entry.fieldId, entry.value])) }));
    setConfirmed({});

    for (const entry of applicationPlan.entries) {
      if (!entry.value || editedFields.current.has(entry.fieldId) || shared.dispatchedIds.has(entry.fieldId)) continue;
      const field = application.fields.find((item) => item.id === entry.fieldId);
      if (field && canPlan(field) && fitsControl(field, entry.value)) void queueFieldFill(field, entry.value);
    }

    await Promise.all([instantWork, ...documentWork, ...pendingFills]);
    if (token !== operation.current || owner.current !== uid) return;

    const after = await rescanApplicationFrames(tabId, application, false);
    setScan(after);
    const filledCount = Object.values(shared.outcomeMap).filter((status) => status === 'verified').length;
    const failedIds = Object.entries(shared.outcomeMap).filter(([, status]) => status === 'failed').map(([fieldId]) => fieldId);
    diagnostic('fill_results', { pass: pass + 1, filled: filledCount, failed: failedIds.map((fieldId) => ({ fieldId })), transportFailures: shared.transportErrors.length });

    const revealed = after.fields.some((field) => !application.fields.some((original) => original.id === field.id));
    if (revealed && pass < 2 && !stopped && token === operation.current && owner.current === uid) {
      setNotice('New questions appeared. Preparing their answers…');
      const nextAttempt = await scanActivePage(tabId, true, 'missing');
      if ('scan' in nextAttempt) {
        return runAutofillPass(
          tabId,
          { ...nextAttempt.scan, tabId, description: nextAttempt.scan.description || application.description },
          currentProfile,
          currentPreferences,
          token,
          uid,
          pass + 1,
          shared,
          extracted.warning,
        );
      }
    }

    await Promise.all([...new Set(after.fields.map((field) => field.frameId ?? 0))].map((frameId) => chrome.tabs.sendMessage(tabId, { type: 'APPLYAI_ENABLE_BOTS', fields: after.fields.filter((field) => (field.frameId ?? 0) === frameId).map((field) => ({ ...field, id: field.frameFieldId ?? field.id })) }, { frameId }).catch(() => undefined)));

    const unresolved = after.fields.filter((field) => {
      if (shared.outcomeMap[field.id] === 'failed') return true;
      if (shared.outcomeMap[field.id] === 'skipped' && shared.skippedReasons.get(field.id) !== 'user_edited') return true;
      if (field.currentValue?.trim()) return false;
      return !(field.type === 'checkbox' && shared.outcomeMap[field.id] === 'verified');
    }).map((field) => {
      const entry = applicationPlan.entries.find((item) => item.fieldId === field.id);
      const reason = (shared.outcomeMap[field.id] === 'failed'
          ? 'An answer was prepared, but the page did not accept or confirm it. Please complete this control on the page.'
          : shared.outcomeMap[field.id] === 'skipped' && shared.skippedReasons.get(field.id) === 'user_edited'
            ? 'Skipped because you edited this field on the page.'
            : (matchQuestion(field.label)?.sensitivity === 'eeo' && !currentPreferences.eeoOptIn ? 'Voluntary-answer sharing is off. Enable it in your profile to use saved pronouns or demographic answers, or answer directly on the page.' : entry?.reason))
        || 'No answer was prepared for this question. Complete it on the page or add the missing fact to your profile.';
      return { ...field, reason };
    });

    const needsAttention = unresolved.filter((field) => field.required || shared.outcomeMap[field.id] === 'failed' || (shared.outcomeMap[field.id] === 'skipped' && shared.skippedReasons.get(field.id) !== 'user_edited'));
    const optionalBlank = unresolved.filter((field) => !needsAttention.includes(field));
    setOptionalUnanswered(optionalBlank);
    const markings = await markUnansweredOnPage(tabId, after.fields, needsAttention);
    diagnostic('autofill_complete', { pass: pass + 1, filled: filledCount, optionalBlank: optionalBlank.length, unresolved: needsAttention.map((field) => ({ fieldId: field.id, label: field.label, required: field.required, stage: shared.outcomeMap[field.id] === 'failed' ? 'browser_verification' : shared.outcomeMap[field.id] === 'skipped' ? 'control_matching' : 'planning_or_manual' })) });
    setUnanswered(markings.fields);
    const changed = applicationFingerprint(after) !== applicationFingerprint(application);
    setStale(changed);
    const details = [...shared.documentErrors, ...shared.transportErrors, ...applicationPlan.warnings];
    if (failedIds.length) details.push(`${failedIds.length} control(s) rejected an answer or could not be verified.`);
    if (!markings.marked) details.push('Answers were filled, but page highlighting was unavailable. Refresh the application page after reloading the extension.');
    if (details.length) setError([...new Set(details)].join(' '));
    const resultText = filledCount ? `Autofilled ${filledCount} field${filledCount === 1 ? '' : 's'}.` : 'No fields could be filled automatically.';
    const unresolvedText = markings.fields.length ? ` ${markings.fields.length} question${markings.fields.length === 1 ? ' needs' : 's need'} attention${markings.marked ? ' (outlined on the page)' : ''}.` : ' No required questions or attempted fills need attention.';
    const changedText = changed ? ' New questions appeared; press Autofill again to scan them.' : '';
    setNotice(`${resultText}${unresolvedText}${changedText}`);
  };

  const refreshProfile = useCallback(async () => {
    setLoading(true);
    try {
      // Standing answers are an enhancement: a missing rules deploy or a brand-new account
      // must not block the profile load, which scanning depends on.
      const [savedProfile, records, savedPreferences] = await Promise.allSettled([loadProfile(user.uid), listApplications(user.uid), loadPreferences(user.uid)]);
      if (savedProfile.status === 'rejected') throw savedProfile.reason;
      setProfile(savedProfile.value ?? emptyProfile());
      setApplications(records.status === 'fulfilled' ? records.value : []);
      setPreferences(savedPreferences.status === 'fulfilled' ? savedPreferences.value ?? emptyPreferences() : emptyPreferences());
      if (savedPreferences.status === 'rejected') setError('Saved standing answers could not be loaded. Your name and contact details are available; reload standing answers or enter those answers manually.');
      else if (records.status === 'rejected') setError('Application history could not be loaded. Profile filling is still available.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load your profile.'); }
    finally { setLoading(false); }
  }, [user.uid]);

  useEffect(() => {
    void refreshProfile();
  }, [refreshProfile]);

  useEffect(() => {
    let cancelled = false;
    operation.current += 1;
    setRestored(false); setScan(null); setPlan(null); setValues({}); setConfirmed({}); setManualDone({}); setOutcomes({}); setBusy(false); setStale(false); setSubmissionRequested(false); setFilled(false); editedFields.current.clear();
    setUnanswered([]); setOptionalUnanswered([]);
    void loadWorkspace(user.uid).then((workspace) => {
      if (cancelled || !workspace) return;
      setScan(workspace.scan); setPlan(workspace.plan); setValues(workspace.values); setConfirmed(workspace.confirmed); setManualDone(workspace.manualDone); setOutcomes(workspace.outcomes); setCompany(workspace.company); setRole(workspace.role);
      setSubmissionRequested(Boolean(workspace.submissionRequested));
      editedFields.current = new Set(workspace.edited);
      setNotice('Application restored. Click Autofill to continue.');
    }).catch(() => { if (!cancelled) setError('Could not restore the temporary workspace. You can scan the application again.'); }).finally(() => { if (!cancelled) setRestored(true); });
    return () => { cancelled = true; operation.current += 1; };
  }, [user.uid]);

  useEffect(() => {
    if (!restored || !scan || scan.tabId === undefined || busy) return;
    let cancelled = false;
    void saveWorkspace({ version: 2, uid: user.uid, tabId: scan.tabId, scan, plan, values, confirmed, manualDone, edited: [...editedFields.current], company, role, outcomes, submissionRequested, updatedAt: Date.now() }).catch(() => { if (!cancelled) setError('The workspace could not be saved for this session. Keep this panel open to retain your answers.'); });
    return () => { cancelled = true; };
  }, [restored, scan, plan, values, confirmed, manualDone, company, role, outcomes, submissionRequested, busy, user.uid]);

  const discard = async () => {
    operation.current += 1;
    setScan(null); setPlan(null); setValues({}); setConfirmed({}); setManualDone({}); setOutcomes({}); setStale(false); editedFields.current.clear();
    setSubmissionRequested(false); setFilled(false);
    setUnanswered([]); setOptionalUnanswered([]);
    await clearWorkspace(user.uid);
    setNotice('Temporary application discarded.');
  };

  const autofill = async () => {
    beginDiagnosticRun();
    setDiagnosticStatus(''); setDiagnosticFallback('');
    const uid = user.uid;
    const token = ++operation.current;
    setBusy(true); setError(''); setNotice(''); setFilled(false); setPaused(false);
    setConfirmed({}); setOutcomes({}); setStale(false); setUnanswered([]); setOptionalUnanswered([]);
    try {
      const tab = await getActiveApplicationTab();
      if (!tab.hasSiteAccess) {
        const granted = await chrome.permissions.request({ origins: [tab.pattern] });
        if (!granted) throw new Error(`Allow ApplyAI access to ${new URL(tab.url).hostname} in Chrome to autofill this page.`);
      }
      const [firstAttempt, latestProfile, latestPreferences] = await Promise.all([
        scanActivePage(tab.id, true, true),
        loadProfile(uid).catch(() => { setError('Saved profile details could not be loaded. You can still autofill using the profile facts already loaded.'); return null; }),
        loadPreferences(uid).catch(() => { setError('Saved standing answers could not be loaded. Available profile facts can still be used.'); return null; }),
      ]);
      let attempt = firstAttempt;
      for (let request = 0; 'permissionOrigin' in attempt && request < 5; request += 1) {
        const origin = attempt.permissionOrigin;
        const pattern = hostPermissionPattern(origin);
        const granted = await chrome.permissions.contains({ origins: [pattern] }) || await chrome.permissions.request({ origins: [pattern] });
        if (!granted) throw new Error(`Allow ApplyAI access to ${new URL(origin).hostname} in Chrome to autofill this embedded form.`);
        attempt = await scanActivePage(tab.id, true, true);
      }
      if ('permissionOrigin' in attempt) throw new Error('The application needs access to another page frame. Allow the Chrome permission request and press Autofill again.');
      const currentProfile = latestProfile ?? profile;
      const currentPreferences = latestPreferences ?? preferences;
      diagnostic('saved_context_loaded', { profileLoaded: Boolean(latestProfile), preferencesLoaded: Boolean(latestPreferences), populatedProfileKeys: Object.entries(currentProfile).filter(([, value]) => (typeof value === 'string' && value.trim()) || (Array.isArray(value) && value.length)).map(([key]) => key), populatedPreferenceKeys: Object.entries(currentPreferences).filter(([, value]) => typeof value === 'string' && value.trim()).map(([key]) => key), hasResume: Boolean(currentProfile.resumePath), eeoSharingEnabled: currentPreferences.eeoOptIn });
      setProfile(currentProfile); setPreferences(currentPreferences);
      await trackApplication({ uid, tabId: tab.id, url: attempt.scan.url, company: attempt.scan.company, role: attempt.scan.role || attempt.scan.title }, attempt.scan.fields);
      await runAutofillPass(tab.id, attempt.scan, currentProfile, currentPreferences, token, uid, 0, {
        outcomeMap: {},
        skippedReasons: new Map(),
        filledValues: {},
        dispatchedIds: new Set(),
        transportErrors: [],
        attemptedDocuments: new Set(),
        documentErrors: [],
      });
    } catch (reason) { diagnostic('autofill_aborted', { errorType: reason instanceof Error ? reason.name : 'UnknownError', stage: 'scan_plan_or_fill' }); setError(reason instanceof Error ? reason.message : 'Could not autofill this page. Try again.'); }
    finally { setBusy(false); }
  };
  const submitPage = async () => {
    if (!scan || busy || submissionRequested || applications.some((application) => application.url === scan.url && application.status === 'submitted')) return;
    const uid = user.uid;
    const token = operation.current;
    setBusy(true); setError('');
    try {
      if (stale) throw new Error('New application questions appeared. Press Autofill again before submitting.');
      const tab = await getActiveApplicationTab();
      if (tab.id !== scan.tabId || tab.url !== scan.url) throw new Error('Return to the scanned application tab before submitting.');
      const current = await rescanApplicationFrames(tab.id, scan);
      if (applicationFingerprint(scan) !== applicationFingerprint(current)) { setStale(true); throw new Error('The application questions changed. Scan, review and fill again before submitting.'); }
      const frameIds = [...new Set(current.fields.map((field) => field.frameId ?? 0))];
      if (frameIds.length !== 1) throw new Error('This application spans multiple frames. Submit directly on the job site.');
      const workspace = await loadWorkspace(uid);
      if (!workspace) throw new Error('Could not save the submission request. Scan and fill again before submitting.');
      if (owner.current !== uid || token !== operation.current) return;
      await saveWorkspace({ ...workspace, submissionRequested: true, updatedAt: Date.now() });
      if (owner.current !== uid || token !== operation.current) return;
      setSubmissionRequested(true);
      let result: { requested: boolean; error?: string };
      try {
        result = await chrome.tabs.sendMessage(tab.id, { type: 'APPLYAI_SUBMIT_APPLICATION', fields: current.fields.map((field) => ({ ...field, id: field.frameFieldId ?? field.id })) }, { frameId: frameIds[0] });
      } catch { throw new Error('The submission request may have reached the job site. Check the site for confirmation before trying again.'); }
      if (result?.requested !== true) { setSubmissionRequested(false); throw new Error(result?.error || 'The job site could not submit this application.'); }
      setNotice('Submission requested. Check the job site for confirmation, then mark the application submitted below.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not submit this application.'); }
    finally { setBusy(false); }
  };

  const checkConnection = async () => {
    setBusy(true); setError(''); setNotice('Checking the ApplyAI API…');
    try {
      const { checkAIConnection } = await import('./plannerModel');
      setNotice(await checkAIConnection());
    } catch (reason) { setNotice(''); setError(reason instanceof Error ? reason.message : 'Could not check the AI connection.'); }
    finally { setBusy(false); }
  };

  const copyDiagnostics = async () => {
    const log = await readDiagnosticLog();
    try {
      await navigator.clipboard.writeText(log);
      setDiagnosticStatus('Diagnostic logs copied. Paste them into this chat.');
      setDiagnosticFallback('');
    } catch {
      setDiagnosticFallback(log);
      setDiagnosticStatus('Select and copy the diagnostic log below.');
    }
  };

  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (disposed) return;
        if (typeof tab?.id !== 'number') { activeTabIdRef.current = null; setActiveTab(null); return; }
        activeTabIdRef.current = tab.id;
        setActiveTab((current) => (current && current.id === tab.id && current.url === (tab.url ?? '') && current.windowId === tab.windowId
          ? current
          : { id: tab.id!, url: tab.url ?? '', windowId: tab.windowId }));
      } catch { /* Keep the previous tab when Chrome cannot list tabs. */ }
    };
    void refresh();
    const onActivated = () => { applyCleanup.current?.(); void refresh(); };
    const onUpdated = (tabId: number, change: { url?: string; status?: string }) => {
      if (tabId === activeTabIdRef.current && (change.url || change.status === 'complete')) void refresh();
    };
    chrome.tabs.onActivated?.addListener(onActivated);
    chrome.tabs.onUpdated?.addListener(onUpdated);
    return () => { disposed = true; chrome.tabs.onActivated?.removeListener(onActivated); chrome.tabs.onUpdated?.removeListener(onUpdated); };
  }, [user.uid]);

  useEffect(() => {
    let disposed = false;
    const key = `applyAiSavedJobs:${user.uid}`;
    const load = async () => {
      const jobs = await listSavedJobs(user.uid).catch(() => []);
      if (!disposed) setSavedJobs(jobs);
    };
    void load();
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes[key]) void load();
    };
    chrome.storage?.onChanged?.addListener?.(onChanged);
    return () => { disposed = true; chrome.storage?.onChanged?.removeListener?.(onChanged); };
  }, [user.uid]);

  const jobrightUrl = activeTab && isJobrightJobUrl(activeTab.url) ? activeTab.url : '';
  useEffect(() => {
    if (!jobrightUrl || !activeTab) {
      jobrightRead.current += 1;
      setJobrightJob(null);
      setJobrightStatus('idle');
      return;
    }
    const token = ++jobrightRead.current;
    const tabId = activeTab.id;
    const url = jobrightUrl;
    let cancelled = false;
    setJobrightJob(null);
    setJobrightStatus('reading');
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const run = async () => {
      let hasAccess = false;
      try { hasAccess = await chrome.permissions.contains({ origins: [hostPermissionPattern(url)] }); } catch { hasAccess = false; }
      if (cancelled || token !== jobrightRead.current) return;
      if (!hasAccess) { setJobrightStatus('needs-access'); return; }
      // The JobRight page renders on the client, so retry briefly until the job data appears.
      for (let attempt = 0; attempt < 16; attempt += 1) {
        const result = await sendToJobrightTab<{ job?: SavedJob | null }>(tabId, { type: 'APPLYAI_READ_JOBRIGHT_JOB' }).catch(() => undefined);
        if (cancelled || token !== jobrightRead.current) return;
        if (result?.job) {
          try {
            const jobs = await saveSavedJob(user.uid, result.job);
            if (cancelled || token !== jobrightRead.current) return;
            setSavedJobs(jobs);
            setJobrightJob(result.job);
            setJobrightStatus('ready');
          } catch {
            if (!cancelled && token === jobrightRead.current) setJobrightStatus('error');
          }
          return;
        }
        if (attempt < 15) await sleep(500);
      }
      if (!cancelled && token === jobrightRead.current) setJobrightStatus('error');
    };
    void run();
    return () => { cancelled = true; };
  }, [jobrightUrl, activeTab?.id, jobrightNonce, user.uid]);

  useEffect(() => {
    if (!activeTab || jobrightMode || !activeTab.url) {
      setSavedJobHint(undefined);
      setJobChoice(undefined);
      return;
    }
    let cancelled = false;
    const currentScan = scan && scan.url === activeTab.url ? scan : null;
    const query = { url: activeTab.url, company: currentScan?.company ?? '', role: currentScan?.role || currentScan?.title || '' };
    void Promise.all([
      resolveSavedJob(user.uid, query, activeTab.id).catch(() => undefined),
      readApplicationJobChoice(user.uid, activeTab.id, activeTab.url).catch(() => undefined),
    ]).then(([resolved, choice]) => {
      if (cancelled) return;
      setSavedJobHint(resolved);
      setJobChoice(choice);
    });
    return () => { cancelled = true; };
  }, [activeTab, jobrightMode, scan, savedJobs, choiceVersion, user.uid]);

  useEffect(() => () => { applyCleanup.current?.(); }, []);

  useEffect(() => {
    let disposed = false;
    const refreshTracking = async () => {
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (typeof active?.id !== 'number') return;
      const tracked = await trackedApplicationFor(active.id);
      if (!disposed) setTracking(tracked?.uid === user.uid ? tracked : undefined);
    };
    const onTrackingChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && Object.keys(changes).some((key) => key.startsWith('applyAiTrackedApplication:'))) void refreshTracking().catch(() => undefined);
    };
    void refreshTracking().catch(() => undefined);
    chrome.storage.onChanged?.addListener(onTrackingChanged);
    return () => { disposed = true; chrome.storage.onChanged?.removeListener(onTrackingChanged); };
  }, [user.uid]);

  const matchingScan = scan && (!tracking || (tracking.tabId === scan.tabId && tracking.url === scan.url)) ? scan : null;
  const historyTarget = matchingScan?.tabId !== undefined && matchingScan
    ? { uid: user.uid, tabId: matchingScan.tabId, url: matchingScan.url, company: company || matchingScan.company, role: role || matchingScan.role || matchingScan.title }
    : tracking;
  const trackedApplication = historyTarget ? applications.find((application) => application.url === historyTarget.url) : undefined;
  const savedSubmission = trackedApplication?.status === 'submitted' && Boolean(trackedApplication.details?.questions.length);

  const confirmSubmitted = async () => {
    if (!historyTarget || busy || savedSubmission) return;
    setBusy(true); setError('');
    try {
      const [captured, resumeVersion, letterVersion] = await Promise.all([
        submittedAnswers(historyTarget),
        documentVersionForApplication(historyTarget, 'resume'),
        documentVersionForApplication(historyTarget, 'cover_letter'),
      ]);
      const fields = matchingScan?.fields ?? [];
      const knownFrames = new Set(fields.length ? fields.map((field) => field.frameId ?? 0) : tracking?.frameIds?.length ? tracking.frameIds : [0]);
      const incomplete = [...knownFrames].filter((frameId) => !captured.some(({ field_id }) => field_id.startsWith(`frame-${frameId}-`)));
      const questions = [...captured];
      if (incomplete.length) {
        const tab = await chrome.tabs.get(historyTarget.tabId).catch(() => null);
        const remaining = await Promise.all(incomplete.map(async (frameId) => {
          const live = tab?.url === historyTarget.url
            ? await (chrome.tabs.sendMessage(historyTarget.tabId, { type: 'APPLYAI_READ_APPLICATION_ANSWERS', frameId }, { frameId }) as Promise<ApplicationAnswer[]>).catch(() => undefined)
            : undefined;
          if (!Array.isArray(live) || !live.length) return [];
          await captureSubmittedAnswers(historyTarget, frameId, live);
          return live;
        }));
        questions.push(...remaining.flat());
      }
      if (!questions.length) throw new Error('No answers could be read from the job form. If it is still open, return to that tab and try saving again.');
      const jobDescription = (matchingScan?.description ?? scan?.description ?? '').trim().slice(0, SAVED_JOB_DESCRIPTION_LIMIT);
      const details = { questions, resume_version: resumeVersion, cover_letter_version: letterVersion, ...(jobDescription ? { job_description: jobDescription } : {}) };
      const saved = trackedApplication ? await updateApplication(user.uid, trackedApplication.id, 'submitted', details) : await saveApplication(user.uid, {
        company: historyTarget.company.trim() || new URL(historyTarget.url).hostname,
        role: historyTarget.role.trim() || 'Application',
        url: historyTarget.url, status: 'submitted', details,
      });
      setApplications((previous) => [saved, ...previous.filter((application) => application.id !== saved.id)]);
      setNotice('Answers and any selected document versions saved. Open Applications in your dashboard to review them.');
      setFilled(false);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save this application.'); }
    finally { setBusy(false); }
  };

  const controlSteps = async (action: string) => {
    if (!scan?.tabId) return;
    setPaused(action === 'pause');
    await Promise.all([...new Set(scan.fields.map((field) => field.frameId ?? 0))].map((frameId) => chrome.tabs.sendMessage(scan.tabId!, { type: 'APPLYAI_STEP_CONTROL', action }, { frameId })));
  };
  useEffect(() => {
    if (!chrome.runtime?.onMessage) return;
    const listener = (message: any, sender: chrome.runtime.MessageSender, respond: (value: unknown) => void) => {
      if (!scan || sender.tab?.id !== scan.tabId) return false;
      if (message.type === 'APPLYAI_STEP_PROGRESS') { setNotice(message.text); return false; }
      if (!['APPLYAI_QUESTION_CHAT', 'APPLYAI_QUESTION_UNDO'].includes(message.type)) return false;
      (async () => {
        const operationId = operation.current;
        if (busy) throw new Error('Wait for Autofill to finish before editing an answer.');
        const field = scan.fields.find((field) => (field.frameId ?? 0) === (sender.frameId ?? 0) && (field.frameFieldId ?? field.id) === message.fieldId);
        if (!field || !scan.tabId) throw new Error('Scan this application with Autofill first.');
        const current = await rescanApplicationFrames(scan.tabId, scan);
        const target = current.fields.find((item) => item.id === field.id);
        if (!target || target.label !== field.label || target.type !== field.type) throw new Error('This question changed. Press Autofill again.');
        let value: string; let reply = 'Previous answer restored.';
        if (message.type === 'APPLYAI_QUESTION_CHAT') {
          if (!Boolean(apiOrigin)) throw new Error('Question chat requires the ApplyAI API to be available.');
          if (typeof message.instruction !== 'string' || !message.instruction.trim() || message.instruction.length > 4000) throw new Error('Enter an instruction up to 4,000 characters.');
          const { changeQuestion } = await import('./questionChat');
          const answer = await changeQuestion(user.uid, scan.tabId, scan.url, target, message.instruction);
          value = answer.value; reply = answer.reply;
          if (!value) return { reply, applied: false };
        } else { if (typeof message.value !== 'string') throw new Error('No previous answer is available.'); value = message.value; }
        const liveTab = await chrome.tabs.get(scan.tabId);
        if (operation.current !== operationId || owner.current !== user.uid) throw new Error('The application context changed. Retry this question after Autofill finishes.');
        if (liveTab.url !== scan.url) throw new Error('The application tab changed. Return to the original application.');
        const result = await chrome.tabs.sendMessage(scan.tabId, message.type === 'APPLYAI_QUESTION_UNDO' ? { type: 'APPLYAI_UNDO_FIELD', fieldId: target.frameFieldId ?? target.id, value } : { type: 'APPLYAI_FILL_FIELDS', values: { [target.frameFieldId ?? target.id]: value }, showSteps }, { frameId: target.frameId ?? 0 });
        if (!result?.filled || result.failed?.length) throw new Error('The page did not accept this update. Review this question on the page.');
        if (message.type === 'APPLYAI_QUESTION_UNDO') { const { recordQuestionUndo } = await import('./questionChat'); await recordQuestionUndo(user.uid, scan.tabId, scan.url, field, value); }
        editedFields.current.add(field.id); setValues((old) => ({ ...old, [field.id]: value })); setFilled(false);
        setUnanswered((current) => current.filter((item) => item.id !== field.id && item.id !== field.frameFieldId));
        setOptionalUnanswered((current) => current.filter((item) => item.id !== field.id && item.id !== field.frameFieldId));
        return { reply, value, applied: true, previousValue: target.currentValue ?? '' };
      })().then(respond).catch((error) => respond({ error: error instanceof Error ? error.message : 'Could not edit this question.' }));
      return true;
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener?.(listener);
  }, [scan, busy, user.uid, showSteps]);
  const readJobrightNow = async () => {
    if (!activeTab) return;
    setError('');
    try {
      if (!await chrome.permissions.request({ origins: [hostPermissionPattern(activeTab.url)] })) {
        setError('Allow ApplyAI access to this JobRight page to read the job.');
        return;
      }
      setJobrightNonce((value) => value + 1);
    } catch {
      setError('Chrome could not request access to this JobRight page. Click the ApplyAI toolbar icon on this page and try again.');
    }
  };

  const removeJobrightJob = async () => {
    if (!jobrightJob || busy) return;
    try {
      const jobs = await removeSavedJob(user.uid, jobrightJob.id);
      setSavedJobs(jobs);
      setJobrightJob(null);
      setJobrightStatus('removed');
    } catch {
      setError('Could not remove the saved job. Try again.');
    }
  };

  const chooseSavedJob = async (value: string) => {
    if (!activeTab || typeof activeTab.id !== 'number') return;
    try {
      const jobId = value === 'auto' ? undefined : value === 'none' ? null : value;
      await saveApplicationJobChoice(user.uid, activeTab.id, activeTab.url, jobId);
      setChoiceVersion((version) => version + 1);
    } catch {
      setError('Could not save the job description choice. Try again.');
    }
  };

  const applyToJob = async () => {
    if (busy || !jobrightJob || !activeTab) return;
    const tabId = activeTab.id;
    const uid = user.uid;
    const token = ++operation.current;
    setBusy(true); setError(''); setNotice('');
    let watchId = '';
    let channel = '';
    let cancelled = false;
    let stopWaiting: (() => void) | null = null;
    let cleaned = false;
    const cleanup = () => {
      cancelled = true;
      stopWaiting?.();
      stopWaiting = null;
      if (cleaned) return;
      cleaned = true;
      cancelApplyWatch(watchId);
      if (channel) {
        try {
          void Promise.resolve(chrome.tabs.sendMessage(tabId, { type: 'APPLYAI_DISARM_JOBRIGHT_APPLY', channel }, { frameId: 0 })).catch(() => undefined);
        } catch { /* The JobRight tab may already be gone. */ }
      }
      if (applyCleanup.current === cleanup) applyCleanup.current = null;
    };
    applyCleanup.current = cleanup;
    try {
      const pre = await sendToJobrightTab<{ found?: boolean }>(tabId, { type: 'APPLYAI_PRECLICK_JOBRIGHT_APPLY' });
      if (cancelled) return;
      if (!pre?.found) throw new Error('No Apply button was found on this JobRight page. Open the employer application yourself, then press Autofill.');
      const permissions = chrome.permissions;
      let canWatch = false;
      if (permissions?.contains && permissions?.request) {
        canWatch = await permissions.contains({ permissions: ['tabs'] }).catch(() => false);
        if (!canWatch) canWatch = await permissions.request({ permissions: ['tabs'] }).catch(() => false);
      }
      if (cancelled || token !== operation.current || owner.current !== uid) return;
      if (!canWatch) {
        // Without the optional tabs permission ApplyAI cannot see the new tab address.
        await sendToJobrightTab(tabId, { type: 'APPLYAI_CLICK_JOBRIGHT_APPLY', channel: '' }).catch(() => undefined);
        setNotice('A new tab may open. Click the ApplyAI toolbar icon on that tab, then press Autofill.');
        return;
      }
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      const windowId = tab?.windowId ?? activeTab.windowId;
      if (typeof windowId === 'number') {
        const armed = await Promise.resolve(chrome.runtime?.sendMessage?.({ type: 'APPLYAI_ARM_APPLY_WATCH', uid, windowId, tabId, jobrightUrl: jobrightJob.url })).catch(() => undefined) as { watchId?: string } | undefined;
        watchId = armed?.watchId ?? '';
      }
      if (cancelled) return;
      const watchStarted = Date.now();
      const watchPromise = watchId ? waitForApplyResult(uid, watchId, APPLY_WATCH_TTL_MS, (cancel) => { stopWaiting = cancel; }) : Promise.resolve(null);
      channel = randomId();
      // Install the destination hook in the page world before pressing Apply.
      await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, world: 'MAIN', func: captureJobrightDestination, args: [channel, Math.max(1000, APPLY_WATCH_TTL_MS - (Date.now() - watchStarted)), JOBRIGHT_CAPTURE_SOURCE] }).catch(() => undefined);
      if (cancelled) return;
      const clicked = await sendToJobrightTab<{ clicked?: boolean; capturedUrl?: string; error?: string }>(tabId, { type: 'APPLYAI_CLICK_JOBRIGHT_APPLY', channel });
      if (cancelled) return;
      if (!clicked?.clicked) throw new Error(clicked?.error || 'Could not press the Apply button on this JobRight page.');
      if (clicked.capturedUrl) {
        cleanup();
        const created = await chrome.tabs.create({ url: clicked.capturedUrl, active: true });
        if (created?.id) {
          await saveApplicationJobTarget(uid, created.id, jobrightJob.id).catch(() => undefined);
          setChoiceVersion((version) => version + 1);
        }
        return;
      }
      const result = await watchPromise;
      if (cancelled || token !== operation.current || owner.current !== uid) return;
      if (!result) {
        cleanup();
        setError('No application page opened. The job is saved. Open the application page yourself and press Autofill.');
        return;
      }
      cleanup();
      if (result.kind === 'newTab') {
        await saveApplicationJobTarget(uid, result.tabId, jobrightJob.id).catch(() => undefined);
        setChoiceVersion((version) => version + 1);
        await chrome.tabs.update(result.tabId, { active: true }).catch(() => undefined);
        return;
      }
      // JobRight navigated the same tab: move the application to a new tab and restore JobRight.
      const created = await chrome.tabs.create({ url: result.url, active: true }).catch(() => undefined);
      if (created?.id) {
        await saveApplicationJobTarget(uid, created.id, jobrightJob.id).catch(() => undefined);
        setChoiceVersion((version) => version + 1);
      }
      await chrome.tabs.update(tabId, { url: jobrightJob.url }).catch(() => undefined);
      if (created?.id) await chrome.tabs.update(created.id, { active: true }).catch(() => undefined);
    } catch (reason) {
      if (!cancelled && token === operation.current) setError(reason instanceof Error ? reason.message : 'Could not open the employer application. Try again.');
    } finally {
      cleanup();
      setBusy(false);
    }
  };

  const openDocumentEditor = async (editor: 'resume' | 'cover-letter') => {
    if (busy) return;
    const isLetter = editor === 'cover-letter';
    const label = isLetter ? 'cover letter editor' : 'resume editor';
    setBusy(true); setError(''); setNotice(`Opening ${label}…`);
    try {
      const tab = await getActiveApplicationTab();
      if (!tab.hasSiteAccess && !await chrome.permissions.request({ origins: [tab.pattern] })) throw new Error(`Allow ApplyAI access to this job page to open the floating ${label}.`);
      const { url } = await chrome.tabs.get(tab.id);
      if (!url || !/^https?:/.test(url)) throw new Error(`Open a job page before opening the ${label}.`);
      const context = await createResumeContext(user.uid, tab.id, url, editor);
      await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: ['content.js'] });
      const response = await chrome.tabs.sendMessage(tab.id, { type: 'APPLYAI_OPEN_RESUME_EDITOR', contextId: context.id, editor }, { frameId: 0 });
      if (!response?.ready) throw new Error(`The page could not open the ${label}. Reload this job page and try again.`);
      setNotice(isLetter ? 'Cover letter editor opened.' : 'Resume editor opened on the job page. Choose a version, review changes, then use it for this application.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : `Could not open the ${label}.`); }
    finally { setBusy(false); }
  };

  return <main className="panel-shell">
    <header className="panel-header"><a className="brand" href="dashboard.html" target="_blank"><span className="brand-mark small">A</span><span>apply<span className="brand-accent">ai</span></span></a><a className="button quiet compact" href="dashboard.html" target="_blank">{profile.updatedAt ? 'Edit profile' : 'Set up profile'}</a><button className="button quiet compact" onClick={async () => { await discard(); await onLogout(); }}>Sign out</button></header>
    <section className="panel-intro"><p className="eyebrow">APPLICATION ASSISTANT</p><h1>Let’s fill this out.</h1><p className="muted">Your profile stays yours. You choose what gets filled.</p></section>
    <ProfileLinkShortcuts key={`links:${user.uid}`} profile={profile} />
    <JobChat key={`chat:${user.uid}`} loadJob={(previous) => loadChatJob(previous, user.uid)} available={Boolean(apiOrigin)} />
    {!jobrightMode && activeTab && (savedJobHint || jobChoice) && <section className="saved-job-hint" aria-label="Saved JobRight job">
      <p className="field-hint">{savedJobHint ? isSavedJobAuthoritative(savedJobHint.match)
        ? `Job details from JobRight: ${savedJobHint.job.role} at ${savedJobHint.job.company}.`
        : `Saved JobRight job: ${savedJobHint.job.role} at ${savedJobHint.job.company}. Used only when this page has no job description.`
        : 'No saved JobRight job will be used on this page.'}</p>
      <label className="saved-job-choice"><span>Job details source</span>
        <select aria-label="Job description source" value={!jobChoice ? 'auto' : jobChoice.jobId === null ? 'none' : jobChoice.jobId} onChange={(event) => { void chooseSavedJob(event.target.value); }}>
          <option value="auto">Automatic</option>
          {savedJobs.map((job) => <option key={job.id} value={job.id}>{`${job.role} at ${job.company}, saved ${new Date(job.savedAt).toLocaleDateString()}`}</option>)}
          <option value="none">Do not use a saved job</option>
        </select>
      </label>
    </section>}
    {error && <div className="notice error compact-notice" role="alert">{error}</div>}{notice && <div className="notice success compact-notice" role="status">{notice}</div>}
    {unanswered.length > 0 && <details className="notice info compact-notice" aria-label="Questions needing attention"><summary>{unanswered.length} unresolved question{unanswered.length === 1 ? '' : 's'}</summary><ul>{unanswered.map((field) => <li key={`${field.frameId ?? 0}-${field.id}`}><strong>{field.label}</strong><p className="field-hint">{field.reason}</p></li>)}</ul></details>}
    {optionalUnanswered.length > 0 && <details className="compact-notice" aria-label="Optional questions left blank"><summary>{optionalUnanswered.length} optional question{optionalUnanswered.length === 1 ? '' : 's'} left blank</summary><ul>{optionalUnanswered.map((field) => <li key={`${field.frameId ?? 0}-${field.id}`}><strong>{field.label}</strong><p className="field-hint">{field.reason}</p></li>)}</ul></details>}
    {!loading && !profile.updatedAt && <div className="notice info compact-notice">You can scan questions without a resume or saved profile. Add or enter your details to answer missing questions. After saving a profile, <button className="text-button" onClick={refreshProfile}>refresh the profile here</button>.</div>}
    <section className="ai-settings ai-model-settings" aria-label="AI model">
      <ModelPicker state={aiModel} />
    </section>
    <details className="ai-settings">
      <summary>Connection and diagnostics</summary>
      <p className="field-hint">API: {apiOrigin || 'Not set'}</p>
      <p className="field-hint">{aiModel.label} can read the application questions and job description and suggest answers using your saved information. Filling is verified and unresolved questions are marked on the application page.</p>
      <button className="button secondary wide" disabled={busy} onClick={checkConnection}>Check API Connection</button>
      <button className="button secondary wide" disabled={busy} onClick={copyDiagnostics}>Copy diagnostic logs</button>
      <p className="field-hint">Logs contain question labels and processing events, without saved answer values, resume contents or credentials.</p>
      {diagnosticStatus && <p className="field-hint" role="status">{diagnosticStatus}</p>}
      {diagnosticFallback && <textarea aria-label="Diagnostic logs" readOnly rows={8} value={diagnosticFallback} onFocus={(event) => event.target.select()} />}
    </details>
    {jobrightMode ? (
      <JobRightCard
        job={jobrightJob}
        status={jobrightStatus}
        busy={busy}
        onApply={() => { void applyToJob(); }}
        onRead={() => { void readJobrightNow(); }}
        onRetry={() => setJobrightNonce((value) => value + 1)}
        onRemove={() => { void removeJobrightJob(); }}
      />
    ) : <>
      <label className="show-steps"><input type="checkbox" checked={showSteps} disabled={busy} onChange={(event) => setShowSteps(event.target.checked)} /> Show Steps</label>
      {busy && showSteps && scan && <div><button className="button secondary" onClick={() => { void controlSteps(paused ? 'resume' : 'pause'); }}>{paused ? 'Resume' : 'Pause'}</button><button className="button secondary" onClick={() => { void controlSteps('stop'); }}>Stop</button></div>}
      <button className="button primary wide scan-button" onClick={() => { void autofill(); }} disabled={loading || !restored || busy}>{busy ? 'Autofilling…' : 'Autofill'}</button>
      {Boolean(apiOrigin) && <p className="field-hint autofill-cloud-hint">Autofill can send job details, profile facts, and saved answers to {aiModel.label}.</p>}
      <button className="button secondary wide" disabled={loading || busy} onClick={() => { void openDocumentEditor('resume'); }}>Edit Resume</button>
      {import.meta.env.VITE_DOCUMENT_SERVICE_URL && <button className="button secondary wide" disabled={loading || busy} onClick={() => { void openDocumentEditor('cover-letter'); }}>Edit Cover Letter</button>}
      <p className="field-hint">Opens a floating editor on the job page. Start with your default resume or choose another saved version.</p>
    </>}
    {scan && <section className="panel-section" aria-label="Submit application"><h2>Submit application</h2><p className="field-hint">Review the application on the job page, including any highlighted unanswered fields. This sends the form through the site’s submit button.</p><button className="button primary wide" onClick={submitPage} disabled={busy || stale || !scan.fields.length || submissionRequested || trackedApplication?.status === 'submitted'}>{submissionRequested ? 'Submission requested' : 'Submit application'}</button><p className="field-hint">The job site will block submission if required answers are still missing.</p></section>}
    {historyTarget && <section className="confirm-card">
      <p className="eyebrow">{filled ? 'AFTER YOU SUBMIT' : 'APPLICATION TRACKING'}</p>
      <h2>Submitted this application?</h2>
      <label className="form-field"><span>Company</span><input value={matchingScan ? company : historyTarget.company} onChange={(event) => {
        const value = event.target.value;
        if (matchingScan) setCompany(value);
        else setTracking((current) => current && { ...current, company: value });
      }} /></label>
      <label className="form-field"><span>Role</span><input value={matchingScan ? role : historyTarget.role} onChange={(event) => {
        const value = event.target.value;
        if (matchingScan) setRole(value);
        else setTracking((current) => current && { ...current, role: value });
      }} /></label>
      <button className="button secondary wide" onClick={confirmSubmitted} disabled={busy || savedSubmission}>{savedSubmission ? 'Already saved as submitted' : 'I submitted this application'}</button>
    </section>}
    <section className="panel-section recent-applications">
      <div className="panel-section-heading"><h2>Recent applications</h2><a href={`dashboard.html${applicationsAnchor}`} target="_blank">View all</a></div>
      {applications.length === 0 ? <p className="empty-state">Your confirmed applications will appear here.</p> : applications.slice(0, 3).map((application) => (
        <a className="mini-application" key={application.id} href={`dashboard.html${applicationAnchor(application.id)}`} target="_blank">
          <span>{application.role || application.company || 'Application'}</span><i>{application.status.replace('_', ' ')}</i>
        </a>
      ))}
    </section>
  </main>;
}
