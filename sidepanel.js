const $ = id => document.getElementById(id);
let currentState = null;

function send(message) {
  return new Promise(resolve => chrome.runtime.sendMessage(message, response => {
    if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
    else resolve(response || { ok: false, error: "No response from extension background." });
  }));
}
function setStatus(status) {
  const el = $("status");
  el.textContent = status || "Idle";
  el.className = "pill";
  if (status === "running" || status === "starting") el.classList.add("status-running");
  if (status === "waiting_user") { el.textContent = "Review"; el.classList.add("status-waiting"); }
  if (status === "completed") el.classList.add("status-completed");
  if (status === "error") el.classList.add("status-error");
}
async function refreshTabs() {
  const tabs = await chrome.tabs.query({});
  const a = tabs.some(t => t.url && t.url.startsWith("https://chatgpt.com/"));
  const b = tabs.some(t => t.url && t.url.startsWith("https://claude.ai/"));
  $("chatgptDot").classList.toggle("on", a);
  $("claudeDot").classList.toggle("on", b);
  $("chatgptState").textContent = a ? "Tab detected" : "Not found";
  $("claudeState").textContent = b ? "Tab detected" : "Not found";
}
function render(state) {
  currentState = state;
  setStatus(state.status);
  $("counter").textContent = state.manualMode
    ? `${state.responsesCompleted || 0} responses`
    : `${state.responsesCompleted || 0} / ${state.maxResponses || 10} responses`;
  $("start").disabled = ["running","starting","stopping","waiting_user"].includes(state.status);
  $("stop").disabled = !["running","starting","waiting_user"].includes(state.status);

  const reviewCard = $("reviewCard");
  if (state.status === "waiting_user" && state.pendingReview) {
    const from = state.pendingReview.speaker === "chatgpt" ? "ChatGPT" : "Claude";
    const to = state.pendingReview.recipient === "chatgpt" ? "ChatGPT" : "Claude";
    $("reviewTitle").textContent = `${from} replied — review before sending to ${to}`;
    $("pendingText").value = state.pendingReview.text || "";
    $("approveSend").textContent = `Send to ${to}`;
    reviewCard.classList.remove("hidden");
  } else {
    reviewCard.classList.add("hidden");
  }
  $("error").textContent = state.error || "";
  $("error").classList.toggle("hidden", !state.error);
  const host = $("transcript");
  host.replaceChildren();
  if (!state.transcript?.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Your AI conversation will appear here.";
    host.append(empty);
    return;
  }
  for (const item of state.transcript) {
    const card = document.createElement("article");
    card.className = "message";
    const meta = document.createElement("div"); meta.className = "meta";
    const who = document.createElement("span"); who.className = "speaker"; who.textContent = item.speaker === "chatgpt" ? "ChatGPT" : "Claude";
    const time = document.createElement("span"); time.textContent = new Date(item.timestamp).toLocaleTimeString();
    meta.append(who, time);
    const body = document.createElement("div"); body.className = "body"; body.textContent = item.text;
    card.append(meta, body); host.append(card);
  }
}
$("mode").addEventListener("change", () => {
  $("turnsField").style.display = $("mode").value === "auto" ? "block" : "none";
});
$("start").addEventListener("click", async () => {
  const topic = $("topic").value.trim();
  const manualMode = $("mode").value === "manual";
  const maxResponses = Number($("turns").value);
  if (!topic) { $("error").textContent = "Enter a topic first."; $("error").classList.remove("hidden"); return; }
  const result = await send({ type: "START", topic, manualMode, maxResponses, firstSpeaker: $("firstSpeaker").value });
  if (!result.ok) { $("error").textContent = result.error; $("error").classList.remove("hidden"); }
  else { $("error").classList.add("hidden"); await refreshTabs(); }
});
$("approveSend").addEventListener("click", async () => {
  const text = $("pendingText").value.trim();
  if (!text) { $("error").textContent = "Message cannot be empty."; $("error").classList.remove("hidden"); return; }
  const result = await send({ type: "APPROVE_SEND", text });
  if (!result.ok) { $("error").textContent = result.error; $("error").classList.remove("hidden"); }
  else $("error").classList.add("hidden");
});
$("ignoreReply").addEventListener("click", async () => {
  const result = await send({ type: "IGNORE_REPLY" });
  if (!result.ok) { $("error").textContent = result.error; $("error").classList.remove("hidden"); }
  else $("error").classList.add("hidden");
});
$("stop").addEventListener("click", async () => { await send({ type: "STOP" }); });
$("clear").addEventListener("click", async () => {
  const result = await send({ type: "CLEAR" });
  if (!result.ok) { $("error").textContent = result.error; $("error").classList.remove("hidden"); }
  else render(result.state);
});
$("refreshTabs").addEventListener("click", refreshTabs);
chrome.runtime.onMessage.addListener(message => {
  if (message.type === "STATE_UPDATE") render(message.state);
});
(async () => {
  const result = await send({ type: "GET_STATE" });
  if (result.ok) render(result.state);
  await refreshTabs();
})();