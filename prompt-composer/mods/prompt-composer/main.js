// Prompt Composer: capture. compose. send.
// Compose a message (typed, dictated and rewritten into a prompt, plus screenshots)
// and send it to a chosen agent session.
// Recording and transcription run in VoiceInput.app (Apple SpeechAnalyzer, on device),
// built from this mod's helper/ into ~/.cache/prompt-composer/ on first use.
// The app talks through files in that folder: <id>.live.txt, <id>.final.txt,
// <id>.status; creating <id>.stop ends the recording.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, InputState, Input } from "gpui-base";
import { exec, hc, run, theme, home, appHome, checking, readTextFile, watchFolder, spaces, panes, focused, nextCommand, window, props, shared, setShared } from "herdr";

const DIR = `${home()}/.cache/prompt-composer`;
// Speech recognition language, passed to the helper (Apple locale id, e.g. en-US, ja-JP).
// refine.py writes its rewrite in Chinese for zh-* and in English otherwise.
const LOCALE = "en-US";
// Which CLI rewrites the text: "auto" (claude if installed, else codex), "claude" or "codex".
const REFINER = "auto";
// Model for codex rewrites; "" uses Codex's default (your config.toml is not loaded).
const CODEX_MODEL = "";
const APP = `${DIR}/VoiceInput.app`;
const MAX_SECONDS = 300;
// This mod's own folder. Herdr has no API for it: if the mod is installed under another
// name, change "prompt-composer" here too.
const MOD = `${appHome()}/mods/prompt-composer`;
// A layout can override the defaults above per block, without editing this file:
// "content": { "mod": "prompt-composer", "props": { "locale": "zh-TW", "refiner": "claude",
//   "codexModel": "", "maxSeconds": 300, "colors": { "accent": "#f26f21", "titleFont": "..." } } }
// colors overrides any palette role below (theme colors plus field, fieldText,
// fieldBorder, header, title) and titleFont (the title band's font).
const blockSettings = () => {
  const p = props() ?? {};
  return {
    locale: p.locale || LOCALE,
    refiner: p.refiner || REFINER,
    codexModel: p.codexModel ?? CODEX_MODEL,
    maxSeconds: Number(p.maxSeconds) || MAX_SECONDS,
    colors: p.colors && typeof p.colors === "object" ? p.colors : {},
  };
};
// Shared state for other mods: "prompt-composer.recording" (true while recording), and
// "prompt-composer.attach", a list of { path, name } PNGs another mod hands over to attach.
const RECORDING = "prompt-composer.recording";
const ATTACH = "prompt-composer.attach";
const REFINE = `${MOD}/refine.py`;

// Herdr's exec gets a login (not interactive) shell PATH, which may miss `claude`, `codex`, `hc`.
// Take the PATH of the user's own shell ($SHELL: zsh, bash or fish), interactive, once.
let PATH = null;
const envPath = async () => {
  if (PATH) return PATH;
  const r = await exec("sh", ["-c", 'exec "${SHELL:-/bin/zsh}" -lic \'printf "\\n%s" "$PATH"\'' ], { timeout: 15000 }).catch(() => null);
  const p = r?.code === 0 ? r.stdout.split("\n").pop().trim() : "";
  // fish prints PATH space-separated.
  PATH = (p.includes(":") ? p : p.split(" ").join(":")) || `${home()}/.local/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin`;
  return PATH;
};

// Screenshots: full PNGs in SHOTS (sent to agents as paths, deleted after 7 days);
// small previews in ~/.config/herdr-app/prompt-composer-thumbs/: image() only reads under
// ~/.config/herdr-app and skips hidden folders; outside mods/ so writes don't reload mods.
const SHOTS = `${DIR}/shots`;
const THUMBS = "prompt-composer-thumbs";
const THUMBS_ABS = `${appHome()}/${THUMBS}`;
const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

// Panel colors: the app theme (light or dark), plus a few roles named after their use.
const palette = (colors = {}) => {
  const t = theme();
  return { ...t, field: t.surface, fieldText: t.foreground, fieldBorder: t.input, header: t.chrome, title: t.foreground, ...colors };
};

// A terminal's program icon from the app's program table (claude, codex, zsh...), drawn as a
// one-color glyph: image() of these SVGs leaves a grey edge on light backgrounds.
const progIcon = (p, size, color) => !p?.icon ? div().size(size).flex_none() : svg(p.icon).size(size).flex_none().text_color(color);
// Agent status at the row's end: working / needs you / done; nothing when idle or not an agent.
const statusDot = (t, s) => s === "working" ? div().size(7).flex_none().rounded(4).bg(t.working).loop("opacity", { from: 0.3, to: 1, period: 1000 })
  : s === "blocked" ? div().flex_none().px(5).rounded(4).bg(t.blocked).text_size(10).font_semibold().text_color("#ffffff").child("needs you")
  : s === "done" ? div().size(7).flex_none().rounded(4).bg(t.done)
  : div().flex_none(); // idle or not an agent: an empty spacer (child(null) breaks the render)

// Flag file: present = auto-rewrite after recording is off (survives reloads).
const AUTO_OFF = `${DIR}/auto-refine.off`;
// Flag file: present = refine also sends the target terminal's last 40 lines as context.
// Off by default: that text goes to the model along with the transcript.
const SCREEN_ON = `${DIR}/screen-context.on`;

// Flag file: present = refine.py logs each rewrite, and the panel shows 👍 👎 after one and
// logs Undo and the sent text as feedback (all local; see refine.py).
const LOG_ON = `${home()}/.config/prompt-composer/refine-log.on`;

// refine.py writes its current step here ("claude" | "codex") while it runs.
const STAGE = `${DIR}/refine.stage`;
const sec = (ms) => `${(ms / 1000).toFixed(1)}s`;

const read = async (path) => (await readTextFile(path).catch(() => null)) ?? "";

const FILTER_FROM = 8; // the picker gets a search box from this many terminals

export default class PromptComposer extends View {
  init(_props, cx) {
    this.cfg = blockSettings();
    this.phase = "idle";   // idle | starting | recording | finishing
    this.id = null;
    this.live = "";
    this.msg = "";
    this.watch = null;
    this.refining = null;  // null | "clean" | "prompt"
    this.undo = null;      // text before the last refine
    this.logOn = false;    // LOG_ON exists: rewrites are logged and get feedback
    this.lastRun = null;   // { id, rated } of the last rewrite, until Send, Undo, Clear or the next one
    this.shots = [];       // [{ path, name }] attached screenshots
    this.shooting = false;
    this.autoRefine = true; // rewrite into a prompt when a recording ends; off if AUTO_OFF exists
    this.screenCtx = false; // refine reads the target's screen as context; on if SCREEN_ON exists
    this.engine = null;     // "claude" | "codex" once found on PATH (see REFINER); null: no rewrite
    if (!checking()) exec("sh", ["-c", 'mkdir -p "$1" "$2"; find "$1" -name "*.png" -mtime +7 -delete; find "$2" -name "*.png" -mtime +1 -delete', "sh", SHOTS, THUMBS_ABS]).catch(() => null);
    this.text = TextareaState.new({ value: "", placeholder: "Type a message, or record / screenshot", rows: 2 });
    this.text.set_auto_grow(2, 8);
    this.text.on("change", (_e, cx) => cx.notify());
    // The textarea fires "submit" on every Enter; `secondary` is ⌘, `shift` is Shift. Plain Enter adds a line.
    this.text.on("submit", (e, cx) => { if (e?.secondary || e?.shift) this.sendKey(cx); });
    this.pickOpen = false;           // target picker expanded
    this.more = false;               // secondary actions row shown
    this.openSpaces = new Set();     // other spaces expanded in the picker
    this.filter = InputState.new({ value: "", placeholder: "Search terminals" });
    this.filter.on("change", (_e, cx) => cx.notify());
    this.target = this.defaultTarget();
    this.h = cx.focus_handle();
    if (checking()) return;
    // While a recording finishes or a refine runs, redraw twice a second so the status line
    // shows the current step and elapsed time (otherwise the wait looks stuck).
    cx.timer.every(500, (cx) => this.tick(cx));
    // Keep the target's suggested prompt read ahead, so Send suggestion sends at once.
    cx.timer.every(2000, (cx) => this.peekSuggestion(cx));
    readTextFile(AUTO_OFF).then((v) => { if (v != null) this.set(cx, { autoRefine: false }); }).catch(() => null);
    readTextFile(SCREEN_ON).then((v) => { if (v != null) this.set(cx, { screenCtx: true }); }).catch(() => null);
    readTextFile(LOG_ON).then((v) => { if (v != null) this.set(cx, { logOn: true }); }).catch(() => null);
    // Refine needs the claude or codex CLI: without one the rewrite buttons and auto rewrite are hidden.
    this.detectEngine(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.h.focus();
        cx.notify();
      }
    });
    cx.spawn(async (cx) => this.watchShots(cx));
  }

  // Screenshots saved into SHOTS from outside Herdr (for example a global hotkey script)
  // are attached as they arrive.
  async listShots() {
    const r = await exec("sh", ["-c", 'mkdir -p "$1" && ls "$1"', "sh", SHOTS]).catch(() => null);
    return (r?.stdout ?? "").split("\n").filter((n) => n.endsWith(".png"));
  }

  async watchShots(cx) {
    const known = new Set(await this.listShots());
    for (;;) {
      this.shotWatch = watchFolder(SHOTS);
      await this.shotWatch.catch(() => exec("sleep", ["2"]));
      const fresh = (await this.listShots()).filter((n) => !known.has(n));
      for (const name of fresh) {
        known.add(name);
        const path = `${SHOTS}/${name}`;
        if (this.shooting || this.shots.some((x) => x.name === name)) continue; // the Screenshot button's own shot
        // screencapture may still be writing: wait for a non-empty file.
        let ok = false;
        for (let i = 0; i < 10 && !ok; i++) {
          ok = (await exec("test", ["-s", path]).catch(() => ({ code: 1 }))).code === 0;
          if (!ok) await exec("sleep", ["0.3"]).catch(() => null);
        }
        if (!ok) continue;
        await this.thumb(path, name);
        if (!this.shots.some((x) => x.name === name)) this.set(cx, { shots: [...this.shots, { path, name }] });
        this.flash(cx, "Screenshot attached");
      }
    }
  }

  thumb(path, name) {
    return exec("sips", ["-Z", "192", "-p", "120", "192", "--padColor", "1E1F22", path, "--out", `${THUMBS_ABS}/${name}`]).catch(() => null);
  }

  // VoiceInput.app is built from helper/ on first use: swiftc plus ad-hoc signing,
  // about 30 s without a Swift module cache. Needs the Xcode Command Line Tools.
  async ensureApp(cx) {
    if ((await exec("test", ["-x", `${APP}/Contents/MacOS/VoiceInput`]).catch(() => ({ code: 1 }))).code === 0) return true;
    this.set(cx, { building: true, msg: "First use: building the speech helper (about 30 s)…" });
    const r = await exec("sh", [`${MOD}/helper/build.sh`, DIR], { timeout: 600000 }).catch((e) => ({ code: -1, stderr: String(e) }));
    if (r.code === 0) { this.set(cx, { building: false, msg: "" }); return true; }
    this.set(cx, { building: false, msg: r.code === 3
      ? "Needs the Xcode Command Line Tools: run xcode-select --install in a terminal, then press Record again"
      : `Speech helper build failed: ${(r.stderr || "").trim().split("\n").slice(-2).join(" ")}` });
    return false;
  }

  // Terminals the transcript can go to: every terminal pane, labelled by space / tab / title,
  // in the sidebar's order (space, then tab, then pane).
  targets() {
    const tabs = new Map();
    let n = 0;
    for (const sp of spaces() ?? []) {
      (sp.tabs ?? []).forEach((t, i) => tabs.set(t.id, { space: sp.name, tab: t.name || String(i + 1), order: n++ }));
    }
    const at = (p) => tabs.get(p.tab)?.order ?? Infinity;
    return (panes() ?? []).filter((p) => p.terminal).map((p, i) => [p, i]).sort((a, b) => at(a[0]) - at(b[0]) || a[1] - b[1]).map(([p]) => {
      const where = tabs.get(p.tab);
      const name = p.name || p.title || p.terminal;
      const dir = p.cwd ? p.cwd.replace(/\/+$/, "").split("/").pop() : "";
      return {
        terminal: p.terminal, space: where?.space ?? "", tab: where?.tab ?? "", name, program: p.program, status: p.status,
        // Second line: tab, then branch or folder.
        // A tab still named after its program ("Claude Code") says nothing the icon doesn't.
        detail: [where?.tab !== p.program?.name ? where?.tab : null, p.branch ? `⎇ ${p.branch}` : dir].filter(Boolean).join(" · "),
        label: where ? `${where.space} / ${where.tab} · ${name}` : name,
      };
    });
  }

  defaultTarget() {
    const f = focused();
    return f?.terminal ?? f?.shown ?? this.targets()[0]?.terminal ?? null;
  }

  set(cx, patch) {
    Object.assign(this, patch);
    const rec = this.phase === "recording" || this.phase === "starting";
    if (rec !== this.sharedRec && !checking()) { this.sharedRec = rec; setShared(RECORDING, rec); }
    cx.notify();
  }

  // A status message that clears itself after 3 s (unless something else replaced it).
  // Failures keep using set(): they stay until the next action.
  flash(cx, msg) {
    this.set(cx, { msg });
    cx.spawn(async (cx) => {
      await exec("sleep", ["3"]).catch(() => null);
      if (this.msg === msg) this.set(cx, { msg: "" });
    });
  }

  start(cx) {
    if (checking() || this.phase !== "idle" || this.building) return;
    cx.spawn(async (cx) => {
      if (!(await this.ensureApp(cx))) return;
      const id = `pc-${Date.now()}`;
      this.set(cx, { phase: "starting", id, live: "", msg: "" });
      this.prefetch = this.screenCtx && this.engine ? this.readScreen(id, this.target) : null;
      const r = await exec("open", ["-n", "-a", APP, "--args", "--id", id, "--max", String(this.cfg.maxSeconds), "--locale", this.cfg.locale, "--dir", DIR]).catch((e) => ({ code: -1, stderr: String(e) }));
      if (r.code !== 0) { this.set(cx, { phase: "idle", msg: `Could not start VoiceInput.app: ${(r.stderr || "").trim()}` }); return; }
      await this.follow(cx, id);
    });
  }

  // Follow the app's files until it reports done or an error.
  async follow(cx, id) {
    for (;;) {
      if (this.id !== id) return;
      const status = (await read(`${DIR}/${id}.status`)).trim();
      const live = await read(`${DIR}/${id}.live.txt`);
      if (status.startsWith("error")) {
        const msg = /permission/.test(status)
          ? "No microphone access: turn on VoiceInput in System Settings > Privacy & Security > Microphone, then press Record again"
          : status;
        this.set(cx, { phase: "idle", id: null, msg });
        return;
      }
      if (status === "done") { this.finish(cx, id); return; }
      const phase = status === "recording" ? (this.phase === "finishing" ? "finishing" : "recording") : this.phase;
      this.set(cx, { phase, live });
      this.watch = watchFolder(DIR);
      await this.watch;
      this.watch = null;
    }
  }

  async finish(cx, id) {
    // Stop click to "done" (Apple finalize); null when the max duration ended the recording.
    const finalize = this.stopAt ? Date.now() - this.stopAt : null;
    this.stopAt = null;
    const text = (await read(`${DIR}/${id}.final.txt`)).trim();
    await exec("rm", ["-f", ...["live.txt", "final.txt", "status", "stop"].map((e) => `${DIR}/${id}.${e}`)]).catch(() => null);
    const before = this.text.value().trim();
    if (text) this.text.set_value(before ? `${before}\n${text}` : text);
    this.set(cx, { phase: "idle", id: null, live: "", msg: "" });
    this.text.focus();
    // No rewrite coming (empty, or auto off): drop the screen read at the start.
    const auto = this.autoRefine && Boolean(this.engine);
    if (!text || !auto) { exec("rm", ["-f", `${DIR}/${id}.screen.txt`]).catch(() => null); this.prefetch = null; }
    if (!text) { this.flash(cx, "Nothing was recognized"); return; }
    // The transcript is meant to become a prompt: rewrite the whole field (earlier text included,
    // so follow-up recordings merge into one prompt). Undo brings back the raw text.
    if (auto) this.refine(cx, "prompt", finalize);
  }

  // Find the rewrite CLI. Retried from tick() every 10 s and when the ⋯ menu opens while
  // none is found, since a run cut short (a block reloaded or hidden mid-check) would
  // otherwise leave rewrite off until the next reload.
  detectEngine(cx) {
    // A run cut short never clears `detecting`, so treat one older than 20 s as gone.
    if (this.engine || (this.detecting && Date.now() - this.detectAt < 20000)) return;
    this.detecting = true;
    this.detectAt = Date.now();
    cx.spawn(async (cx) => {
      const has = async (cmd) => (await exec("env", [`PATH=${await envPath()}`, "sh", "-c", `command -v ${cmd}`]).catch(() => ({ code: 1 }))).code === 0;
      const order = this.cfg.refiner === "auto" ? ["claude", "codex"] : [this.cfg.refiner];
      try {
        for (const e of order) if (await has(e)) { this.set(cx, { engine: e }); return; }
      } finally { this.detecting = false; }
    });
  }

  async tick(cx) {
    if (!this.engine && Date.now() - (this.detectAt ?? 0) > 10000) this.detectEngine(cx);
    await this.takeHanded(cx);
    if (this.phase !== "finishing" && !this.refining) return;
    if (this.refining) this.stage = (await read(STAGE)).trim() || null;
    cx.notify();
  }

  // PNGs another mod handed over in shared "prompt-composer.attach" (for example a dock button that
  // watches SHOTS while this panel is hidden and so not running).
  async takeHanded(cx) {
    const handed = shared(ATTACH);
    if (!Array.isArray(handed) || !handed.length) return;
    setShared(ATTACH, []);
    const have = new Set(this.shots.map((x) => x.name));
    const add = handed.filter((x) => x?.path && x?.name && !have.has(x.name));
    if (!add.length) return;
    for (const x of add) await this.thumb(x.path, x.name);
    this.set(cx, { shots: [...this.shots, ...add] });
    this.flash(cx, add.length > 1 ? `${add.length} screenshots attached` : "Screenshot attached");
  }

  toggleAuto(cx) {
    const on = !this.autoRefine;
    this.set(cx, { autoRefine: on });
    exec(on ? "rm" : "touch", on ? ["-f", AUTO_OFF] : [AUTO_OFF]).catch(() => null);
  }

  toggleScreen(cx) {
    const on = !this.screenCtx;
    this.set(cx, { screenCtx: on });
    exec(on ? "touch" : "rm", on ? [SCREEN_ON] : ["-f", SCREEN_ON]).catch(() => null);
  }

  stop(cx) {
    if (!this.id || this.phase === "finishing") return;
    this.set(cx, { phase: "finishing" });
    this.stopAt = Date.now(); // stop click -> transcript ready, for the ⏱ line
    cx.spawn(async () => { await exec("touch", [`${DIR}/${this.id}.stop`]).catch(() => null); });
  }

  // Interactive capture (drag a region, or Space to pick a window); Esc cancels.
  shoot(cx) {
    if (this.shooting || checking()) return;
    this.set(cx, { shooting: true, msg: "" });
    cx.spawn(async (cx) => {
      const name = `${stamp()}.png`;
      const path = `${SHOTS}/${name}`;
      await exec("screencapture", ["-i", "-x", path], { timeout: 300000 }).catch(() => null);
      const ok = (await exec("test", ["-s", path]).catch(() => ({ code: 1 }))).code === 0;
      if (!ok) { this.set(cx, { shooting: false, msg: "No screenshot (cancelled, or Herdr lacks Screen Recording permission)" }); return; }
      // Fixed 192x120 (shown at 96x60), letterboxed, so any screenshot shape keeps the layout.
      await exec("sips", ["-Z", "192", "-p", "120", "192", "--padColor", "1E1F22", path, "--out", `${THUMBS_ABS}/${name}`]).catch(() => null);
      this.set(cx, { shooting: false, shots: [...this.shots, { path, name }] });
    });
  }

  removeShot(cx, name) {
    this.set(cx, { shots: this.shots.filter((x) => x.name !== name) });
    exec("rm", ["-f", `${THUMBS_ABS}/${name}`]).catch(() => null);
  }

  clearShots(cx) {
    const names = this.shots.map((x) => `${THUMBS_ABS}/${x.name}`);
    this.set(cx, { shots: [] });
    if (names.length) exec("rm", ["-f", ...names]).catch(() => null);
  }

  // Text plus screenshot paths: agents read images from the path
  // (Claude Code attaches pasted image paths; Codex opens them with its image tool).
  message(text, shots) {
    if (!shots.length) return text;
    const lines = shots.map((x) => `[Screenshot] ${x.path}`).join("\n");
    return text ? `${text}\n\n${lines}` : `Please look at this screenshot:\n${lines}`;
  }

  // ⌘Enter or Shift+Enter in the text box: Send, when the button would be enabled.
  sendKey(cx) {
    if (this.phase !== "idle" || this.refining || this.building) return;
    this.send(cx);
  }

  send(cx) {
    const text = this.text.value().trim();
    const shots = this.shots;
    const term = this.target;
    if ((!text && !shots.length) || !term || this.sending) return;
    const msg = this.message(text, shots);
    this.feedback("sent", text);
    // Clear and focus at once so the window feels instant; hc may still be waiting
    // (it holds a send while the terminal looks like it has someone's unfinished draft).
    this.text.set_value("");
    this.set(cx, { sending: true, msg: "Sending…", undo: null, shots: [], lastRun: null });
    run("pane.focus", { terminal: term });
    cx.spawn(async (cx) => {
      const t0 = Date.now();
      // Claude Code fills its empty prompt with a suggested next message (ghost text);
      // hc reads that as someone's unfinished draft and holds the send. A key clears it.
      await hc(["keys", term, "space", "backspace"]).catch(() => null);
      // "--": the message may start with "-" (a bullet list).
      const r = await hc(["send", term, "--", msg]).catch((e) => ({ code: -1, stderr: String(e) }));
      const t1 = Date.now();
      // hc holds a send while the target's prompt holds someone's unfinished draft; Herdr's hc()
      // stops it after 30 s. Read the prompt line so the message shows what blocked it.
      const held = r.code !== 0 && /longer than 30 s/.test(r.stderr || "");
      const draft = held ? await this.promptLine(term) : "";
      if (r.code !== 0) {
        if (!this.text.value().trim()) this.text.set_value(text);
        if (!this.shots.length) this.shots = shots;
        const why = held
          ? `Not sent: the target terminal's prompt holds unsent text${draft ? ` "${draft.slice(0, 40)}"` : ""} and hc waits for it to clear. Clear that prompt (or press Enter there), then press Send again`
          : `Send failed: ${(r.stderr || r.stdout || "").trim()}`;
        this.set(cx, { sending: false, msg: why });
        return;
      }
      for (const x of shots) exec("rm", ["-f", `${THUMBS_ABS}/${x.name}`]).catch(() => null);
      const secs = ((t1 - t0) / 1000).toFixed(1);
      this.set(cx, { sending: false });
      this.flash(cx, `Sent at ${new Date().toTimeString().slice(0, 5)} (${secs} s)`);
    });
  }

  // The last prompt line ("❯ ...") on the terminal's screen, without the marker; "" if none.
  // A long prompt wraps: its indented continuation lines (up to the box's ─── rule) are joined.
  async promptLine(term) {
    const r = await hc(["read", term]).catch(() => null);
    const lines = (r?.stdout || "").split("\n");
    let i = lines.length - 1;
    while (i >= 0 && !lines[i].trimStart().startsWith("❯")) i--;
    if (i < 0) return "";
    const out = [lines[i].trim().replace(/^❯\s*/, "")];
    for (let j = i + 1; j < lines.length && lines[j].trim() && !lines[j].trimStart().startsWith("─"); j++) out.push(lines[j].trim());
    return out.join(" ").trim();
  }

  // Whether Send suggestion applies: nothing composed, and the target is an agent that isn't busy.
  suggestable(term) {
    const p = (panes() ?? []).find((x) => x.terminal === term);
    return Boolean(term && p?.program) && p.status !== "working" && p.status !== "blocked"
      && !this.text.value().trim() && !this.shots.length && this.phase === "idle" && !this.refining && !this.sending;
  }

  // Read Claude Code's suggested next prompt (the grey text in an idle prompt) ahead of the
  // click, every 2 s while the panel shows and Send suggestion applies; nothing is typed into the
  // terminal. Cached as { terminal, line }; the button shows only when there's one.
  async peekSuggestion(cx) {
    const term = this.target;
    if (this.peeking || checking() || window()?.visible === false) return;
    if (!this.suggestable(term)) { if (this.sugg) { this.sugg = null; cx.notify(); } return; }
    this.peeking = true;
    const line = await this.promptLine(term).catch(() => "");
    this.peeking = false;
    // A new session's placeholder (Try "...") is an example, not a suggestion.
    const next = line && !/^Try "/.test(line) && this.target === term ? { terminal: term, line } : null;
    if (next?.line !== this.sugg?.line || next?.terminal !== this.sugg?.terminal) { this.sugg = next; cx.notify(); }
  }

  // Send the read-ahead suggestion. hc send does not hold for a typed draft (it pastes
  // after one), and the screen is plain text, so check once more on click: a space
  // hides the grey suggestion (line goes empty) but stays behind a draft; backspace puts
  // back whatever was there. Plain `hc read` (no --lines) is near instant, so this costs
  // about half a second with the send. (Space + backspace before reading doesn't work: the
  // suggestion returns as soon as the prompt is empty again.)
  sendSuggestion(cx) {
    const s = this.sugg, term = this.target;
    if (!s || s.terminal !== term || this.sending || checking()) return;
    this.sugg = null;
    this.set(cx, { sending: true, msg: "Sending suggestion…" });
    cx.spawn(async (cx) => {
      // hc holds keys until the person stops typing in that terminal (a few seconds
      // right after typing there, ~60 ms otherwise). Say so, or it looks frozen.
      const slow = cx.timer.after(500, (cx) => {
        if (this.sending) this.set(cx, { msg: "Waiting for typing in the terminal to stop… (hc sends once keys go quiet)" });
      });
      await hc(["keys", term, "space"]).catch(() => null);
      slow.cancel();
      if (this.msg?.startsWith("Waiting for typing")) this.set(cx, { msg: "Sending suggestion…" });
      const typed = await this.promptLine(term);
      await hc(["keys", term, "backspace"]).catch(() => null);
      if (typed) {
        this.set(cx, { sending: false, msg: `The prompt holds unsent text "${typed.slice(0, 40)}", not a suggestion; nothing sent` });
        return;
      }
      const r = await hc(["send", term, "--", s.line]).catch((e) => ({ code: -1, stderr: String(e) }));
      this.set(cx, { sending: false });
      if (r.code !== 0) { this.set(cx, { msg: `Sending the suggestion failed: ${(r.stderr || r.stdout || "").trim()}` }); return; }
      run("pane.focus", { terminal: term });
      this.flash(cx, `Sent suggestion: ${s.line.slice(0, 60)}`);
    });
  }

  // Refine the text with Claude (haiku + glossary + the target terminal's screen).
  // The target's last 40 lines (refine.py's context), read while the user talks so the
  // rewrite after the recording skips that ~1.3 s. Resolves { terminal, file } or null.
  readScreen(id, term) {
    if (!term || checking()) return null;
    const file = `${DIR}/${id}.screen.txt`;
    return (async () => {
      const r = await hc(["read", term, "--lines", "40"]).catch(() => null);
      if (!r || r.code !== 0 || !(r.stdout || "").trim()) return null;
      await exec("env", ["LC_CTYPE=UTF-8", "sh", "-c", 'printf %s "$1" > "$2"', "sh", r.stdout, file]).catch(() => null);
      return { terminal: term, file };
    })();
  }

  // finalize: ms from the stop click to the transcript (auto rewrite after a recording only).
  refine(cx, mode, finalize) {
    const text = this.text.value().trim();
    if (!text || this.refining || !this.engine) return;
    this.refineAt = Date.now();
    const runId = `${stamp()}-${Math.random().toString(36).slice(2, 6)}`;
    this.set(cx, { refining: mode, stage: null, msg: "", lastRun: null });
    cx.spawn(async (cx) => {
      await exec("rm", ["-f", STAGE]).catch(() => null);
      const t0 = this.refineAt;
      // After a recording: the screen read at its start, if it's still the same target.
      const pre = finalize !== undefined && this.prefetch ? await this.prefetch : null;
      this.prefetch = null;
      let screenFile = pre && pre.terminal === this.target ? pre.file : null;
      const prefetched = Boolean(screenFile);
      // Otherwise read the screen now, through Herdr's own hc (no PATH lookup in refine.py).
      const own = this.screenCtx && !screenFile ? await this.readScreen(`refine-${Date.now()}`, this.target) : null;
      if (own) screenFile = own.file;
      const ctx = this.screenCtx && screenFile ? ["--screen-file", screenFile] : [];
      const args = ["/usr/bin/python3", REFINE, "--mode", mode, "--engine", this.engine, ...(this.cfg.codexModel ? ["--codex-model", this.cfg.codexModel] : []), "--locale", this.cfg.locale, ...ctx, ...(this.logOn ? ["--log-id", runId] : [])];
      const script = 'printf %s "$1" | "${@:2}"';
      const r = await exec("env", [`PATH=${await envPath()}`, "LC_CTYPE=UTF-8", "bash", "-c", script, "bash", text, ...args], { timeout: 90000 })
        .catch((e) => ({ code: -1, stderr: String(e) }));
      exec("rm", ["-f", STAGE, ...(pre ? [pre.file] : []), ...(own ? [own.file] : [])]).catch(() => null);
      const out = (r.stdout || "").trim();
      // refine = whole run (python + PATH lookup + script); the script's own split comes from stderr.
      const split = ((r.stderr || "").match(/^timing (.*)$/m) || [])[1] || "";
      const total = Date.now() - t0;
      // On the panel: one short sentence on how long the wait was and which model did it,
      // cleared after 5 s (unless a newer one replaced it). A step is named only when it was
      // slow enough to matter; the rest is not shown.
      const screenMs = +((split.match(/screen=(\d+)ms/) || [])[1] || 0);
      const id = (split.match(/model=(\S+)/) || [])[1] ?? "";
      // claude-haiku-5-5 -> Haiku 5.5; other model ids as they are
      const model = id.replace(/^claude-([a-z]+)-(\d+)-(\d+).*$/, (_m, n, a, b) => `${n[0].toUpperCase()}${n.slice(1)} ${a}.${b}`);
      const what = finalize !== undefined ? "Recording to prompt" : mode === "clean" ? "Clean up" : "Rewrite";
      const slow = [finalize >= 1000 ? `finishing ${sec(finalize)}` : null, screenMs >= 500 ? `screen read ${sec(screenMs)}` : null].filter(Boolean);
      const secs = ((total + (finalize ?? 0)) / 1000).toFixed(1);
      this.lastTiming = `${what} ${secs} s${slow.length ? ` (incl. ${slow.join(", ")})` : ""}${model ? ` · ${model}` : ""}`;
      const seq = (this.timingSeq = (this.timingSeq ?? 0) + 1);
      cx.spawn(async (cx) => {
        await exec("sleep", ["5"]).catch(() => null);
        if (this.timingSeq === seq) this.set(cx, { lastTiming: "" });
      });
      if (r.code !== 0 || !out) {
        this.set(cx, { refining: null, msg: `Rewrite failed: ${(r.stderr || "no output").trim().split("\n").slice(-2).join(" ")}` });
        return;
      }
      // Edited while the rewrite ran: keep the user's text.
      if (this.text.value().trim() !== text) { this.set(cx, { refining: null }); this.flash(cx, "Text changed meanwhile; rewrite skipped"); return; }
      this.text.set_value(out);
      this.set(cx, { refining: null, undo: text, lastRun: this.logOn ? { id: runId, rated: null } : null });
    });
  }

  restore(cx) {
    if (this.undo == null) return;
    this.feedback("undo");
    this.text.set_value(this.undo);
    this.set(cx, { undo: null, lastRun: null });
  }

  // Feedback on the last rewrite, appended to refine.py's log under the run's id.
  // "sent" carries the text actually sent (after any hand edits).
  feedback(kind, text = "") {
    const run_ = this.lastRun;
    if (!run_ || !this.logOn) return;
    const script = 'printf %s "$1" | "${@:2}"';
    exec("env", ["LC_CTYPE=UTF-8", "bash", "-c", script, "bash", text, "/usr/bin/python3", REFINE, "--feedback", kind, "--log-id", run_.id]).catch(() => null);
  }

  rate(cx, kind) {
    if (!this.lastRun || this.lastRun.rated) return;
    this.feedback(kind);
    this.set(cx, { lastRun: { ...this.lastRun, rated: kind } });
    this.flash(cx, kind === "good" ? "Logged 👍" : "Logged 👎 (the text you send will be logged too)");
  }

  copy(cx) {
    const text = this.text.value().trim();
    if (!text) return;
    cx.spawn(async (cx) => {
      // Herdr's exec has no LANG: pbcopy then mangles non-ASCII text (Chinese comes out empty).
      await exec("env", ["LC_CTYPE=UTF-8", "sh", "-c", 'printf %s "$1" | pbcopy', "sh", text]).catch(() => null);
      this.flash(cx, "Copied to clipboard");
    });
  }

  async close(_cx) {
    this.watch?.cancel?.();
    this.shotWatch?.cancel?.();
    if (this.id) await exec("touch", [`${DIR}/${this.id}.stop`]);
    if (this.sharedRec) setShared(RECORDING, false);
  }

  // A side panel: sections split by borders, a status header (dot + bold line),
  // small dim labels, 12px rows and buttons.
  render(cx) {
    const t = palette(this.cfg.colors);
    const busy = this.phase !== "idle" || Boolean(this.refining) || Boolean(this.building);
    const text = this.text.value().trim();
    const btn = (id, label, primary, action, enabled = true) => h_flex().id(id).h(28).px(12).items_center().justify_center().rounded(7)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12)
      .when(enabled, (el) => el.cursor_pointer().hover((st) => st.opacity(0.85)).on_click(action))
      .when(!enabled, (el) => el.border_dashed().border_color(t.input).bg(t.chrome).text_color(t.dim)).child(label);

    const since = (at) => (at ? ` ${sec(Date.now() - at)}` : "");
    const verb = this.refining === "clean" ? "cleaning up" : "rewriting";
    const step = { claude: `Haiku ${verb}`, codex: `Codex ${verb}` }[this.stage] ?? `Preparing, ${verb}`;
    const status = this.building ? [t.working, "Building speech helper…"]
      : this.refining ? [t.working, `${step}…${since(this.refineAt)}`]
      : this.sending ? [t.working, "Sending…"]
      : this.shooting ? [t.working, "Taking screenshot…"]
      : { idle: [t.idle, "Ready"], starting: [t.working, "Starting…"], recording: [t.blocked, "Recording"], finishing: [t.working, `Finishing…${since(this.stopAt)}`] }[this.phase];

    // Title band: icon + name on a darker strip, status on the right.
    const title = h_flex().flex_none().justify_between().items_center().gap(8).px(12).py(9).rounded_t(10).bg(t.header).border_b(2).border_color(t.accent)
      .child(h_flex().flex_none().gap(7).items_center()
        .child(svg("mods/prompt-composer/send.svg").size(16).flex_none().text_color(t.accent))
        .child(div().when(Boolean(t.titleFont), (el) => el.font_family(t.titleFont)).text_size(15).font_bold().text_color(t.title).child("Prompt Composer")))
      .child(h_flex().min_w(0).gap(6).items_center()
        .child(div().flex_none().size(8).rounded(4).bg(status[0]).when(this.phase !== "idle" || Boolean(this.refining) || this.sending, (el) => el.loop("opacity", { from: 0.3, to: 1, period: 1200 })))
        .child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(status[1])));
    const targets = this.targets();
    // Follow focus: switching to another terminal selects it. A pick in the list holds
    // until focus moves to another terminal (clicking into this view doesn't count).
    const f = focused()?.terminal;
    if (f && f !== this.lastFocus && targets.some((x) => x.terminal === f)) { this.lastFocus = f; this.target = f; }
    if (this.target && !targets.some((x) => x.terminal === this.target)) this.target = targets[0]?.terminal ?? null;
    const current = targets.find((x) => x.terminal === this.target);

    // Content: text (auto-grows, then scrolls) and screenshots. Sized to its content so the
    // action bar sits right under it; spare height goes to the empty filler at the bottom.
    const shotsHead = h_flex().gap(6).items_center()
      .child(div().text_size(11).text_color(t.dim).child(`${this.shots.length} screenshot${this.shots.length === 1 ? "" : "s"}`))
      .child(div().text_size(11).text_color(t.dim).child("·"))
      .child(div().id("rm-all").text_size(11).text_color(t.dim).cursor_pointer().hover((st) => st.text_color(t.blocked))
        .on_click((_e, cx) => this.clearShots(cx)).child("Remove all"));
    const shots = this.shots.length === 0 ? null : h_flex().id("shots").gap(8).flex_wrap().children(this.shots.map((x) =>
      v_flex().id(`shot-${x.name}`).relative().w(106).flex_none().gap(4).p(4).rounded(6).border_1().border_color(t.border).bg(t.background)
        .child(div().id(`open-${x.name}`).cursor_pointer().on_click(() => { exec("open", [x.path]).catch(() => null); })
          .child(image(`${THUMBS}/${x.name}`).w(96).h(60).flex_none()))
        .child(div().text_size(11).text_color(t.dim).child(x.name.slice(11, 17).replace(/(..)(..)(..)/, "$1:$2:$3")))
        .child(div().id(`rm-${x.name}`).absolute().top(0).right(0).size(18).rounded(9).flex().items_center().justify_center()
          .bg(t.chrome).border_1().border_color(t.border).text_size(11).text_color(t.dim).cursor_pointer()
          .hover((st) => st.bg(t.blocked).text_color("#ffffff"))
          .on_click((_e, cx) => this.removeShot(cx, x.name)).child("×"))));
    // overflow_y_scroll, not _scrollbar: _scrollbar wraps the element and the wrapper fills the
    // column, which pushed the action bar back to the bottom.
    const body = v_flex().id("body").flex_initial().min_h(0).overflow_y_scroll().gap(6).px(12).pt(10).border_t(1).border_color(t.border)
      .child(Textarea.new(this.text).px(8).py(6).rounded(7).border_1().border_color(t.fieldBorder).bg(t.field).text_size(12).text_color(t.fieldText))
      .when(this.phase !== "idle" && Boolean(this.live), (el) => el.child(div().text_size(12).text_color(t.muted).child(this.live)))
      .when(Boolean(shots), (el) => el.child(shotsHead).child(shots));

    // Target: right under the header so it's seen before typing; the picker opens below it.
    const to = v_flex().flex_none().gap(6).px(12).pt(10).pb(12).border_t(1).border_color(t.border)
      .child(div().text_size(11).text_color(t.dim).child("Send to"))
      .child(h_flex().id("target").gap(6).px(8).py(5).rounded(6).items_center().cursor_pointer()
        .border_1().border_color(current ? t.accent : t.input).bg(this.pickOpen ? t.selected : t.background).hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => this.set(cx, { pickOpen: !this.pickOpen }))
        .child(progIcon(current?.program, 16, t.accent))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(12).font_semibold().text_color(current ? t.foreground : t.dim).child(current?.name ?? "No terminal to send to"))
          .when(Boolean(current), (el) => el.child(div().truncate().text_size(10.5).text_color(t.dim).child(`${current.space} › ${current.detail}`))))
        .when(Boolean(current), (el) => el.child(statusDot(t, current.status)))
        .child(svg(`mods/prompt-composer/chevron-${this.pickOpen ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim)))
      .when(this.pickOpen, (el) => el.child(this.picker(t, targets)));

    // Actions right under the content, in the order they're used: record / shoot, then send.
    // Only Send is solid; the record button is outlined with a red dot.
    const recording = this.phase === "recording";
    const recLabel = h_flex().gap(6).items_center()
      .child(div().size(8).rounded(4).bg(t.blocked).when(recording, (el) => el.loop("opacity", { from: 0.3, to: 1, period: 1000 })))
      .child(recording ? "Stop" : "Record");
    const check = (id, on, label, action) => h_flex().id(id).gap(4).items_center().cursor_pointer().on_click(action)
      .child(div().size(12).rounded(3).border_1().border_color(on ? t.accent : t.input).bg(on ? t.accent : t.raised)
        .flex().items_center().justify_center().text_size(9).text_color(t.solid_foreground).child(on ? "✓" : ""))
      .child(div().text_size(11.5).text_color(t.muted).child(label));
    const settings = h_flex().gap(12).flex_wrap()
      .child(check("auto", this.autoRefine, "Rewrite after recording", (_e, cx) => this.toggleAuto(cx)))
      .child(check("screen", this.screenCtx, "Include terminal screen in rewrite", (_e, cx) => this.toggleScreen(cx)));
    // Layout for a narrow column, mouse first (no keyboard needed):
    //   row 1  capture: Record | Screenshot, equal halves
    //   row 2  ⋯ | Undo (only right after a rewrite) | one wide main button:
    //          Send when there is something to send, else Send suggestion when the agent is idle
    //   ⋯      the rest: rewrite / clean / copy / clear, and the Rewrite after recording setting
    const canSuggest = !text && !this.shots.length && Boolean(current?.program) && current?.status !== "working" && current?.status !== "blocked"
      && this.sugg?.terminal === this.target;
    const hasMsg = Boolean(text || this.shots.length);
    const main = hasMsg || !canSuggest
      ? btn("send", "Send", true, (_e, cx) => this.send(cx), hasMsg && Boolean(this.target) && !busy)
      : btn("suggest", div().min_w(0).truncate().child(`Send suggestion: ${this.sugg.line}`), false, (_e, cx) => this.sendSuggestion(cx), !busy && !this.sending)
        .min_w(0).border_color(t.accent).text_color(t.title);
    const menu = v_flex().gap(8).p(8).rounded(7).border_1().border_color(t.border).bg(t.background)
      .child(h_flex().gap(6).flex_wrap()
        .when(Boolean(this.engine), (el) => el
          .child(btn("prompt", "Rewrite as prompt", false, (_e, cx) => this.refine(cx, "prompt"), Boolean(text) && !busy))
          .child(btn("clean", "Clean up", false, (_e, cx) => this.refine(cx, "clean"), Boolean(text) && !busy)))
        .child(btn("copy", "Copy", false, (_e, cx) => this.copy(cx), Boolean(text)))
        .child(btn("clear", "Clear", false, (_e, cx) => { this.text.set_value(""); this.set(cx, { undo: null, lastRun: null }); }, Boolean(text) && !busy)))
      .when(Boolean(this.engine), (el) => el.child(settings))
      .when(!this.engine, (el) => el.child(div().text_size(11).text_color(t.dim).child(this.cfg.refiner === "auto" ? "No claude or codex CLI found: rewrite and clean up are off" : `${this.cfg.refiner} CLI not found: rewrite and clean up are off`)));
    const actions = v_flex().flex_none().gap(6).px(12).pt(8).pb(12)
      .child(h_flex().gap(6).items_center()
        .child(btn("rec", recLabel, false, (_e, cx) => (this.phase === "idle" ? this.start(cx) : this.stop(cx)), this.phase === "idle" || recording).flex_1())
        .child(btn("shot", "Screenshot", false, (_e, cx) => this.shoot(cx), !this.shooting).flex_1()))
      .child(h_flex().gap(6).items_center()
        .child(btn("more", "⋯", this.more, (_e, cx) => { if (!this.more) this.detectEngine(cx); this.set(cx, { more: !this.more }); }).flex_none())
        .when(this.undo != null, (el) => el.child(btn("undo", "Undo", false, (_e, cx) => this.restore(cx), !busy).flex_none()))
        // Rate the last rewrite (only while logging); gone once rated.
        .when(Boolean(this.lastRun) && !this.lastRun?.rated, (el) => el
          .child(btn("good", "👍", false, (_e, cx) => this.rate(cx, "good"), !busy).px(8).flex_none())
          .child(btn("bad", "👎", false, (_e, cx) => this.rate(cx, "bad"), !busy).px(8).flex_none()))
        .child(main.flex_1()))
      .when(this.more, (el) => el.child(menu))
      .when(Boolean(this.msg), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(this.msg)))
      .when(Boolean(this.lastTiming), (el) => el.child(div().text_size(10.5).text_color(t.dim).child(`⏱ ${this.lastTiming}`)));

    return v_flex().id("root").track_focus(this.h).size_full().rounded(10).bg(t.chrome).text_color(t.foreground)
      .child(title).child(to).child(body).child(actions).child(div().flex_1());
  }

  // Target picker in sidebar order; the current space open, other spaces folded.
  // From FILTER_FROM terminals on, a search box narrows it to one flat list.
  picker(t, targets) {
    const pick = (x) => (_e, cx) => {
      this.filter.set_value("");
      this.set(cx, { target: x.terminal, pickOpen: false });
    };
    // Session row: program icon, name over "tab · branch", status at the end.
    const row = (x, key, withSpace = false) => {
      const sel = x.terminal === this.target;
      return h_flex().id(`t-${key}-${x.terminal}`).flex_none().gap(8).pl(withSpace ? 8 : 20).pr(8).py(4).rounded(6).items_center().cursor_pointer()
        .bg(sel ? t.selected : t.chrome).hover((st) => st.bg(t.hover))
        .when(sel, (el) => el.border_l(2).border_color(t.accent))
        .on_click(pick(x))
        .child(progIcon(x.program, 15, sel ? t.accent : t.muted))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(12).when(sel, (el) => el.font_semibold()).text_color(t.foreground).child(x.name))
          .child(div().truncate().text_size(10.5).text_color(t.dim).child(withSpace ? `${x.space} › ${x.detail}` : x.detail)))
        .child(statusDot(t, x.status));
    };

    const q = this.filter.value().trim().toLowerCase();
    // overflow_y_scroll, not _scrollbar: _scrollbar wraps the element, so max_h never bounds the
    // scroll area. Rows are flex_none so they overflow instead of shrinking.
    let list = v_flex().id("picker").max_h(240).min_h(0).overflow_y_scroll().gap(2);
    if (q) {
      const hits = targets.filter((x) => x.label.toLowerCase().includes(q));
      list = list.children(hits.map((x) => row(x, "q", true)))
        .when(hits.length === 0, (el) => el.child(div().text_size(12).text_color(t.dim).child("No matching terminal")));
    } else {
      const here = targets.find((x) => x.terminal === (focused()?.terminal ?? this.target))?.space;
      const spaces = [...new Set(targets.map((x) => x.space))];
      list = list.children(spaces.map((sp) => {
        const here_ = sp === here;
        const open = here_ || this.openSpaces.has(sp);
        const items = targets.filter((x) => x.space === sp);
        // Space header: chevron, folder icon, name, "current" tag, count pill.
        return v_flex().flex_none().gap(1)
          .child(h_flex().id(`sp-${sp}`).gap(6).px(4).py(4).rounded(5).items_center()
            .when(!here_, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover))
              .on_click((_e, cx) => { open ? this.openSpaces.delete(sp) : this.openSpaces.add(sp); cx.notify(); }))
            .child(svg(`mods/prompt-composer/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(here_ ? t.dim + "00" : t.dim))
            .child(svg("mods/prompt-composer/folder.svg").size(14).flex_none().text_color(here_ ? t.accent : t.muted))
            .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(here_ ? t.foreground : t.muted).child(sp || "Other"))
            .when(here_, (el) => el.child(div().flex_none().px(5).rounded(4).bg(t.accent).text_size(10).font_semibold().text_color(t.solid_foreground).child("current")))
            .child(div().flex_none().px(6).rounded(8).bg(t.hover).text_size(10.5).text_color(t.dim).child(String(items.length))))
          .when(open, (el) => el.children(items.map((x) => row(x, "s"))));
      }));
    }
    return v_flex().gap(4)
      .when(targets.length >= FILTER_FROM, (el) => el.child(Input.new(this.filter).h(28).px(8).rounded(7).border_1().border_color(t.fieldBorder).bg(t.field).text_size(12).text_color(t.fieldText)))
      .child(list);
  }
}
