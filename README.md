# VisionSky

**A voice-and-text AI agent that controls your Mac.** Say **"Hey Vision"** (or press **Fn + Option**), say what you want ("open Gmail", "send Alex a good-morning message in Slack", "in Calculator work out 12 × 7"), and VisionSky does it on your real screen with your real mouse and keyboard, while you watch a small floating pill and a cursor marker.

**[⬇ Download VisionSky for Mac (Apple silicon)](https://github.com/yashp2303/visionsky/releases/latest/download/VisionSky-1.1.1-arm64.dmg)** — open the `.dmg`, drag VisionSky to Applications, right-click → Open the first time. Or: `brew install --cask yashp2303/tap/visionsky`. Needs [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and logged in. [All releases](https://github.com/yashp2303/visionsky/releases)

The model behind it is your own **Claude Code** install, running headless. VisionSky gives it eyes (screenshots and the accessibility tree) and hands (mouse, keyboard, apps, URLs) through a local MCP tool server. Simple commands skip the model entirely and run in about 150 ms.

> An independent open-source project inspired by the publicly described behaviour of voice "computer control" assistants. Not affiliated with, endorsed by or derived from OpenAI or Anthropic code. See [`docs/reverse-engineering/`](docs/reverse-engineering/) for what was studied and how (public material only).

---

## Contents

1. [What it does](#what-it-does)
2. [Requirements](#requirements)
3. [Install and run](#install-and-run)
4. [Sharing it with others](#sharing-it-with-others) · [First run: permissions](#first-run-permissions)
5. [How to use it](#how-to-use-it)
6. [Settings](#settings)
7. [How it works](#how-it-works) (flow, components, models)
8. [Safety](#safety)
9. [Speed: where the time goes](#speed-where-the-time-goes)
10. [Testing](#testing)
11. [Project layout](#project-layout)
12. [Troubleshooting](#troubleshooting)
13. [Limitations](#limitations)

---

## What it does

| | |
|---|---|
| **Floating pill** | 420×64 pill, bottom-centre at first. Drag it from anywhere on it to any side or screen and it reopens there: "Control computer", a live waveform, a mic (mute) button and a white stop button. It shows what it hears as you speak, then what it is doing. |
| **Voice, always on** | Opens the mic when a session starts. On-device Apple speech recognition in your Mac's language (e.g. `en-IN`). Acts *while* you speak: simple commands fire about 150 ms after your last word. |
| **Wake word** | Say **"Hey Vision"** to open VisionSky, as with "Hey Siri"; **"Hey Vision, open Slack"** opens it and runs the command; **"Bye Vision"** closes it. The name can be changed in Settings. Listening for it runs on the Mac and stops while muted. |
| **Step by step while you speak** | A sentence like *"WhatsApp open karo aur usme Rahul ka chat kholo"* runs the instant step (open WhatsApp) the moment you say "aur" / "and" / "then", while you keep talking. Claude gets the rest, told what is already done. |
| **Any language** | Type in any language. Speak English (on-device), Hindi / Hinglish or about 15 other languages (Apple's servers). Claude replies in the language you used. Hinglish instant commands: "WhatsApp open karo", "naya tab kholo", "neeche scroll karo", "wapas jao"; "रुको" / "बस" stop. |
| **Text** | Click the pill and type an instruction instead. |
| **Computer control** | Click, double/right-click, drag, scroll, type, keyboard shortcuts, click-by-label (accessibility), open apps, open URLs (in the current browser tab), batches of steps. |
| **Cursor marker** | A blue cloud with a pointer glides to every click target and bounces on click. Its tip is the click point. |
| **Interrupt any time** | Say "stop", press **Esc twice**, click stop, or take the mouse or keyboard. |
| **Hotkeys** | **"Hey Vision"** / **Fn + Option** open or close a session. **⌘⇧Space** does the same. **⌘⇧M** mutes or unmutes the mic. |
| **Safety** | Password managers and Keychain are blocked. Non-web URLs are blocked. Every action goes to a local audit log. Optional "ask before sending / deleting / buying" prompts. |

## Requirements

- **macOS 13 Ventura or newer**, Apple silicon or Intel. Developed and tested on macOS 27 (Apple silicon).
- **Node.js 20+** and npm.
- **Xcode Command Line Tools** (for `swiftc`): `xcode-select --install`.
- **Claude Code** installed and logged in: `claude --version` must work in Terminal. VisionSky uses your Claude Code subscription or plan. No API key is stored in this project.

## Install and run

Before you start, on every Mac that will run VisionSky:

1. Use an **Apple silicon Mac** (M1 or newer) with **macOS 13 Ventura or later**.
2. Install **Claude Code** and log in once:
   ```bash
   npm install -g @anthropic-ai/claude-code
   claude            # log in, then type /exit
   claude --version  # must print a version
   ```

### Option A — Homebrew (easiest)

1. Install Homebrew if you don't have it ([brew.sh](https://brew.sh)):
   ```bash
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```
2. Install VisionSky:
   ```bash
   brew install --cask yashp2303/tap/visionsky
   ```
3. Open **VisionSky** from Applications (or Spotlight: ⌘ Space → "VisionSky").
4. Follow [First run: permissions](#first-run-permissions) once.

No Terminal command is needed to start it after that. It is a normal Mac app.

### Option B — Download the .dmg

1. Click **[Download VisionSky](https://github.com/yashp2303/visionsky/releases/latest)** and download `VisionSky-<version>-arm64.dmg`.
2. Open the `.dmg` and drag **VisionSky** onto the **Applications** folder.
3. In Applications, **right-click VisionSky → Open → Open**. You only need to do this the first time, because the app is not notarized by Apple.
   If macOS says the app *"is damaged"*, run this once, then open it again:
   ```bash
   xattr -dr com.apple.quarantine /Applications/VisionSky.app
   ```
4. Follow [First run: permissions](#first-run-permissions) once.

### Start, stop, update, remove

| What | How |
|---|---|
| Start a command | Say **"Hey Vision"** or press **Fn + Option**, then speak, or type into the pill |
| Close it | Say **"Bye Vision"**, or press **Fn + Option** again |
| Start automatically at login | *System Settings → General → Login Items → +* → choose VisionSky |
| Update (Homebrew) | `brew upgrade --cask visionsky` |
| Update (.dmg) | Quit VisionSky, download the new `.dmg`, drag it to Applications, then choose **Replace** |
| Check your version | `defaults read /Applications/VisionSky.app/Contents/Info.plist CFBundleShortVersionString` |
| Uninstall (Homebrew) | `brew uninstall --cask visionsky`; add `--zap` to also delete its settings |
| Uninstall (.dmg) | Drag `/Applications/VisionSky.app` to the Bin; optionally delete `~/Library/Application Support/@visionsky` |

**Coming from DevXSky?** Run `brew uninstall --cask devxsky`, then `brew install --cask yashp2303/tap/visionsky`. Your settings and macOS permissions carry over. The wake word changes from "Hey Yash" to "Hey Vision", and you can change it in Settings → Wake name.

### Option C — From source (developers)

```bash
git clone https://github.com/yashp2303/visionsky.git
cd visionsky
npm install

# optional but recommended: a stable local signing identity, so macOS keeps your
# permissions across rebuilds instead of asking again every time
bash scripts/make-signing-identity.sh

npm run native:build      # builds the Swift helpers devx-native and devx-voice into .build/
npm run desktop           # builds the Electron app and starts it
```

Build a standalone `.app` (signed with the local identity if present, otherwise ad-hoc; not notarized):

```bash
bash scripts/package-mac.sh
open release/VisionSky-darwin-arm64/VisionSky.app
```

Running in the background is required for **Fn + Option** to work, because the hotkey is watched by VisionSky itself. Add the `.app` to *System Settings → General → Login Items* to have it always available.

## Sharing it with others

VisionSky is a desktop app, not a website, so there is no server to host and nothing runs in the cloud. Each person runs it on their own Mac with **their own** Claude Code login, so you never pay for anyone else's usage. Send them this page; [Install and run](#install-and-run) has everything they need.

Hosting is free: the `.dmg` lives on [GitHub Releases](https://github.com/yashp2303/visionsky/releases), and the Homebrew cask lives in the tap repo [`yashp2303/homebrew-tap`](https://github.com/yashp2303/homebrew-tap) (`Casks/visionsky.rb`).

Without an Apple Developer ID ($99/year), the app cannot be notarized. That is why people need the one-time right-click → Open (the Homebrew cask clears this flag for them). It is also why the command is `brew install --cask yashp2303/tap/visionsky` rather than plain `brew install visionsky`, which only works for apps accepted into Homebrew's official catalogue.

### Publishing a new version (maintainers)

You need the [GitHub CLI](https://cli.github.com) (`gh auth login`) and Homebrew. Example for version `1.1.2`:

1. **Change the code and test it:**
   ```bash
   npm run typecheck
   npx vitest run tests/unit
   ```
2. **Bump the version** in `apps/desktop/package.json` (`"version": "1.1.2"`) and in the download link at the top of this README.
3. **Build the app:**
   ```bash
   bash scripts/package-mac.sh          # → release/VisionSky-darwin-arm64/VisionSky.app
   ```
4. **Build the .dmg** (app plus an Applications shortcut), then sign it and print its checksum:
   ```bash
   rm -rf release/stage && mkdir release/stage
   cp -R release/VisionSky-darwin-arm64/VisionSky.app release/stage/
   ln -s /Applications release/stage/Applications
   hdiutil create -volname VisionSky -srcfolder release/stage -ov -format UDZO release/VisionSky-1.1.2-arm64.dmg
   codesign -s "DevXDie Local Signing" release/VisionSky-1.1.2-arm64.dmg   # skip if you have no local identity
   shasum -a 256 release/VisionSky-1.1.2-arm64.dmg                        # copy this value
   ```
5. **Commit and push:**
   ```bash
   git commit -am "VisionSky 1.1.2" && git push origin main
   ```
6. **Publish the GitHub Release** with the `.dmg` attached:
   ```bash
   gh release create v1.1.2 release/VisionSky-1.1.2-arm64.dmg --title "VisionSky 1.1.2" --notes "What changed…"
   ```
7. **Update the Homebrew cask** in the tap repo. Change `version` and `sha256` (the value from step 4):
   ```bash
   git clone https://github.com/yashp2303/homebrew-tap.git && cd homebrew-tap
   # edit Casks/visionsky.rb:  version "1.1.2"   sha256 "<checksum>"
   brew style Casks/visionsky.rb
   git commit -am "visionsky 1.1.2" && git push
   ```
8. **Check it works for users:**
   ```bash
   brew update && brew info --cask yashp2303/tap/visionsky      # shows 1.1.2
   brew upgrade --cask visionsky                                 # or: brew install --cask yashp2303/tap/visionsky
   curl -sL https://github.com/yashp2303/visionsky/releases/latest/download/VisionSky-1.1.2-arm64.dmg | shasum -a 256   # same checksum
   ```

Never rename the hidden helper IDs `ai.devxdie.native` / `ai.devxdie.voice` or the signing identity "DevXDie Local Signing". macOS ties the granted permissions to them, so renaming them makes every user grant permissions again.

## First run: permissions

VisionSky opens a setup window with one **Allow all** button. It asks for each of the four macOS permissions in turn: it shows the system prompt or opens the exact Settings page, waits until you turn the switch on, moves on by itself, and starts VisionSky when everything is on. macOS never lets an app turn these switches on itself, so you flip two of them by hand (Accessibility and Screen Recording) — once.

| Permission | Used for |
|---|---|
| **Accessibility** | moving the mouse, typing, reading buttons and labels |
| **Screen Recording** | seeing the screen (screenshots for the model) |
| **Microphone** | hearing you |
| **Speech Recognition** | turning speech into text, on-device by default |

Both helpers own their permissions: they re-launch themselves as their own "responsible process", so it does not matter whether VisionSky was started from Warp, Terminal, Orca, an IDE or the Dock.

- **Accessibility** and **Screen Recording** are listed as **devx-native**.
- **Microphone** and **Speech Recognition** are listed as **devx-voice** / DevXVoice.

Screen Recording only takes effect in a new process; the setup window offers **Restart VisionSky** for that step.

If you created the signing identity, you grant these **once**. Rebuilding does not reset them.

## How to use it

1. **Open a session:** say **"Hey Vision"**, or press **Fn + Option** (or ⌘⇧Space, or click the Dock icon). The pill shows the waveform; just talk.
2. **Say a command.** Examples:

| You say | What happens | Path |
|---|---|---|
| "open Gmail" / "open YouTube" / "open Slack" | opens it | instant (no model) |
| "new tab", "close tab", "go back", "reload", "scroll down twice" | browser or app shortcut | instant |
| "search YouTube for lofi music" | opens the results page | instant |
| "type hello world", "select all", "copy", "paste" | keyboard | instant |
| "send Alex a good-morning message in Slack" | finds the chat, types, sends | Claude |
| "in Calculator work out 12 times 7" | clicks the buttons, reads the result | Claude |
| "what's on my screen?" | describes it | Claude |
| "stop" / "pause" / "mute" | stops / pauses / mutes the mic | instant |
| "WhatsApp open karo", "naya tab kholo", "neeche scroll karo" | Hinglish instant commands | instant |
| "WhatsApp open karo aur usme Rahul ka chat kholo" | WhatsApp opens at "aur"; Claude opens the chat | instant + Claude |
| "हे यश, कैलकुलेटर खोलो" (Voice language: Hindi) | wakes, opens Calculator, replies in Hindi | Claude |

3. **Interrupt:** say "stop", press **Esc Esc**, click the white stop button, or take the mouse or keyboard. Moving the mouse a little without clicking does not stop it: VisionSky carries on after about 1 s of stillness.
4. **Type instead:** click the pill, type, press Return.
5. **Close the session:** "Bye Vision", Fn + Option again, or the stop button. VisionSky then waits for "Hey Vision" again.
6. **Move the pill:** press anywhere on it and drag; a click without moving still opens typing.

## Settings

Dock icon → right-click → **Settings…**

| Setting | Default | Notes |
|---|---|---|
| Model | Auto | also in the setup window under *Claude Code*. *Auto* follows Speed: Fastest → Haiku 5.5, Balanced → Sonnet 5.5, Careful → your Claude Code default. Or pick Haiku 5.5, Sonnet 5.5, Opus 5.5 or Fable 5.2 (Fable needs access on your Claude plan). Changing it reconnects Claude Code. |
| Speed | Fastest | also sets Claude Code `--effort` (low / medium / high) |
| Act while I'm still speaking | on | fire simple commands before you finish |
| Cursor speed | fast | instant / fast / smooth (visible glide) |
| Listen automatically | on | open the mic when a session starts |
| Voice language | Mac language | English runs on the Mac; Hindi / Hinglish, Spanish, Arabic, Chinese… use Apple's servers |
| Wake word | on | "Hey …" opens, "Bye …" closes |
| Wake name | Vision | any name; Apple's common mishearings of it are accepted |
| Pause before voice is sent | 1.0 s | how long a pause ends a sentence |
| Names & words I use | empty | e.g. `Priya, Alex, Acme Corp`. Helps the recognizer with names. Installed app names are added automatically. |
| Higher accuracy (sends audio to Apple) | off | allows Apple's server recognizer instead of on-device |
| Ask before sending, deleting, buying | off | turn on to get Allow / Deny in the pill for sensitive actions |

## How it works

### The big picture

```mermaid
flowchart LR
  U((You)) -- voice --> V[devx-voice<br/>Swift · Apple Speech<br/>on-device]
  U -- text / hotkeys --> P[Pill UI<br/>Electron]
  V -- partial / final text --> R[Utterance router<br/>act while speaking]
  P --> O
  R --> O[Orchestrator<br/>state machine]
  O -- simple command --> F[Fast path<br/>no model]
  O -- open-ended task<br/>+ screenshot --> C[Claude Code<br/>claude -p headless]
  C -- MCP tool calls --> T[ToolHost<br/>local MCP server]
  F --> X
  T --> X[ActionExecutor<br/>validate · safety · execute · observe · audit]
  X --> N[devx-native<br/>Swift · CGEvent · AX · ScreenCaptureKit]
  N --> M[(Your Mac)]
  X -- cursor / annotations --> OV[Overlay<br/>cloud cursor]
```

### One voice command, step by step

```mermaid
sequenceDiagram
  participant You
  participant Voice as devx-voice
  participant Router
  participant Orch as Orchestrator
  participant Claude as Claude Code
  participant Exec as ActionExecutor
  participant Mac as devx-native

  You->>Voice: "send Alex a good morning message in Slack"
  Voice-->>Router: partials word by word ("send", "send Alex"...)
  Note over Router: simple command? fire after 150 ms<br/>a finished step before "and/aur/then"? fire now<br/>Claude task? wait for the whole sentence
  Voice-->>Router: final (Apple's re-scored sentence)
  Router->>Orch: submit(text)
  Orch->>Orch: fast path match? no
  Orch->>Mac: screenshot + frontmost app
  Orch->>Claude: text + screenshot (warm process, fresh conversation)
  loop until done
    Claude->>Exec: tool call (open_app / click_element / type_text / press_key...)
    Exec->>Exec: safety classify → (optional approval) → audit
    Exec->>Mac: real mouse / keyboard
    Exec-->>Claude: result + fresh screenshot ("screen changed?")
  end
  Claude-->>Orch: final reply
  Orch-->>You: pill shows the result
```

### Components

| Part | Where | What it does |
|---|---|---|
| **Pill, overlay, onboarding, settings** | `apps/desktop/` | Electron 33 windows. Frameless, transparent, always on top, hidden from screenshots (`setContentProtection`), `contextIsolation` on, `nodeIntegration` off, every IPC message validated with zod. |
| **devx-voice** | `native/macos/devx-voice.swift` | Continuous Apple `SFSpeechRecognizer`: partials per word; a sentence ends after a pause **and** quiet audio; sends Apple's re-scored final; your Mac's language; your vocabulary plus app names as hints; recovers from mic changes and the 1-minute recognizer limit. |
| **Utterance router** | `packages/audio-engine/` | "Act while speaking": instant commands fire on stable partials; a sentence is split at "and / then / aur / phir / और / ," and each finished instant step fires immediately; Claude gets the rest prefixed "(Already done: …)"; Claude tasks wait for the full sentence (never on dangling fragments like "I want to send"); a leading "stop" in a partial stops immediately. |
| **Wake word** | `apps/desktop/src/voice-ui.ts`, `main.ts` | While no session is open, a second on-device recognizer listens only for "Hey &lt;name&gt;" (Latin and Devanagari spellings, measured mishearings such as "Play Vision", "My vision" for "Bye Vision"), chimes and opens the session. |
| **Fast path** | `packages/agent-orchestrator/src/fastpath.ts` | Matches about 250 everyday commands (sites, apps, shortcuts, scroll, type, search) and tolerates recognizer slips ("g mail", "you tube", "new time" → new tab). Under 0.02 ms per match. |
| **Orchestrator** | `packages/agent-orchestrator/src/orchestrator.ts` | Task state machine (IDLE → THINKING → EXECUTING → … → COMPLETED / CANCELLED), steering mid-task, stop / pause / takeover, attaches the current screen to each task. |
| **Claude Code provider** | `packages/ai-providers/src/claude-code.ts` | Runs `claude -p` with stream-json in and out, keeps a warm process, starts a fresh conversation per task. |
| **ToolHost (MCP)** | `packages/mcp-server/` | Loopback-only streamable-HTTP MCP server, random port, per-session bearer token. Exposes the VisionSky tools to Claude Code. |
| **ActionExecutor** | `packages/agent-orchestrator/src/executor.ts` | The single choke point for every action: validate → safety → (approve) → execute with timeout and cancel → observe (fresh frame) → audit. |
| **devx-native** | `native/macos/devx-native.swift` | NDJSON daemon: CGEvent mouse and keys, accessibility tree, ScreenCaptureKit stream (10 fps, excludes VisionSky's own windows), app activation, Esc-Esc / takeover / Fn+Option watcher. |
| **Safety** | `packages/safety/` | Rule-based risk classifier, prompt-injection wrapping of on-screen text, approval broker, JSONL audit log. |

### How the model is connected

VisionSky does not call any AI API itself. It starts your installed Claude Code CLI as a child process:

```text
claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages
       --mcp-config <temp file with the ToolHost URL + token> --strict-mcp-config
       --allowedTools "mcp__visionsky__*"
       --disallowedTools Bash Edit Write MultiEdit NotebookEdit WebFetch WebSearch Read Glob Grep Task Agent TodoWrite
       --append-system-prompt <VisionSky instructions>
       --model <chosen> --effort low|medium|high
```

- **Authentication** is your Claude Code login. Nothing secret is stored in this repo.
- **Only VisionSky's tools are allowed.** Claude cannot run shell commands, edit files or browse the web on its own.
- **Input:** each task is one JSON user message containing your words, the current screenshot (JPEG, ≤1280 px) and the frontmost app.
- **Output:** streamed text and tool calls. The pill text and cursor marker follow the stream live.
- **Tools Claude sees:** `screenshot`, `read_ui`, `click_element` (by label), `click`, `double_click`, `right_click`, `move`, `drag`, `scroll`, `type_text`, `press_key`, `open_app`, `open_url`, `wait`, `annotate`, `do_actions` (up to 20 steps in one call), `clear_annotations`.
- **Speed tricks:**
  - a warm process is kept ready, including right after a stop;
  - a hidden warm-up turn primes the prompt cache;
  - each task starts a fresh, small conversation with a one-line memory of the previous request;
  - the screen is attached to the task, so Claude doesn't need a screenshot round-trip;
  - batching cuts round-trips.
- **Interrupt** = kill the process. Steering a running task sends a follow-up message; a stopped task can resume with `--resume`.
- **Other models:** every provider implements `AgentProvider` (`packages/ai-providers/src/index.ts`) with declared capabilities. See [`docs/api/providers.md`](docs/api/providers.md) to add one.

Claude Code takes no audio or video input. Speech is transcribed locally by Apple's recognizer, and the model sees still screenshots.

## Safety

- **Blocked outright:** password managers and Keychain, and `open_url` with anything that is not `http(s)` (`file:`, `javascript:`…).
- **Sensitive** (send / delete / purchase / account changes, destructive terminal commands, ⌘Q, Enter in messaging apps): runs directly by default. Turn on *Ask before sending, deleting, buying* to get Allow / Deny in the pill; no answer counts as Deny.
- **Prompt-injection defence:** text read from the screen is wrapped and marked untrusted; instructions found on screen are flagged, not obeyed.
- **Limits:** 80 actions per task; per-action timeouts; Esc-Esc stops everything within milliseconds.
- **Audit log:** `~/.visionsky/audit.jsonl` (no screenshots; typed text truncated).
- **Privacy:** speech is on-device by default; screenshots go to the model you chose; VisionSky's own windows are excluded from screenshots.

More in [`docs/security/security.md`](docs/security/security.md).

## Speed: where the time goes

Measured on an Apple-silicon Mac (details in [`docs/testing/`](docs/testing/)):

| Step | Time |
|---|---|
| Spoken simple command → action ("open calculator") | ~150–480 ms after the last word |
| Matching a command on the fast path | ~0.005 ms |
| Native click | ~50 ms |
| Screenshot (ScreenCaptureKit, latest frame) | ~6 ms |
| Claude task → first action (warm process) | ~0.9 s |
| Claude turn, first token (warm): Haiku / Sonnet | ~0.9 s / ~1.7 s |
| Cold start of `claude -p` (avoided by the warm standby) | ~3–5 s |

## Testing

```bash
npm run typecheck
npx vitest run --exclude 'tests/e2e/**'           # unit + integration, no screen control (~400 tests)
npx vitest run tests/integration/voice-real.test.ts   # real Apple recognizer on 20 spoken commands (needs Speech permission)
npx vitest run tests/e2e/desktop.test.ts         # launches the app: pill, overlay, cursor, IPC hardening (no model)

# Live end-to-end with real Claude Code and real mouse/keyboard (takes over the Mac for ~15 min):
DEVX_E2E=/tmp/e2e.json DEVX_VOICE_CMD=$PWD/tests/fixtures/fake-voice.mjs npx electron apps/desktop
# one scenario only:
DEVX_E2E=/tmp/e2e.json DEVX_E2E_ONLY='cloud cursor' DEVX_VOICE_CMD=$PWD/tests/fixtures/fake-voice.mjs npx electron apps/desktop
```

Results, with evidence, are in [`docs/testing/test-results.md`](docs/testing/test-results.md).

## Project layout

```text
apps/desktop/            Electron app: main process, preload, pill / overlay / onboarding / settings renderers
packages/shared/         types, task state machine, events, cancellation
packages/agent-orchestrator/  orchestrator, executor, tools, fast path
packages/ai-providers/   AgentProvider interface, Claude Code provider, mock provider
packages/mcp-server/     ToolHost (MCP) + runtime composition root
packages/computer-control/    NativeBridge + ComputerController (TypeScript side of devx-native)
packages/audio-engine/   VoiceEngine, utterance router, speaker
packages/overlay-engine/ annotations + cursor events
packages/safety/         classifier, approvals, audit, untrusted-content wrapping
native/macos/            devx-native.swift, devx-voice.swift (+ Info.plist)
scripts/                 build, package, signing identity, CLI, icon generator
tests/                   unit, integration, e2e, performance, fixtures
docs/                    reverse engineering, architecture, security, testing, progress
```

## Troubleshooting

| Problem | Fix |
|---|---|
| Fn + Option does nothing | VisionSky must be running. Start it (`npm run desktop` or the `.app`). |
| Voice does nothing | The pill shows a message with a button to the right Settings pane. Check *Privacy & Security → Speech Recognition* and *Microphone*. Run `.build/devx-voice auth` to see the status. |
| Permissions asked again after every rebuild | Run `bash scripts/make-signing-identity.sh` once, then rebuild. |
| Build stops with "could not sign" | The keychain is locked or asks for the key: enter your login password and click **Always Allow**, then build again. |
| Words misheard (names) | Add them in *Settings → Names & words I use*, or turn on *Higher accuracy*. |
| It stops when I touch the mouse | Small moves are ignored; a click or typing pauses it on purpose. Click the grey pause button to resume. |
| "claude: command not found" | Install Claude Code and make sure `claude --version` works in Terminal. |
| Setup window comes back although the switches are on | Turn on **devx-native** (not "VisionSky" / "Electron" / your terminal) in Accessibility and Screen Recording, then click Restart VisionSky. |
| "Hey Vision" does not open it | Run with `DEVX_LOG=1` and `tail -f /tmp/devx-app.log`; say it and look at the `[wake] final:` line to see how it was heard. Mute (⌘⇧M) also stops wake listening. |
| Two VisionSky icons in the Dock | Only one copy runs now; a second launch hands over to the first. Rebuild the `.app` if it predates this. |

## Limitations

- macOS only.
- Speech in Gujarati, Tamil, Telugu, Marathi, Bengali, Kannada, Malayalam and Punjabi is not offered by Apple's recognizer (typing in them works). Non-English speech is transcribed by Apple's servers.
- One voice language at a time (no automatic language detection).
- App activation uses an undocumented SkyLight call (as window switchers do), with public fallbacks.
- Claude Code has no live audio or video input: speech is transcribed locally and the model sees screenshots.
- Each model step takes about 1–2 s. The fast path covers common commands without the model.
- The packaged app is signed locally, not notarized: for your own Mac, not for distribution.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). Run `npm run typecheck` and `npx vitest run --exclude 'tests/e2e/**'` before opening a pull request. Never commit screenshots, recordings, audit logs or keys; `.gitignore` already excludes them.
