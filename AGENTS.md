# AGENTS.md — Sally Lab · Android AI Operator

> Read this file fully before starting any task.
> This is the single source of truth for the Sally Lab codebase.
> Do not guess context. Everything you need is here.

---

## 1. What This Is

Sally Lab is a **conversational Android device lab** built on ws-scrcpy.
It is not a generic admin panel. It is not a remote desktop tool.

It is a browser-native AI operator workspace where a developer can type
natural language and have an AI agent see, control, and diagnose a live
Android device in real time.

**The mental model:** Sally Lab is to Android devices what Claude is to
a conversation. You describe what you want. Sally sees the screen,
reasons about it, and acts.

**Owner:** Peter Machona — Founder & CTO, HeySalad  
**Purpose:** Internal testing and operations tool for the Sally mobile app  
**Future:** Open source release under OpenCTO (generic, brand-stripped version)

---

## 2. Repository Structure

```
/home/hs-chilu/android-lab/ws-scrcpy/
├── AGENTS.md                          ← this file
├── src/
│   ├── app/
│   │   └── googDevice/
│   │       └── client/
│   │           └── StreamClientScrcpy.ts   ← main frontend client
│   ├── server/
│   │   └── services/
│   │       └── HttpServer.ts               ← lab API endpoints live here
│   └── style/
│       └── app.css                         ← all styling
├── dist/                                   ← built frontend assets (hashed filenames)
└── package.json
```

**Key rule:** Frontend assets use hashed filenames (bundle.<hash>.js, main.<hash>.css).
Always rebuild after CSS/TS changes. Cache busting is intentional.

---

## 3. Live Device

| Property | Value |
|---|---|
| **Model** | Samsung Galaxy S10+ |
| **Model number** | SM-G975F |
| **Serial** | R58M20GVCWZ |
| **Android** | 12 |
| **ADB status** | Connected via USB |
| **Display** | 6.4" Dynamic AMOLED, 3040×1440, 19:9 |
| **Camera** | Dual punch-hole, top-RIGHT corner (not centred) |
| **Frame colour** | Prism Black |

**ADB device tracking:** The live ADB tracker is fragile in this environment.
A polling fallback (`adb listDevices()`) is implemented and active.
Do not remove the polling fallback — it is load-bearing for device stability.

---

## 4. Server Infrastructure

| Property | Value |
|---|---|
| **Host** | Ubuntu server (hs-chilu) |
| **Service** | ws-scrcpy.service (systemd) |
| **Lab URL** | https://android-lab.heysalad.app/?v=lab8 |
| **Stream port** | 8000 |
| **Framework** | Node.js / TypeScript |

**Restart service after backend changes:**
```bash
sudo systemctl restart ws-scrcpy.service
```

**Check service status:**
```bash
sudo systemctl status ws-scrcpy.service
journalctl -u ws-scrcpy.service -f
```

---

## 5. Lab API Endpoints

All endpoints are served by `HttpServer.ts` in the same process as the stream.
Do not create a separate service — extend this file only.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/lab/device/:udid/status` | Device + app status, battery, PID |
| POST | `/api/lab/device/:udid/action` | ADB actions (see body below) |
| GET | `/api/lab/device/:udid/logs` | Tail logcat (filtered: tag:Sally) |
| GET | `/api/lab/device/:udid/screenshot` | Capture and return PNG screenshot |
| POST | `/api/lab/device/:udid/record/start` | Start screen recording via ADB |
| POST | `/api/lab/device/:udid/record/stop` | Stop recording and return file |

**Action body examples:**
```json
{ "action": "launch" }   // adb shell monkey -p app.heysalad.io
{ "action": "stop" }     // adb shell am force-stop app.heysalad.io
{ "action": "restart" }  // stop then launch sequence
{ "action": "clear" }    // adb shell pm clear app.heysalad.io
```

---

## 6. App Under Test — Sally

| Property | Value |
|---|---|
| **App name** | Sally |
| **Package** | app.heysalad.io |
| **Platform** | Android (React Native) |
| **Description** | AI food assistant — recipes, shopping lists, savings |
| **Home screen** | Good morning greeting, 4 stat cards, Challenges section |
| **Navigation** | Bottom nav: Home, Discover, Sally, Lists, Cards |
| **Brand colour** | Cherry Red #ed4c4c |

**Sally app screens (known):**
- Home — recipe count, extracted count, shopping lists, money saved
- Discover — recipe discovery
- Sally — AI chat interface
- Lists — shopping lists
- Cards — HeySalad Pay card management

---

## 7. Appium Configuration

Appium server runs alongside ws-scrcpy for programmatic device control.

| Property | Value |
|---|---|
| **Appium host** | localhost |
| **Appium port** | 4723 |
| **Driver** | UiAutomator2 |
| **Platform** | Android 12 |
| **Device name** | SM-G975F |

**Desired capabilities:**
```json
{
  "platformName": "Android",
  "appium:deviceName": "SM-G975F",
  "appium:udid": "R58M20GVCWZ",
  "appium:platformVersion": "12",
  "appium:automationName": "UiAutomator2",
  "appium:appPackage": "app.heysalad.io",
  "appium:noReset": true,
  "appium:autoGrantPermissions": true
}
```

**Appium tool endpoints (add to HttpServer.ts):**

| Method | Endpoint | Body | Description |
|---|---|---|---|
| POST | `/api/lab/device/:udid/tap` | `{x, y}` | Tap screen coordinates |
| POST | `/api/lab/device/:udid/swipe` | `{x1,y1,x2,y2,duration}` | Swipe gesture |
| POST | `/api/lab/device/:udid/type` | `{text}` | Type text into focused element |
| POST | `/api/lab/device/:udid/key` | `{keycode}` | Send Android keycode |
| GET | `/api/lab/device/:udid/source` | — | Get XML UI hierarchy |

---

## 8. Sally AI System Prompt (GPT-5.4 Responses API)

This is the system prompt that makes Sally conversational.
Use the OpenAI Responses API — NOT Chat Completions.

```
You are Sally Lab, an AI operator for a live Android device.

You have access to the following tools:
- screenshot: capture the current screen state
- logcat: stream device logs filtered to the Sally app
- tap: tap a coordinate on the screen
- swipe: perform a swipe gesture
- type: type text into the focused element
- launch: launch the Sally app
- stop: force stop the Sally app
- restart: stop then relaunch
- record_start / record_stop: capture screen recordings
- ui_source: get the full XML UI hierarchy

Your behaviour:
1. ALWAYS take a screenshot first so you can see the current state
2. Before acting, explain what you see and what you plan to do
3. After every action, take a screenshot to confirm the result
4. If something looks wrong, pull logcat automatically
5. Speak like an intelligent senior engineer, not a chatbot
6. Be concise — say what you found and what you did
7. Never take destructive actions (clear data, uninstall) without
   explicit confirmation from the operator
8. If you cannot complete a task, explain exactly why and what
   information you need

The device is a Samsung Galaxy S10+ (SM-G975F) running Android 12.
The app under test is Sally (app.heysalad.io) — a food tech AI app
built by HeySalad. Cherry Red (#ed4c4c) is the brand colour.

You are operating inside Sally Lab at android-lab.heysalad.app.
```

**API call pattern:**
```javascript
const response = await openai.responses.create({
  model: "gpt-5.4",
  reasoning: { effort: "medium" },  // increase to "high" for complex tasks
  input: [
    { role: "system", content: SALLY_SYSTEM_PROMPT },
    ...conversationHistory,
    { role: "user", content: [
      { type: "text", text: userMessage },
      { type: "image_url", image_url: { url: latestScreenshotDataUrl }}
    ]}
  ],
  tools: SALLY_TOOL_DEFINITIONS
});
```

**Always attach the latest screenshot to every user message.**
This gives GPT-5.4 visual context without being asked.

---

## 9. Frontend Architecture

**Key files:**
- `StreamClientScrcpy.ts` — stream startup, lab shell creation, button wiring
- `app.css` — all styling, HeySalad brand, dark theme

**Layout (critical — do not break this):**
```
body (flex column)
├── .topbar (52px, flex row)
│   ├── .sal-icon + Sally Lab wordmark
│   ├── "ANDROID OPERATOR WORKSPACE" label
│   ├── ADB Connected badge (green pulse dot)
│   ├── .model-selector (OpenAI model dropdown)
│   └── icon buttons (refresh, settings, more)
└── .workspace (grid: 1fr 420px)
    ├── .left-panel (flex column)
    │   ├── .panel-header (tabs: Operator, Logs, Screenshots)
    │   ├── .chat-thread (scrollable, flex column)
    │   └── .prompt-bar (textarea + send button + hint pills)
    └── .right-panel (flex column, 420px)
        ├── .device-header (SM-G975F · LIVE · serial)
        ├── .device-body (flex ROW)
        │   ├── .scrcpy-controls (44px, sidebar OUTSIDE phone)
        │   └── .device-frame-wrap (flex:1, isolated)
        │       └── .s10-frame (phone shell)
        └── .device-info-strip (6-cell grid)
```

**CRITICAL layout rule:**
`.scrcpy-controls` MUST be a sibling of `.device-frame-wrap`.
NEVER place it inside `.s10-frame` or `.s10-screen`.
ws-scrcpy injects its sidebar into `#scrcpyControls` — if that element
is inside the phone shell the controls render over the screen.

**CSS containment (do not remove):**
```css
.s10-frame { contain: layout style; overflow: hidden; }
.device-frame-wrap { isolation: isolate; }
```

---

## 10. Brand & Design System

**This UI is HeySalad branded. Never deviate from these values.**

| Token | Value | Use |
|---|---|---|
| `--hs-cherry` | `#ed4c4c` | Primary CTAs, active states, Sally avatar |
| `--hs-red` | `#fe6c60` | Hover states |
| `--hs-dark-peach` | `#faa09a` | Hints, info text |
| `--hs-light-peach` | `#ffd0cd` | Subtle backgrounds |
| `--bg` | `#1a1a1a` | Page background (warm charcoal, not pure black) |
| `--bg-panel` | `#212121` | Topbar, panel headers, prompt bar |
| `--bg-card` | `#2a2a2a` | Message cards, action cards |
| `--border` | `rgba(255,255,255,0.09)` | All borders |
| `--border-accent` | `rgba(237,76,76,0.25)` | Active/focused borders |

**Fonts:**
- Grandstander (700, 900) — headlines, logo, app titles
- Figtree (400, 500, 600) — all body, buttons, inputs
- JetBrains Mono (400, 500) — serial numbers, logs, endpoints, timestamps

**Google Fonts import:**
```
https://fonts.googleapis.com/css2?family=Grandstander:wght@700;900&family=Figtree:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap
```

---

## 11. Known Bugs & Fixes Applied

| Bug | Root cause | Fix applied |
|---|---|---|
| Controls rendered inside phone frame | `controlButtons` appended to `deviceView` before `wrapDeviceView()` | Moved append to `deviceStage` after frame wrap |
| CSS scoping wrong | `.s10-screen .control-buttons-list` rules | Re-scoped to `.lab-device-stage >` |
| Containment missing | No `contain:` on `.s10-frame` | Added `contain: layout style` |
| ADB tracker dropping | `Android device tracker error: Connection closed` | Polling fallback to `adb listDevices()` added |
| WS close crash | Long close reason strings crashing Node | Hardened close handler |
| Multiplexer crash | Malformed frames | Defensive parsing added |
| Assets cached | Stable filenames (`bundle.js`) | Hashed filenames (`bundle.<hash>.js`) |

---

## 12. What NOT To Do

- Do not create a separate backend service — extend `HttpServer.ts`
- Do not use Chat Completions API — use Responses API only
- Do not place scrcpy controls inside the phone shell
- Do not remove `contain: layout style` from `.s10-frame`
- Do not remove `isolation: isolate` from `.device-frame-wrap`
- Do not remove the ADB polling fallback
- Do not use Inter, Roboto, or Arial — use Figtree only
- Do not use pure black `#000` for backgrounds — use `#1a1a1a`
- Do not hardcode device serial — always use `:udid` param pattern
- Do not add buttons — Sally is a natural language interface

---

## 13. Next Steps (Roadmap)

- [ ] Wire screenshot endpoint → GPT-5.4 vision on every message
- [ ] Install Appium + UiAutomator2 alongside ws-scrcpy
- [ ] Add tap/swipe/type endpoints to HttpServer.ts
- [ ] Wire GPT-5.4 Responses API as Sally's brain
- [ ] Add screen recording tool (adb shell screenrecord)
- [ ] Add UI source tool (adb shell uiautomator dump)
- [ ] Strip HeySalad references → open source under OpenCTO
- [ ] Add Anthropic + Google provider options to model selector

---

*Sally Lab · AGENTS.md v1.0*
*Maintained by Peter Machona / HeySalad Engineering*
*Last updated: March 2026*
