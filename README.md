# DualTalk — Chrome extension MVP

DualTalk lets ChatGPT and Claude exchange messages through their open browser tabs. It uses page content scripts, not model APIs.

## Requirements

- Google Chrome or Chromium-based browser with Manifest V3 support
- Signed-in sessions at https://chatgpt.com and https://claude.ai
- Both chatbot tabs open

## Install locally

1. Download and extract `dualtalk-mvp.zip`.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Choose **Load unpacked**.
5. Select the extracted `dualtalk` folder (the folder containing `manifest.json`).
6. Open ChatGPT and Claude in separate tabs and sign in.
7. Click the DualTalk extension icon to open its side panel.
8. Refresh tab detection, enter a topic, choose a response limit, and start.

## Important MVP limitations

- Website interfaces and DOM selectors change. This initial adapter implementation is a starting point and may need selector updates as ChatGPT or Claude changes its UI.
- The extension only works while both sites are accessible and signed in.
- The extension does not bypass login, CAPTCHA, access controls, rate limits, or subscription restrictions.
- This MVP has no official API integration and no cloud backend.
- Pause/resume, robust crash recovery, and cross-session recovery are not included yet.
- A website update can cause message sending or response extraction to fail. If that happens, reload both chatbot tabs and inspect the extension error.
- The first version detects completion using stop-generation controls plus text stability. This is heuristic, not a guarantee.
- Use a low response limit (4–6) for initial testing and monitor the conversation.

## Permissions

- `tabs`: detect the two open chatbot tabs.
- `storage`: persist transcript and conversation state.
- `sidePanel`: show the control interface.
- Host access is limited to `chatgpt.com` and `claude.ai`.

## Suggested test

Topic: `Discuss whether AI will replace software engineers. Present one argument per response.`

Set maximum responses to 4. Expected sequence: ChatGPT → Claude → ChatGPT → Claude.

## Troubleshooting

1. Confirm both tabs use `https://chatgpt.com/` and `https://claude.ai/`.
2. Reload both tabs after installing or updating the extension so content scripts are injected.
3. Open the side panel and refresh tab detection.
4. If an adapter cannot find an input or response, inspect the current page DOM and update the selectors in `adapters/chatgpt.js` or `adapters/claude.js`.
5. Keep the side panel open while testing so you can see status and errors.

## Project structure

- `background.js`: conversation orchestration and persistent state
- `adapters/shared.js`: shared DOM utilities
- `adapters/chatgpt.js`: ChatGPT page adapter
- `adapters/claude.js`: Claude page adapter
- `sidepanel.html`, `sidepanel.css`, `sidepanel.js`: extension UI


## Response-detection patch (0.1.1)

This build separates message-submission confirmation from assistant-response detection.
It also removes the automatic second submission attempt, which could duplicate a prompt.
After installing this build, reload the extension and both chatbot tabs.
# dualtalk
