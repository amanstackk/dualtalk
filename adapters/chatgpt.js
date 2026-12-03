(() => {
  const D = globalThis.DualTalkDOM;
  if (!D) return;

  function getInput() {
    const selectors = [
      '#prompt-textarea',
      '[data-testid="prompt-textarea"]',
      '[data-testid*="prompt-textarea"]',
      'textarea[placeholder]',
      'div[contenteditable="true"][role="textbox"]',
      '[role="textbox"][contenteditable="true"]',
      'div[contenteditable="true"]',
      'textarea',
      '[role="textbox"]'
    ];
    const candidates = [...new Set(selectors.flatMap(s => [...document.querySelectorAll(s)]))]
      .filter(el => D.visible(el) && !el.disabled && !el.readOnly && el.getAttribute('aria-hidden') !== 'true');
    const score = el => {
      const attrs = `${el.id} ${el.getAttribute('data-testid') || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`.toLowerCase();
      return (el.id === 'prompt-textarea' ? 100 : 0)
        + (/prompt-textarea|message|chat input/.test(attrs) ? 35 : 0)
        + (el.isContentEditable ? 20 : 0)
        + (el.getAttribute('role') === 'textbox' ? 10 : 0)
        + (el.closest('form') ? 15 : 0);
    };
    return candidates.sort((a, b) => score(b) - score(a))[0] || null;
  }

  function getAssistantNodes() {
    const explicit = [...document.querySelectorAll('[data-message-author-role="assistant"]')].filter(D.visible);
    if (explicit.length) return explicit;

    // Fallback for ChatGPT layouts where the role attribute is absent or moved.
    const markdown = [...document.querySelectorAll('main .markdown, main [class*="markdown"]')]
      .filter(D.visible);
    if (markdown.length) return markdown;

    const turns = [...document.querySelectorAll('main [data-testid^="conversation-turn-"]')]
      .filter(D.visible);
    const filteredTurns = turns.filter(turn => {
      if (turn.querySelector('[data-message-author-role="user"]')) return false;
      const role = turn.getAttribute('data-message-author-role');
      if (role === 'user') return false;
      return !!turn.querySelector('.markdown, [class*="markdown"], [data-message-author-role="assistant"]');
    });
    if (filteredTurns.length) return filteredTurns;

    // Fallback for obfuscated layouts without role/markdown/turn attributes:
    // collect message-body containers of <p> elements inside <main>, excluding the composer/header/nav.
    const containers = [];
    for (const p of document.querySelectorAll('main p')) {
      if (!D.visible(p) || p.closest('[contenteditable="true"], form, header, nav')) continue;
      let box = p.parentElement;
      while (box && /^(LI|UL|OL|BLOCKQUOTE|PRE|CODE)$/i.test(box.tagName)) {
        box = box.parentElement;
      }
      if (box && !containers.some(c => c === box || c.contains(box)) && D.text(box)) containers.push(box);
    }
    return containers;
  }

  function getAssistantTexts() {
    return getAssistantNodes().map(D.text).filter(Boolean);
  }

  function getLatestAssistantText() {
    const texts = getAssistantTexts();
    return texts.length ? texts[texts.length - 1] : '';
  }

  function isGenerating() {
    const stopSelectors = [
      'button[data-testid*="stop"]',
      'button[aria-label*="Stop"]',
      'button[title*="Stop"]'
    ];
    const candidates = [...new Set(stopSelectors.flatMap(s => [...document.querySelectorAll(s)]))];
    return candidates.some(b => D.visible(b) && !b.disabled) ||
      [...document.querySelectorAll('button')].filter(D.visible).some(b =>
        /stop generating|stop streaming|stop response/i.test(
          `${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-testid') || ''} ${b.getAttribute('title') || ''} ${D.text(b)}`
        )
      );
  }

  function getComposerText(input) {
    return (input?.value ?? D.text(input) ?? '').trim();
  }

  function findSendButton(input) {
    const form = input.closest('form');
    const scopes = [form, input.parentElement?.parentElement?.parentElement, document].filter(Boolean);
    const selectors = [
      'button[data-testid="send-button"]',
      'button[data-testid*="send"]',
      'button[aria-label="Send"]',
      'button[aria-label*="Send prompt"]',
      'button[aria-label*="Send message"]',
      'button[title*="Send"]'
    ];
    for (const scope of scopes) {
      for (const selector of selectors) {
        const button = [...scope.querySelectorAll(selector)].find(b => D.visible(b) && !b.disabled);
        if (button) return button;
      }
    }

    return null;
  }

  function userMessageExists(text) {
    const exact = text.trim();
    if (!exact) return false;
    const userNodes = [...document.querySelectorAll('[data-message-author-role="user"]')];
    if (userNodes.some(node => D.text(node).includes(exact))) return true;

    // Secondary fallback: look for the submitted text in the conversation area.
    const mainText = D.text(document.querySelector('main'));
    return mainText.includes(exact);
  }

  async function submit(input) {
    let button = null;
    try {
      button = await D.waitFor(() => {
        const b = findSendButton(input);
        return b && !b.disabled ? b : null;
      }, 2500, 150);
    } catch (_) {
      button = null;
    }

    if (button) {
      button.click();
      return 'button';
    }

    const form = input.closest('form');
    if (form && typeof form.requestSubmit === 'function') {
      form.requestSubmit();
      return 'form';
    }

    D.pressEnter(input);
    return 'enter';
  }

  async function send(text) {
    const prompt = String(text || '').trim();
    if (!prompt) throw new Error('ChatGPT adapter: refusing to send an empty message.');

    const input = await D.waitFor(getInput, 20000, 250,
      'ChatGPT adapter: could not locate the message composer. Open a normal ChatGPT chat and reload this tab.');

    const previousAssistantText = getLatestAssistantText();
    D.setInputValue(input, prompt);

    await D.waitFor(() => {
      const current = getComposerText(input);
      return current.includes(prompt.slice(0, Math.min(30, prompt.length)));
    }, 8000, 200,
      'ChatGPT adapter: text was not retained in the composer. The page editor may have changed.');

    await submit(input);

    // Submission and response detection are separate. Do not retry: a retry can
    // duplicate a prompt that ChatGPT already accepted.
    try {
      await D.waitFor(() =>
        userMessageExists(prompt) || isGenerating() || getComposerText(input) === '',
        20000, 250,
        'ChatGPT adapter: clicked Send, but the page did not confirm that the message was submitted.'
      );
    } catch (e) {
      throw e;
    }

    // Wait for a genuinely new assistant answer, not merely any existing
    // assistant node or a transient "generating" control.
    const isOwnPrompt = t => t === prompt || (prompt.length >= 40 && t.startsWith(prompt.slice(0, 40)));
    let seenNewText = '';
    let seenNewTextSince = 0;
    await D.waitFor(() => {
      const latest = getLatestAssistantText();
      if (!latest || latest === previousAssistantText || isOwnPrompt(latest)) {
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
    }, 180000, 350,
      'ChatGPT adapter: the message was submitted, but a new assistant response could not be detected. The page layout may have changed.');

    return await D.waitForStableText(() => {
      const latest = getLatestAssistantText();
      return latest !== previousAssistantText ? latest : '';
    }, 30000);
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
