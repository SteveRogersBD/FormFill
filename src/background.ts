chrome.action.onClicked.addListener((tab) => {
  if (typeof tab.id !== 'number') return;
  const origin = tab.url && /^https?:/.test(tab.url) ? new URL(tab.url).origin : '';
  const tabContext = { tabId: tab.id, origin };
  // Open directly in the click handler so Chrome recognizes its user gesture.
  void Promise.all([
    chrome.storage.session.set({ applyAiActiveTab: tabContext }),
    chrome.sidePanel.open({ tabId: tab.id }),
  ]).catch(() => undefined);
});
import { captureSubmittedAnswers, trackedApplicationFor } from './applicationHistory';
import type { ApplicationAnswer } from './data';


chrome.runtime.onMessage.addListener((message: { type?: string; questions?: ApplicationAnswer[] }, sender, respond) => {
  const tabId = sender.tab?.id;
  if (message.type !== 'APPLYAI_CAPTURE_SUBMISSION' || typeof tabId !== 'number' || !Array.isArray(message.questions)) return false;
  const frameId = sender.frameId ?? 0;
  void trackedApplicationFor(tabId).then(async (application) => {
    if (!application || application.url !== (frameId === 0 ? sender.url : sender.tab?.url)) return false;
    const questions = message.questions!.map((question) => ({ ...question, field_id: `frame-${frameId}-${question.field_id}` }));
    await captureSubmittedAnswers(application, frameId, questions);
    return true;
  }).then(respond, () => respond(false));
  return true;
});
