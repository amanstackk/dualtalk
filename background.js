// DualTalk background service worker.
// The conversation state is persisted because MV3 service workers can be suspended.
const DEFAULT_STATE = {
  status: "idle",
  topic: "",
  manualMode: true,
  maxResponses: 10,
  responsesCompleted: 0,
  nextSpeaker: "chatgpt",
  chatgptTabId: null,
  claudeTabId: null,
  previousText: "",
  previousSpeaker: "",
  pendingReview: null,
  transcript: [],
  error: null
};

let running = false;
let stopRequested = false;

async function getState() {
  const stored = await chrome.storage.local.get("dualtalkState");
  return { ...DEFAULT_STATE, ...(stored.dualtalkState || {}) };
}
async function setState(patch) {
  const state = { ...(await getState()), ...patch };
  await chrome.storage.local.set({ dualtalkState: state });
  await chrome.runtime.sendMessage({ type: "STATE_UPDATE", state }).catch(() => {});
  return state;
}
async function findTabs() {
  const tabs = await chrome.tabs.query({});
  return {
    chatgpt: tabs.find(t => t.url && /^https:\/\/chatgpt\.com\//.test(t.url)),
    claude: tabs.find(t => t.url && /^https:\/\/claude\.ai\//.test(t.url))
  };
}
async function sendToTab(tabId, message, timeoutMs = 300000) {
  if (!tabId) throw new Error("A required chatbot tab was not found.");
  return new Promise((resolve, reject) => {
    let settled = false;
    const port = chrome.tabs.connect(tabId, { name: "dualtalk" });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { port.disconnect(); } catch (_) {}
        reject(new Error("Timed out waiting for chatbot response."));
      }
    }, timeoutMs);

    port.onMessage.addListener(response => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { port.disconnect(); } catch (_) {}
      if (!response) reject(new Error("No response from the chatbot page. Reload the tab and try again."));
      else if (!response.ok) reject(new Error(response.error || "Chatbot adapter failed."));
      else resolve(response);
    });

    port.onDisconnect.addListener(() => {
      const err = chrome.runtime.lastError;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(err ? err.message : "Disconnected from chatbot tab. Reload the tab and try again."));
    });

    port.postMessage(message);
  });
}
function makePrompt(topic, previous, previousSpeaker) {
  if (!previous) {
    return `You are participating in a structured conversation with another AI assistant. Topic: ${topic}\n\nGive your opening position clearly. Keep it focused and reasonably concise. Address the topic directly.`;
  }
  return `You are in an ongoing conversation with another AI assistant about: ${topic}\n\nThe other assistant (${previousSpeaker}) just said:\n\n---\n${previous}\n---\n\nRespond directly to its points. Add a new argument, challenge an assumption, or identify agreement/disagreement. Do not repeat the entire conversation. Keep your response reasonably concise.`;
}
async function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

async function runConversation() {
  if (running) return;
  running = true;
  stopRequested = false;
  try {
    let state = await getState();
    const tabs = await findTabs();
    if (!tabs.chatgpt || !tabs.claude) throw new Error("Open and sign in to both chatgpt.com and claude.ai, then try again.");
    state = await setState({
      status: "running",
      chatgptTabId: tabs.chatgpt.id,
      claudeTabId: tabs.claude.id,
      error: null
    });

    while (!stopRequested) {
      state = await getState();
      if (!state.manualMode && state.responsesCompleted >= state.maxResponses) break;

      const speaker = state.nextSpeaker;
      const tabId = speaker === "chatgpt" ? state.chatgptTabId : state.claudeTabId;
      const recipient = speaker === "chatgpt" ? "claude" : "chatgpt";
      const prompt = makePrompt(state.topic, state.previousText || "", state.previousSpeaker || "");

      await setState({ currentSpeaker: speaker, status: "running", pendingReview: null });
      const result = await sendToTab(tabId, { type: "DUALTALK_SEND", text: prompt });
      const answer = (result.text || "").trim();
      if (!answer) throw new Error(`${speaker} returned an empty response.`);

      const item = {
        id: `${Date.now()}-${state.responsesCompleted}`,
        speaker,
        text: answer,
        timestamp: new Date().toISOString()
      };
      state = await getState();

      if (state.manualMode) {
        await setState({
          status: "waiting_user",
          transcript: [...state.transcript, item],
          responsesCompleted: state.responsesCompleted + 1,
          pendingReview: { speaker, recipient, text: answer },
          currentSpeaker: null
        });
        return;
      }

      await setState({
        transcript: [...state.transcript, item],
        responsesCompleted: state.responsesCompleted + 1,
        nextSpeaker: recipient,
        previousText: answer,
        previousSpeaker: speaker,
        currentSpeaker: null
      });
      await wait(350);
    }
    if (stopRequested) await setState({ status: "stopped", currentSpeaker: null });
    else await setState({ status: "completed", currentSpeaker: null });
  } catch (e) {
    await setState({ status: "error", error: e.message, currentSpeaker: null });
  } finally {
    running = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message.type === "GET_STATE") {
      sendResponse({ ok: true, state: await getState() });
    } else if (message.type === "START") {
      if (running) { sendResponse({ ok: false, error: "A conversation is already running." }); return; }
      const topic = String(message.topic || "").trim();
      const manualMode = message.manualMode !== false;
      const maxResponses = Math.max(2, Math.min(100, Number(message.maxResponses) || 10));
      if (!topic) { sendResponse({ ok: false, error: "Enter a conversation topic." }); return; }
      const state = {
        ...DEFAULT_STATE,
        status: "starting",
        topic,
        manualMode,
        maxResponses,
        responsesCompleted: 0,
        nextSpeaker: message.firstSpeaker === "claude" ? "claude" : "chatgpt",
        previousText: "",
        previousSpeaker: "",
        pendingReview: null,
        transcript: [],
        error: null
      };
      await chrome.storage.local.set({ dualtalkState: state });
      sendResponse({ ok: true });
      runConversation();
    } else if (message.type === "APPROVE_SEND") {
      if (running) { sendResponse({ ok: false, error: "Already running." }); return; }
      const state = await getState();
      if (!state.pendingReview) { sendResponse({ ok: false, error: "Nothing pending review." }); return; }
      const editedText = String(message.text || "").trim();
      if (!editedText) { sendResponse({ ok: false, error: "Message cannot be empty." }); return; }
      await setState({
        previousText: editedText,
        previousSpeaker: state.pendingReview.speaker,
        nextSpeaker: state.pendingReview.recipient,
        pendingReview: null,
        status: "running",
        error: null
      });
      sendResponse({ ok: true });
      runConversation();
    } else if (message.type === "IGNORE_REPLY") {
      if (running) { sendResponse({ ok: false, error: "Already running." }); return; }
      const state = await getState();
      if (!state.pendingReview) { sendResponse({ ok: false, error: "Nothing pending review." }); return; }
      await setState({
        pendingReview: null,
        status: "running",
        error: null
      });
      sendResponse({ ok: true });
      runConversation();
    } else if (message.type === "STOP") {
      stopRequested = true;
      await setState({ status: "stopping" });
      sendResponse({ ok: true });
    } else if (message.type === "CLEAR") {
      if (running) { sendResponse({ ok: false, error: "Stop the conversation before clearing it." }); return; }
      await chrome.storage.local.set({ dualtalkState: DEFAULT_STATE });
      sendResponse({ ok: true, state: DEFAULT_STATE });
    } else {
      sendResponse({ ok: false, error: "Unknown message." });
    }
  })().catch(e => sendResponse({ ok: false, error: e.message }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});