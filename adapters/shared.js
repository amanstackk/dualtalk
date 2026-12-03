// Shared DOM helpers exposed to the site-specific adapters.
globalThis.DualTalkDOM = {
  sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); },
  visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  },
  text(el) { return (el?.innerText || el?.textContent || "").trim(); },
  async waitFor(predicate, timeout = 30000, interval = 250, message = "Timed out waiting for the chat interface.") {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const value = predicate();
      if (value) return value;
      await this.sleep(interval);
    }
    throw new Error(message);
  },
  setInputValue(el, value) {
    el.focus();
    if (el.isContentEditable || el.getAttribute("contenteditable") === "true") {
      // execCommand dispatches the editing events expected by many React editors.
      try {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand("insertText", false, value);
      } catch (_) {
        el.textContent = value;
      }
      if (!this.text(el)) el.textContent = value;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    } else {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, value); else el.value = value;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  },
  async waitForStableText(getText, timeout = 180000) {
    const start = Date.now();
    let last = "";
    let stableSince = 0;
    let sawText = false;
    while (Date.now() - start < timeout) {
      const current = (getText() || "").trim();
      if (current.length > 0) {
        sawText = true;
        if (current === last) {
          if (!stableSince) stableSince = Date.now();
          if (Date.now() - stableSince >= 1800) return current;
        } else {
          last = current;
          stableSince = 0;
        }
      }
      await this.sleep(300);
    }
    if (sawText) return last;
    throw new Error("Timed out waiting for a response.");
  },
  pressEnter(el) {
    for (const type of ["keydown", "keypress", "keyup"]) {
      el.dispatchEvent(new KeyboardEvent(type, {
        key: "Enter", code: "Enter", keyCode: 13, which: 13,
        bubbles: true, cancelable: true
      }));
    }
  }
};
