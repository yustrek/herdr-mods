#!/usr/bin/env python3
"""Refine a speech transcript for the Herdr Prompt Composer mod, with the claude or codex CLI.

Reads the raw transcript from stdin, prints the refined text to stdout.

  refine.py --mode clean|prompt [--engine claude|codex] [--locale en-US] [--screen-file f] [--log-id id]
  refine.py --feedback good|bad|undo|sent --log-id id   (stdin: the sent text, for "sent")

- clean:  fix ASR errors (terms, names), add punctuation, drop fillers; keep meaning.
- prompt: same, then rewrite into a clear instruction for a coding agent.
- --engine: claude (`claude -p`, Haiku) or codex (`codex exec`, read-only sandbox,
  without your config.toml; --codex-model picks the model, else Codex's default).
- --locale: the speech locale; zh-* gets Chinese instructions and output, anything else English.
- --screen-file: the target terminal's last lines (read by the mod), used as context.

Log (opt-in): when ~/.config/prompt-composer/refine-log.on exists, each run appends one
JSON line (id, time, mode, engine, model, locale, personal, screen, input, output or error,
ms) to ~/.cache/prompt-composer/refine-log.jsonl, for reviewing rewrites later. The mod adds
feedback lines with the same id: good / bad (the 👍 👎 buttons), undo, and sent (the text
actually sent, after any hand edits). Local only.

Personal layer: ~/.config/prompt-composer/personal.md, if present, is appended to the
system prompt: your own rules and examples (raw text → what you want), which win over the
general rules. <!-- comments --> in it are not sent.

Glossary: built-in developer terms, plus an optional file of your own
(~/.config/prompt-composer/glossary.txt): one term per line,
optionally "correct ← misheard, misheard".
No third-party packages: runs on the system python3.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

CACHE_DIR = Path.home() / ".cache" / "prompt-composer"
USER_GLOSSARY = Path.home() / ".config" / "prompt-composer" / "glossary.txt"
LOG_ON = Path.home() / ".config" / "prompt-composer" / "refine-log.on"
LOG_FILE = CACHE_DIR / "refine-log.jsonl"
PERSONAL = Path.home() / ".config" / "prompt-composer" / "personal.md"
MODEL = "haiku"

# Dev / terminal vocabulary: Apple ASR turns these into real English words or Chinese
# sound-alikes.
DEV_TERMS = """\
commit ← comet、commet、卡密、康米特、kamit、可密
push ← 普嘘、puch、布希
pull ← pool、普
merge ← 麥奇、murge、merch
rebase ← re base、利貝斯
branch ← 布蘭奇、brunch
deploy ← depore、低破
PR / pull request ← PRR、皮阿
review ← 瑞view、re view
diff ← 迪夫、def
refine ← 瑞fine、re fine
prompt ← 普讓、pronto
repo ← 瑞波、ripple
skill ← 斯Q、school
hook ← 胡克、hulk
mod ← 摸的、mode
terminal ← 特密諾
tab ← 他不
"""

CONTEXT_RULE = (
    "背景：使用者是在對 coding agent 或終端講話（軟體開發、git、Claude Code、Herdr）。"
    "英文字即使是真實單字，只要不符合這個語境，就換成發音或拼法相近的開發術語"
    "（例：comet→commit、brunch→branch、pool→pull）；即使整段只有一兩個字也照這個語境判斷（例：整段只有「Comet」→ commit）。\n"
)

SYSTEM = {
    "clean": (
        "你是語音輸入的校對器。使用者用 Apple 語音辨識口述，內容中英夾雜，"
        "英文術語與人名常被聽成發音相近的中文、亂拼或黏在一起（例：庫伯內提斯→Kubernetes、PostgreSQL 聽成「破斯格瑞」、Type script→TypeScript）。\n"
        + CONTEXT_RULE +
        "請：修正辨識錯誤（優先對照術語表與畫面內容）、補標點、去掉口吃重複與贅字。\n"
        "亂拼的英文要還原成最可能的英文詞或術語（例：depore→deploy、comet→commit），同音錯字依上下文改正（例：這都要完成→這週要完成）。\n"
        "不要回答、執行或評論內容，不要添加原文沒有的資訊；真的猜不出來的詞才保留原樣。\n"
        "輸出：只輸出修正後的文字，繁體中文，英文術語保留原文。"
    ),
    "prompt": (
        "你是語音輸入的校對與改寫器。使用者用 Apple 語音辨識口述要給 coding agent 的指令，內容中英夾雜，"
        "英文術語與人名常被聽成發音相近的中文、亂拼或黏在一起（例：庫伯內提斯→Kubernetes、PostgreSQL 聽成「破斯格瑞」、Type script→TypeScript）。\n"
        + CONTEXT_RULE +
        "請：先修正辨識錯誤（對照術語表與畫面內容），再改寫成清楚、精簡的指令；多個要求用條列。\n"
        "亂拼的英文要還原成最可能的英文詞或術語（例：depore→deploy、comet→commit），同音錯字依上下文改正。\n"
        "不要回答或執行指令本身，不要添加使用者沒說的要求；真的猜不出來的詞才保留原樣。\n"
        "輸出：只輸出改寫後的指令，繁體中文，英文術語保留原文。"
    ),
}


SYSTEM_EN = {
    "clean": (
        "You proofread speech-to-text output from Apple dictation. Technical terms and names are often "
        "misheard as similar-sounding words, misspelled or run together (e.g. cube control→kubectl, "
        "post gress→Postgres).\n"
        "Context: the user is talking to a coding agent or a terminal (software development, git). "
        "A real English word that does not fit this context is replaced by the closest-sounding dev term "
        "(e.g. comet→commit, brunch→branch, pool→pull), even when it is the only word.\n"
        "Fix recognition errors (check the glossary and the screen first), add punctuation, drop fillers "
        "and repetitions. Do not answer, run or comment on the content, and add nothing that was not said; "
        "keep a word as is only when you cannot guess it.\n"
        "Output only the corrected text."
    ),
    "prompt": (
        "You proofread and rewrite speech-to-text output from Apple dictation: an instruction the user is "
        "giving to a coding agent. Technical terms and names are often misheard as similar-sounding words, "
        "misspelled or run together (e.g. cube control→kubectl, post gress→Postgres).\n"
        "Context: software development, git, a terminal. A real English word that does not fit this context "
        "is replaced by the closest-sounding dev term (e.g. comet→commit, brunch→branch, pool→pull).\n"
        "First fix recognition errors (check the glossary and the screen), then rewrite it as a clear, concise "
        "instruction; use a list for several requests. Do not answer or carry out the instruction, and add no "
        "requirement the user did not state.\n"
        "Output only the rewritten instruction."
    ),
}


def personal(zh):
    # The user's own rules and examples, without <!-- comments -->; "" when absent or empty.
    try:
        text = re.sub(r"<!--.*?-->", "", PERSONAL.read_text(encoding="utf-8"), flags=re.S).strip()
    except OSError:
        return ""
    if not text:
        return ""
    head = ("以下是這位使用者的個人偏好與範例，跟上面的一般規則衝突時以這裡為準：" if zh
            else "This user's own preferences and examples; they win over the general rules above:")
    return "\n\n<personal>\n" + head + "\n" + text + "\n</personal>"


def glossary():
    lines = ["# Dev and terminal terms (correct ← often misheard)", DEV_TERMS.strip()]
    try:
        own = USER_GLOSSARY.read_text(encoding="utf-8").strip()
    except OSError:
        own = ""
    if own:
        lines += ["", "# User terms", own]
    return "\n".join(lines) + "\n"


STAGE = CACHE_DIR / "refine.stage"


def stage(name):
    # Current step for the mod's status line (it polls this file while refining).
    try:
        STAGE.write_text(name, encoding="utf-8")
    except OSError:
        pass


def log(**entry):
    # Opt-in record of each run (see the docstring); never fails the rewrite.
    if not LOG_ON.exists():
        return
    try:
        entry = {"time": time.strftime("%Y-%m-%dT%H:%M:%S%z"), **entry}
        with LOG_FILE.open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except OSError:
        pass


def run_claude(system, prompt):
    """Returns (text, model) or raises RuntimeError."""
    cmd = [
        "claude", "-p", "--model", MODEL, "--output-format", "json",
        "--strict-mcp-config", "--tools", "", "--disable-slash-commands",
        "--no-session-persistence", "--setting-sources", "",
        "--system-prompt", system,
    ]
    # Run outside any repo so no CLAUDE.md is picked up.
    r = subprocess.run(cmd, input=prompt, capture_output=True, text=True,
                       cwd=str(CACHE_DIR), timeout=60, env={**os.environ, "LC_CTYPE": "UTF-8"})
    if r.returncode != 0:
        raise RuntimeError(r.stderr or r.stdout or "claude -p failed")
    # JSON output: the text plus the model actually used (the alias "haiku" resolves to an id).
    try:
        res = json.loads(r.stdout)
    except ValueError:
        raise RuntimeError("claude -p: unexpected output: " + r.stdout[-300:])
    if res.get("is_error"):
        raise RuntimeError(str(res.get("result") or "claude -p failed"))
    return str(res.get("result") or "").strip(), ",".join(res.get("modelUsage") or {}) or MODEL


def run_codex(system, prompt, model=None):
    """Returns (text, model) or raises RuntimeError."""
    out = CACHE_DIR / f"codex-{os.getpid()}.txt"
    # --ignore-user-config: no plugins, MCP servers or notify hooks from the user's
    # config.toml (they can start apps and ask for macOS permissions); auth still works.
    cmd = [
        "codex", "exec", "--ignore-user-config", "--ignore-rules", *(["-m", model] if model else []),
        "--skip-git-repo-check", "--ephemeral", "-s", "read-only",
        "--color", "never", "-o", str(out),
        system + "\nDo not run commands or read files; reply with the text only.\n\n" + prompt,
    ]
    # stdin must be closed: codex exec otherwise waits for more input on it.
    # Run outside any repo so no AGENTS.md is picked up.
    try:
        r = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True,
                           cwd=str(CACHE_DIR), timeout=90, env={**os.environ, "LC_CTYPE": "UTF-8"})
        text = out.read_text(encoding="utf-8").strip() if out.exists() else ""
    finally:
        out.unlink(missing_ok=True)
    if r.returncode != 0 or not text:
        raise RuntimeError((r.stderr or r.stdout or "codex exec failed")[-300:])
    used = next((l.split(":", 1)[1].strip() for l in r.stderr.splitlines() if l.startswith("model:")), model or "codex")
    return text, used


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=SYSTEM, default="clean")
    ap.add_argument("--engine", choices=("claude", "codex"), default="claude")
    ap.add_argument("--codex-model")
    ap.add_argument("--locale", default="en-US")
    ap.add_argument("--screen-file")
    ap.add_argument("--log-id", default="")
    ap.add_argument("--feedback", choices=("good", "bad", "undo", "sent"))
    args = ap.parse_args()

    raw = sys.stdin.read().strip()
    # Feedback on an earlier run: one log line with its id (and the sent text, for "sent").
    if args.feedback:
        log(id=args.log_id, feedback=args.feedback, **({"sent": raw} if args.feedback == "sent" else {}))
        return 0
    if not raw:
        return 0

    t0 = time.monotonic()
    parts = ["<glossary>\n" + glossary() + "</glossary>"]
    t1 = time.monotonic()
    pre = Path(args.screen_file) if args.screen_file else None
    if pre and pre.exists():
        ctx = pre.read_text(encoding="utf-8").strip()
    else:
        ctx = ""
    if ctx:
        zh = args.locale.lower().startswith("zh")
        label = "目標 terminal 最近的畫面（只用來判斷在講什麼）：" if zh else "The target terminal's latest screen (only to tell what is being talked about):"
        parts.append("<screen>\n" + label + "\n" + ctx + "\n</screen>")
    parts.append("<transcript>\n" + raw + "\n</transcript>")

    zh = args.locale.lower().startswith("zh")
    own = personal(zh)
    system = (SYSTEM if zh else SYSTEM_EN)[args.mode] + own
    t2 = time.monotonic()
    stage(args.engine)
    try:
        prompt = "\n\n".join(parts)
        text, model = run_codex(system, prompt, args.codex_model) if args.engine == "codex" else run_claude(system, prompt)
    except (RuntimeError, OSError, subprocess.TimeoutExpired) as e:
        log(id=args.log_id, mode=args.mode, engine=args.engine, locale=args.locale, personal=bool(own), screen=ctx, input=raw,
            error=str(e)[-500:], ms=round((time.monotonic() - t2) * 1000))
        sys.stderr.write(str(e))
        return 1
    t3 = time.monotonic()
    log(id=args.log_id, mode=args.mode, engine=args.engine, model=model, locale=args.locale, personal=bool(own), screen=ctx, input=raw,
        output=text, ms=round((t3 - t2) * 1000))
    sys.stdout.write(text + "\n")
    # Timing for the mod's ⏱ line (it reads this line from stderr on success).
    ms = lambda a, b: round((b - a) * 1000)
    sys.stderr.write(f"timing glossary={ms(t0, t1)}ms screen={ms(t1, t2)}ms {args.engine}={ms(t2, t3)}ms model={model}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
