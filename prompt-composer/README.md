<h1 align="center">Prompt Composer</h1>

<p align="center">
  <b>Compose prompts for your coding agents in a Herdr side panel.</b><br>
  Speak or type, attach screenshots, rewrite into a clean prompt, send to any terminal.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/macOS-26%2B-black?logo=apple" alt="macOS 26+">
  <img src="https://img.shields.io/badge/herdr--app-0.1.20-blue" alt="herdr-app 0.1.20">
  <img src="https://img.shields.io/badge/speech-on--device-brightgreen" alt="on-device speech">
  <img src="https://img.shields.io/badge/license-MIT-lightgrey" alt="MIT">
</p>

<p align="center">
  <img src="preview.png" alt="Prompt Composer panel" width="800">
</p>

## Features

- **No speech model to install** — dictation uses the SpeechAnalyzer built into macOS: no Whisper model, ffmpeg or Python packages. Audio never leaves your Mac.
- **Compose, then send** — edit the text and attach screenshots (panel button or a global [Raycast hotkey](extras/raycast/prompt-composer-screenshot.sh)) before anything reaches the agent.
- **Prompt rewrite** — optional, via the Claude Code or Codex CLI: fixes misheard dev terms (*comet* → *commit*), punctuation and fillers, with your own glossary and the terminal screen as context.
- **Any target** — pick any terminal in any space, not only the focused one.

## Contents

[Quick start](#quick-start) · [Requirements](#requirements) · [Configuration](#configuration) · [How it works](#how-it-works) · [Privacy](#privacy) · [Troubleshooting](#troubleshooting) · [Files](#files)

---

## Quick start

### 1. Install

Paste into your Herdr agent:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/yustrek/herdr-mods/tree/main/prompt-composer
```

On first install the panel docks on the right. The command palette's **Prompt Composer**
entry opens it as a floating overlay instead.

### 2. Record

Press **Record**. The first press compiles the speech helper into
`~/.cache/prompt-composer/VoiceInput.app` (about 30 s). Allow **VoiceInput** to use the
microphone when macOS asks.

### 3. Send

Press **Stop**. The transcript lands in the text box, rewritten into a prompt
if a rewrite CLI is found; **Undo** restores the raw text. Press **Send**, or
⌘Enter / Shift+Enter in the text box.

> [!NOTE]
> The first use of each language downloads Apple's speech model. After that,
> recognition runs offline.

---

## Requirements

| Component                | Tested version  | Required |
| :----------------------- | :-------------- | :------: |
| macOS                    | 26+             |    ✓     |
| Herdr app / herdr-core   | 0.1.20 / 0.1.23 |    ✓     |
| Xcode Command Line Tools | for macOS 26+   |    ✓     |
| Claude Code CLI          | 2.1.336         |    –     |
| Codex CLI                | 0.172.0         |    –     |

- **Command Line Tools** provide `swiftc` (builds the speech helper) and `/usr/bin/python3`. Install with `xcode-select --install`.
- **Claude Code / Codex CLI** must be signed in. Without either, the rewrite controls are hidden; recording and sending still work.
- Tested on macOS 27, Apple Silicon.

---

## Configuration

### Panel menu

Toggled from the **⋯** menu; stored as flag files in `~/.cache/prompt-composer/`.

| Option                             | Default |
| :--------------------------------- | :-----: |
| Rewrite after recording            |   on    |
| Include terminal screen in rewrite |   off   |

- **Rewrite after recording** — rewrites each finished recording into a prompt.
- **Include terminal screen in rewrite** — sends the target terminal's last 40 lines as context.

### Constants

At the top of `mods/prompt-composer/main.js`:

```js
const LOCALE = "en-US";       // Apple locale id: "zh-TW", "ja-JP", ...
const REFINER = "auto";       // "auto" | "claude" | "codex"
const CODEX_MODEL = "";       // empty = Codex default model
const MAX_SECONDS = 300;      // longest recording
const MOD = `${appHome()}/mods/prompt-composer`;  // the mod's own folder
```

- `LOCALE` — the rewrite replies in Chinese for `zh-*`, English otherwise. Tested: `en-US`, `zh-TW`.
- `REFINER` — `auto` picks `claude` if installed, else `codex`.
- `MOD` — Herdr gives a mod no way to find its own folder. Installed under another name, change this and the `svg("mods/prompt-composer/…")` icon paths.

### Layout props

To change settings without editing `main.js` (so updates are a plain copy), set
them on the Prompt Composer block in your own layout. Every key is optional:

```json
"content": {
  "mod": "prompt-composer",
  "props": {
    "locale": "zh-TW",
    "refiner": "claude",
    "codexModel": "",
    "maxSeconds": 300,
    "colors": { "accent": "#f26f21", "header": "#c2b49d", "titleFont": "Yuanti TC" }
  }
}
```

- `colors` overrides any theme color the panel uses, plus its own roles: `field`, `fieldText`, `fieldBorder`, `header`, `title`, and `titleFont`.

### Shared state

For other mods, such as a dock button:

| Key | Direction | Value |
| :-- | :-------- | :---- |
| `prompt-composer.recording` | Prompt Composer writes | `true` while recording |
| `prompt-composer.attach` | other mods write | a list of `{ "path", "name" }` PNGs to attach; Prompt Composer takes them and clears the list |

A hidden layout block does not run, so a mod that watches `~/.cache/prompt-composer/shots/`
can hand new screenshots over through `prompt-composer.attach` and show the block.

### Rewrite engines

| Engine      | Runs                      | Latency |
| :---------- | :------------------------ | ------: |
| Claude Code | `claude -p --model haiku` |    ~2 s |
| Codex       | `codex exec -s read-only` |    ~6 s |

Both run isolated from your setup: Claude Code skips `settings.json`, tools and MCP;
Codex skips `~/.codex/config.toml` (plugins, MCP, hooks).

### Glossary

Your own names and product terms go in `~/.config/prompt-composer/glossary.txt`,
one per line, optionally with the ways they get misheard:

```text
Kubernetes ← cooper netties, cube nettis
Herdr ← herder, hurdle
my-service
```

> [!TIP]
> For better recognition, in order of impact: set `LOCALE` to the language you
> speak, keep **Rewrite after recording** on, add a glossary, and turn on
> **Include terminal screen** so on-screen file names guide the fix.

### Rewrite log (opt-in)

To review how rewrites turn out, create `~/.config/prompt-composer/refine-log.on`.
Each **Rewrite as prompt**, **Clean up** and rewrite after recording then appends one
JSON line to `~/.cache/prompt-composer/refine-log.jsonl`: time, mode, engine, model,
locale, the terminal screen sent as context, your text, the result (or the error) and
how long the CLI took. It stays on your machine; delete the `.on` file to stop.

```sh
touch ~/.config/prompt-composer/refine-log.on
```

While the log is on, each rewrite also gets feedback lines under the same id:
**👍 / 👎** buttons appear next to Undo after a rewrite, pressing **Undo** logs
`undo`, and **Send** logs the text you actually sent, after any hand edits. Comparing
that sent text with the rewrite shows what you wanted instead.

### Personal layer

`~/.config/prompt-composer/personal.md`, if present, is appended to the rewrite's
system prompt: your own rules and a few examples (raw text → what you want), which
win over the general rules. `<!-- comments -->` in it are not sent. Keep it short
(5–8 examples at most): the whole file goes with every rewrite.

```markdown
## Rules
- Keep English sentences in English.

## Examples
Raw: commit 一下然後 push 不要 force
Want: commit 後 push，不要 force push。
```

---

## How it works

```mermaid
flowchart LR
    mic([Mic]) --> va[VoiceInput.app<br/>SpeechAnalyzer]
    va -- "live / final transcript files" --> panel[Prompt Composer panel<br/>main.js]
    panel -- optional --> refine[refine.py] --> cli[claude / codex]
    cli --> panel
    panel -- "hc send" --> term([Agent terminal])
```

- `VoiceInput.app` runs with `--id <id> --locale <LOCALE> --max 300 --dir ~/.cache/prompt-composer`, writes `<id>.live.txt`, `<id>.final.txt` and `<id>.status`, and stops when `<id>.stop` appears.
- Screenshots are sent as extra lines: `[Screenshot] <absolute path>`.
- Full design: [RECIPE.md](RECIPE.md).

---

## Privacy

| Data                       | Leaves your Mac     |
| :------------------------- | :------------------ |
| Audio                      | Never               |
| Transcript + glossary      | Only when rewriting |
| Terminal screen (40 lines) | Only when enabled   |
| Screenshots                | Never               |

- Rewrites go to Anthropic (`claude`) or OpenAI (`codex`).
- Screenshots stay in `~/.cache/prompt-composer/` and are deleted after 7 days. Messages and transcripts are not saved.

> [!IMPORTANT]
> Turn **Rewrite after recording** off to keep everything local unless you
> rewrite by hand.

---

## Troubleshooting

<details>
<summary><b>Record asks to install tools, or the helper build fails</b></summary>

- No Command Line Tools: run `xcode-select --install`.
- Tools older than macOS 26 lack SpeechAnalyzer: update them in Software Update.
</details>

<details>
<summary><b>Microphone denied</b></summary>

The permission belongs to **VoiceInput**, not Herdr. Allow it in
System Settings › Privacy & Security › Microphone. Rebuilding the helper may ask again.
</details>

<details>
<summary><b>Screenshot fails, or the hotkey captures only the Herdr window</b></summary>

Allow Screen Recording in System Settings › Privacy & Security ›
Screen & System Audio Recording: **Herdr** for the panel button (restart Herdr
after), **Raycast** for the hotkey.
</details>

<details>
<summary><b>Rewrite controls are missing</b></summary>

`claude` / `codex` is not on PATH. Prompt Composer reads PATH from `$SHELL -lic`
(zsh, bash, fish) and falls back to a default PATH if that takes over 15 s.
</details>

<details>
<summary><b>Rewrite fails with a custom provider</b></summary>

- **Claude Code**: an `apiKeyHelper`, Bedrock or Vertex set up in `settings.json` is not used. Use a normal `claude` login.
- **Codex**: a provider or API key in `~/.codex/config.toml` is not used. Use a ChatGPT login.
</details>

---

## Files

```text
prompt-composer/
├── mods/prompt-composer/
│   ├── main.js                # the panel
│   ├── mod.json               # place: right, size: 320, palette entry
│   ├── refine.py              # rewrite via claude / codex, built-in glossary
│   ├── helper/
│   │   ├── VoiceInput.swift   # SpeechAnalyzer, on device
│   │   ├── Info.plist         # microphone usage text
│   │   └── build.sh           # swiftc + ad-hoc codesign
│   └── *.svg
├── extras/raycast/prompt-composer-screenshot.sh
├── RECIPE.md                  # rebuild brief for agents
└── preview.png
```

## License

[MIT](../LICENSE)
