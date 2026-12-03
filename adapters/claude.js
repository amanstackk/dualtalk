(() => {
  const D = globalThis.DualTalkDOM;
  if (!D) return;

  function getInput() {
    const selectors = [
      'div[contenteditable="true"].ProseMirror',
      '[contenteditable="true"][data-placeholder]',
      '[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"]',
      'textarea[placeholder]',
      'textarea',
      '[role="textbox"]'
    ];
    const candidates = [...new Set(selectors.flatMap(s => [...document.querySelectorAll(s)]))]
      .filter(el => D.visible(el) && !el.disabled && !el.readOnly);
    const score = el => {
      const attrs = `${el.className || ''} ${el.getAttribute('data-placeholder') || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`.toLowerCase();
      return (el.classList?.contains('ProseMirror') ? 100 : 0)
        + (/message|reply|chat/.test(attrs) ? 30 : 0)
        + (el.isContentEditable ? 20 : 0)
        + (el.closest('form') ? 15 : 0);
    };
    return candidates.sort((a, b) => score(b) - score(a))[0] || null;
  }
  function getAssistantMessages() {
    const selectors = ['[data-testid="chat-message"]', '.font-claude-message'];
    const found = selectors.flatMap(s => [...document.querySelectorAll(s)]);
    return [...new Set(found)].filter(D.visible).filter(el => !el.closest('[data-testid*="user"]'));
  }
  function getLatestAssistantText() {
    const nodes = getAssistantMessages();
    if (nodes.length) return D.text(nodes[nodes.length - 1]);
    const containers = [];
    for (const el of document.querySelectorAll('main p, main li')) {
      if (!D.visible(el) || el.closest('[contenteditable="true"], form, header, nav')) continue;
      let box = el.parentElement;
      while (box && /^(LI|UL|OL|BLOCKQUOTE|PRE|CODE)$/i.test(box.tagName)) {
        box = box.parentElement;
      }
      if (box && !containers.some(c => c === box || c.contains(box)) && D.text(box)) containers.push(box);
    }
    return containers.length ? D.text(containers[containers.length - 1]) : '';
  }
  function isGenerating() {
    return [...document.querySelectorAll('button')].filter(D.visible).some(b =>
      /stop response|stop generating|interrupt/i.test(
        `${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-testid') || ''} ${D.text(b)}`
      )
    );
  }
  function findSendButton(input) {
    const scopes = [
      input.closest('form'),
      input.parentElement?.parentElement?.parentElement?.parentElement,
      document
    ].filter(Boolean);
    for (const scope of scopes) {
      const btn = [...scope.querySelectorAll('button')].filter(D.visible).find(b => !b.disabled &&
        /send message|send prompt|send/i.test(
          `${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-testid') || ''} ${b.getAttribute('title') || ''}`
        ));
      if (btn) return btn;
    }
    return null;
  }
  async function send(text) {
    const input = await D.waitFor(getInput, 20000, 250,
      'Claude adapter: could not locate the message composer. Open a normal Claude chat and reload this tab.');
    const beforeText = getLatestAssistantText();
    D.setInputValue(input, text);
    await D.sleep(500);
    const entered = (input.value || D.text(input)).trim();
    if (!entered) throw new Error('Claude adapter: found the composer but could not enter the message.');
    const sendButton = findSendButton(input);
    if (sendButton) sendButton.click();
    else D.pressEnter(input);

    const prompt = String(text || '').trim();
    const isOwnPrompt = t => t === prompt || (prompt.length >= 40 && t.startsWith(prompt.slice(0, 40)));

    await D.waitFor(() => {
      const latest = getLatestAssistantText();
      return isGenerating() || (latest && latest !== beforeText && !isOwnPrompt(latest));
    }, 30000, 300,
      'Claude adapter: message was entered, but the page did not start generating.');

    let seenNewText = '';
    let seenNewTextSince = 0;
    await D.waitFor(() => {
      const latest = getLatestAssistantText();
      if (!latest || latest === beforeText || isOwnPrompt(latest)) {
        seenNewText = '';
        seenNewTextSince = 0;
        return null;
      }
      if (!isGenerating()) return latest;
      if (latest !== seenNewText) {
        seenNewText = latest;
        seenNewTextSince = Date.now();
        return null;
      }
      return Date.now() - seenNewTextSince >= 3000 ? latest : null;
    }, 180000, 400,
      'Claude adapter: response generation did not finish.');
    return await D.waitForStableText(getLatestAssistantText, 15000);
  }
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'dualtalk') return;
    let disconnected = false;
    port.onDisconnect.addListener(() => { disconnected = true; });
    port.onMessage.addListener(msg => {
      if (msg.type === 'DUALTALK_SEND') {
        send(String(msg.text || ''))
          .then(text => { if (!disconnected) try { port.postMessage({ ok: true, text }); } catch (_) {} })
          .catch(e => { if (!disconnected) try { port.postMessage({ ok: false, error: e.message }); } catch (_) {} });
      }
    });
  });

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (msg.type === 'DUALTALK_SEND') {
      send(String(msg.text || '')).then(text => respond({ ok: true, text }))
        .catch(e => respond({ ok: false, error: e.message }));
      return true;
    }
  });
})();
