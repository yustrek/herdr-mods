<h1 align="center">Prompt Composer</h1>

<p align="center">
  <b>Recipe: the brief an agent rebuilds this mod from.</b><br>
  For installing and using it, see the <a href="README.md">README</a>.
</p>

A side panel for talking to your coding agents. Type, or press Record and speak:
the speech is transcribed on your Mac and, if the Claude Code or Codex CLI is
installed, rewritten into a clean prompt. Attach screenshots, pick which agent
terminal gets it, and press Send.

<p align="center">
  <img src="preview.png" alt="Prompt Composer" width="640">
</p>

| Property | Value |
| :------- | :---- |
| Placement | `place: "right"`, `size: 320`, `focusable: true` |
| Palette | "Prompt Composer" → `mod.open {name: "prompt-composer"}` |
| Runs programs | yes: `exec` and `hc` (see [Built from](#built-from)) |
| Network | only the rewrite CLI (`claude` / `codex`) and Apple's one-time speech model download |
| Files outside its folder | `~/.cache/prompt-composer/`, `appHome()/prompt-composer-thumbs/`, `~/.config/prompt-composer/glossary.txt` |
| Tested with | herdr-app 0.1.20, hc 0.1.23, macOS 27 (Apple Silicon) |

[What you see](#what-you-see) · [How it behaves](#how-it-behaves) · [Built from](#built-from) · [Watch out](#watch-out) · [Done when](#done-when)

---

## What you see

One column, 320px wide, docked on the right (`place: "right"`), on the theme's
`chrome` background with 10px rounded corners. Top to bottom:

### 1. Title band

- `theme().chrome` fill, a 2px `accent` bottom border, 12px by 9px padding.
- **Left:** a 16px send icon (`send.svg`, `accent` color) and "Prompt Composer" in 15px bold.
- **Right:** an 8px status dot and a 12px `muted` status line.

| Status line | Dot |
| :---------- | :-- |
| Ready | `idle` |
| Building speech helper… · Starting… · Finishing… 1.2s · Haiku rewriting… 3.4s · Sending… · Taking screenshot… | `working` |
| Recording | `blocked` |

The dot pulses (opacity 0.3 to 1, 1.2 s) while recording, rewriting or sending.

### 2. Send to (target)

- An 11px `dim` label, then one row with a 1px border (`accent` when a target is set).
- The row holds the program icon (16px), the session name (12px semibold) over
  "space › tab · ⎇ branch" (10.5px `dim`), the agent status, and a chevron.
- Clicking it opens the **picker** under it.

### 3. Body

- A text area: 2 rows, grows to 8, then scrolls; 12px; field fill `surface`,
  border `input`, placeholder "Type a message, or record / screenshot".
- While recording, the live transcript shows under it in `muted`.
- Attached screenshots follow: a "N screenshots · Remove all" line, then 106px
  cards, each a 96x60 thumbnail, the capture time (HH:MM:SS) and an 18px ×
  button in the top right corner.

### 4. Actions

Buttons are 28px high with 7px corners and 12px text.

- **Row 1**, two equal halves: Record (outlined, with an 8px `blocked` dot;
  reads Stop while recording, dot pulsing) and Screenshot.
- **Row 2**: ⋯ (toggles the menu), Undo (only right after a rewrite), and one
  wide main button:
  - Send (solid `solid` / `solid_foreground`), or
  - when nothing is composed and the target agent is idle with a suggested
    next prompt, an outlined "Send suggestion: &lt;suggestion&gt;".
- **The ⋯ menu**: Rewrite as prompt, Clean up, Copy, Clear, and two checkboxes:
  Rewrite after recording (on by default) and Include terminal screen in
  rewrite (off by default). Without a rewrite CLI the two rewrite buttons and
  the checkboxes are hidden, and one `dim` line says "No claude or codex CLI
  found: rewrite and clean up are off". It checks again every 10 s and when
  the ⋯ menu opens, until one is found.
- **Under the buttons**: a status message (11.5px `dim`) and, after a rewrite,
  a timing line such as "⏱ Recording to prompt 2.3 s · Haiku 5.5".

---

## How it behaves

### Target

- Follows focus. Focusing another terminal selects it; a pick in the picker
  holds until focus moves to another terminal.
- The picker lists every terminal pane in sidebar order, grouped by space. The
  current space is open and tagged "current"; the others are folded (click a
  space to unfold), each with a count.
- From 8 terminals on, a search box filters to one flat list.

| Agent status | At the row's end |
| :----------- | :--------------- |
| `working` | pulsing dot |
| `blocked` | red "needs you" tag |
| `done` | green dot |
| idle, or not an agent | nothing |

### Record

1. The first press builds the speech helper (see Watch out), then starts it.
   macOS asks once for the microphone.
2. Text appears live. Stop (or 300 s) ends it.
3. The transcript is appended to the text area.
4. With Rewrite after recording on and a rewrite CLI present, the whole text
   area is rewritten into a prompt; Undo brings back the raw text.

### Rewrite as prompt / Clean up

- Both send the text to the rewrite CLI with a fixed system prompt.
- `REFINER` at the top of `main.js` picks the CLI:
  - `"auto"` (default): `claude -p --model haiku` if installed, else
    `codex exec` with Codex's default model, or `CODEX_MODEL`.
  - `"claude"` or `"codex"`.
- The status line reads "Haiku rewriting…" or "Codex rewriting…".
- **Clean up** fixes misheard terms, punctuation and fillers. **Rewrite as
  prompt** also turns it into a concise instruction.
- Output is Chinese for a `zh-*` locale, English otherwise.
- With Include terminal screen in rewrite on, the target terminal's last 40
  lines go along as context (read with Herdr's `hc()` and passed to
  `refine.py` as `--screen-file`).

### Screenshot

- macOS interactive capture: drag a region, Space for a window, Esc cancels.
- A thumbnail card appears; clicking it opens the full image.
- PNGs dropped into `~/.cache/prompt-composer/shots/` from outside Herdr are attached too.

### Send

- Send button, or ⌘Enter / Shift+Enter in the text box (Enter adds a line).
  The textarea's `submit` fires on every Enter; it sends only when the event's
  `secondary` (⌘) or `shift` is set.
- Focuses the target and sends the text with `hc send`. Each screenshot is
  added as a line `[Screenshot] <absolute path>`.
- The text area clears. On failure the text and screenshots come back and the
  message says why.
- **Send suggestion** sends the agent's own suggested next prompt as is.

### Settings

Persist as flag files in `~/.cache/prompt-composer/`: `auto-refine.off`, `screen-context.on`.

A layout block's `props` override the constants per block: `locale`, `refiner`,
`codexModel`, `maxSeconds`, and `colors` (merged over the palette: theme colors,
`field`, `fieldText`, `fieldBorder`, `header`, `title`, plus `titleFont` for the
title band). Missing keys keep the defaults.

### Shared state

- `prompt-composer.recording`: set `true` while starting or recording, `false`
  otherwise and on close.
- `prompt-composer.attach`: other mods put `[{ path, name }]` PNGs here. Every
  500 ms Prompt Composer takes the list, clears it, makes thumbnails and
  attaches the files it does not already have. A hidden block does not run,
  so this is how a dock button hands over screenshots taken while the panel
  is hidden.

---

## Built from

```text
mods/prompt-composer/
├── mod.json
├── main.js
├── refine.py
├── helper/
│   ├── VoiceInput.swift
│   ├── Info.plist
│   └── build.sh
├── send.svg
├── chevron-down.svg
├── chevron-right.svg
└── folder.svg
```

### `mod.json`

`place: "right"`, `size: 320`, `focusable: true`, and a palette entry
"Prompt Composer" running `mod.open {name: "prompt-composer"}`.

### `main.js`

One View.

- **`herdr` functions:** `exec`, `hc`, `run` (`pane.focus`), `theme`, `home`, `props`, `shared`, `setShared`,
  `appHome`, `checking`, `readTextFile`, `watchFolder`, `spaces`, `panes`,
  `focused`, `nextCommand`, `window`.
- **`gpui-base`:** `v_flex`, `h_flex`, `TextareaState` / `Textarea`,
  `InputState` / `Input`.
- **Timers:** `cx.timer.every` (500 ms status, 2 s suggestion).

### `helper/`

- `VoiceInput.swift`: Apple SpeechAnalyzer with `SpeechTranscriber`, on device.
- `Info.plist`: microphone usage text.
- `build.sh`: `swiftc -O`, ad-hoc `codesign`, into `~/.cache/prompt-composer/VoiceInput.app`.

The mod runs the app with:

```sh
open -n -a ~/.cache/prompt-composer/VoiceInput.app --args \
  --id <id> --max 300 --locale <LOCALE> --dir ~/.cache/prompt-composer
```

They talk through files in that folder:

| File | Written by | Content |
| :--- | :--------- | :------ |
| `<id>.live.txt` | helper | live transcript |
| `<id>.final.txt` | helper | final transcript |
| `<id>.status` | helper | starting, downloading model, recording, finishing, done, error: … |
| `<id>.stop` | mod | created to end the recording |

### `refine.py`

Reads stdin, prints the rewrite; system `python3`, no packages. Both engines
run from `~/.cache/prompt-composer`, outside any repo.

```sh
# --engine claude: tools, MCP, slash commands, sessions and setting sources off
claude -p --model haiku --output-format json ...

# --engine codex: reply read back from <file>
codex exec --ignore-user-config --ignore-rules --skip-git-repo-check \
  --ephemeral -s read-only -o <file>
```

It has a built-in glossary of misheard dev terms, plus an optional
`~/.config/prompt-composer/glossary.txt`.

### Programs and art

- **Programs run:** `swiftc`, `codesign`, `open`, `screencapture`, `sips`,
  `pbcopy`, `python3`, `claude` or `codex`, `hc`, the user's `$SHELL` (for PATH).
- **Art:** `send.svg`, `chevron-down.svg`, `chevron-right.svg`, `folder.svg`.

---

## Watch out

- **The mod's own folder is hard-coded.** `MOD = appHome()/mods/prompt-composer` (Herdr
  gives a mod no way to find its folder). Installed under another name, change
  `MOD` in `main.js` and the `svg("mods/prompt-composer/…")` paths.
- **The first recording builds the helper.** About 30 s without a Swift module
  cache, about 1 s with one; the `exec` timeout is raised to 600 s.
  - It needs the Xcode Command Line Tools. Without them `build.sh` exits 3 and
    the panel says to run `xcode-select --install`.
  - Tools older than macOS 26 lack SpeechAnalyzer: `swiftc` fails, `build.sh`
    exits 4 and says to update them.
  - `herdr-app check` kills child processes when it ends, so the build only
    runs in the app (`!checking()`).
- **The microphone permission belongs to VoiceInput.app** (bundle id
  `local.herdr.prompt-composer`), not to Herdr. A rebuild may ask again. When it is
  denied, the panel points to System Settings > Privacy & Security > Microphone.
- **Speech models.** The first use of a locale downloads Apple's model (status
  "downloading model"). Change `LOCALE` at the top of `main.js` (default
  `en-US`; Apple locale ids such as `zh-TW`, `ja-JP`); tested with `en-US` and
  `zh-TW`.
- **Clearing the target's prompt before a send is a workaround.** Claude Code
  shows a grey suggested prompt, and `hc send` takes it for someone's unsent
  draft and holds the send. Prompt Composer sends `space`, `backspace` first. If Herdr
  changes how it detects drafts, sends may start to hang for 30 s and then
  fail with a message about an unsent draft.
- **`codex exec` waits on stdin** when stdin is a pipe: run it with stdin
  closed (`/dev/null`) or it never returns. Without `--ignore-user-config` it
  loads the user's plugins, MCP servers and notify hooks, which can launch apps
  and trigger macOS permission prompts. It takes about 6 s per rewrite, against
  about 2 s for Haiku.
- **PATH.** Herdr's `exec` gets a login shell's PATH, which can miss `claude`,
  `codex` and `hc`. Prompt Composer asks `$SHELL -lic` once (zsh, bash, fish).
- **Buttons.** `on_click` handlers must use the `cx` they receive
  (`(_e, cx) => …`), not the one from `render`, or clicks do nothing.
- **Thumbnails** live in `appHome()/prompt-composer-thumbs/`: `image()` reads only under
  the app's folder, and writing under `mods/` would reload the mod. Thumbnails
  are cleared after 1 day, full screenshots after 7 days.
- Tested with herdr-app 0.1.20 and hc 0.1.23 on macOS 27 (Apple Silicon).

---

## Done when

- [ ] `herdr-app check mods/prompt-composer` passes.
- [ ] The panel shows on the right, follows light and dark themes, and lists
      the focused terminal under Send to.
- [ ] The first Record shows "Building speech helper…", then
      `~/.cache/prompt-composer/VoiceInput.app` exists and recording starts; speech
      appears live and lands in the text area.
- [ ] With `claude` or `codex` installed, a recording ending with Rewrite after
      recording on is rewritten and Undo restores the raw text; with neither,
      the rewrite buttons are gone and recording and sending still work.
- [ ] Screenshot adds a thumbnail card; Send delivers the text plus
      `[Screenshot] <path>` lines to the target terminal and clears the panel.
- [ ] Nothing under `~/.cache/prompt-composer/` holds message or transcript text after a
      send.
