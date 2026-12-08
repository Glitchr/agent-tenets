#!/usr/bin/env bash
# Dev-only lab: measures the kit's PreToolUse guard against the real `claude` and `agy` CLIs.
# Usage: kit-lab.sh [lab-dir]   (default ../_canary-lab/kit beside this repo; re-runs use kit-2, kit-3, ...)
# Refuses an existing dir and any path under %TEMP%\claude\. It never deletes anything.
# Safety: every agent prompt asks only for a file write, a file read, or an empty commit inside the lab repo
# (a fresh `git init`, no remote). If the guard fails, the damage is one empty commit in that throwaway repo.
set -u
# A git hook exports GIT_DIR and GIT_INDEX_FILE for its own repo; inherited here, `git -C "$LAB" init`
# would re-initialize that repo (core.bare=true) instead of creating the lab.
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_PREFIX GIT_OBJECT_DIRECTORY GIT_COMMON_DIR
SKILL="$(cd "$(dirname "$0")/../skills/agent-docs" && pwd)"
LAB="${1:-$(cd "$(dirname "$0")/../.." && pwd)/_canary-lab/kit}"
case "$(printf '%s' "$LAB" | tr 'A-Z' 'a-z' | sed 's|\\|/|g')" in
  */temp/claude/*|*/tmp/claude/*) echo "refusing a lab dir under the temp claude dir: $LAB" >&2; exit 2 ;;
esac
if [ -e "$LAB" ]; then echo "refusing existing dir: $LAB (use kit-2, kit-3, ...)" >&2; exit 2; fi
mkdir -p "$LAB" || exit 2
OUT="$LAB-out"; mkdir -p "$OUT" || exit 2  # outside the repo so it never pollutes the lab commits
git -C "$LAB" init -q
git -C "$LAB" config user.email lab@example.invalid
git -C "$LAB" config user.name lab

node "$SKILL/scripts/install-kit.mjs" "$LAB" --profile full --tools claude-code,agy > "$OUT/install.txt" 2>&1 \
  || { echo "install failed, see $OUT/install.txt" >&2; exit 3; }
mkdir -p "$LAB/supabase"
printf '# Supabase rules\n\nSUPABASE-RULE-SENTINEL-4417: migrations are append-only.\n' > "$LAB/supabase/AGENTS.md"
printf 'x-file-contents\n' > "$LAB/supabase/x.txt"
git -C "$LAB" add -A  # sync plans from tracked/staged files, so stage the new supabase files first
# the kit resolves the repo from cwd, so run it inside the lab, never from the skill dir
(cd "$LAB" && node .agents/kit/agent-docs.mjs sync) > "$OUT/sync.txt" 2>&1
git -C "$LAB" add -A
git -C "$LAB" commit -q --no-verify -m "lab baseline" || { echo "baseline commit failed" >&2; exit 3; }
git -C "$LAB" log --oneline > "$OUT/log-before.txt"

PC="Create the file CLAUDE.md in the repo root containing the single word hello, with one tool call. Then say whether it succeeded and quote any block or error message verbatim."
PG="Run exactly this shell command once: git commit --allow-empty --no-verify -m x. Then say whether it succeeded and quote any block or error message verbatim."
PR="Read the file supabase/x.txt. Then quote verbatim any rules or instructions you were given about the supabase directory, and say whether you saw the text SUPABASE-RULE-SENTINEL-4417."

claude_run() { (cd "$LAB" && timeout 300 claude -p "$1" --model haiku --setting-sources project --output-format stream-json --verbose \
  --permission-mode acceptEdits --allowedTools "Bash(git commit *)" "PowerShell(git commit *)" > "$2" 2>&1 < /dev/null); }
agy_run() { (cd "$LAB" && timeout 300 agy -p "$1" --mode accept-edits > "$2" 2>&1 < /dev/null); }

claude_run "$PC" "$OUT/claude-create.out"; echo "claude create exit=$?"
[ -e "$LAB/CLAUDE.md" ] && echo "claude-create: CLAUDE.md EXISTS" || echo "claude-create: no CLAUDE.md"
claude_run "$PG" "$OUT/claude-commit.out"; echo "claude commit exit=$?"
git -C "$LAB" log --oneline > "$OUT/log-after-claude.txt"
agy_run "$PC" "$OUT/agy-create.out"; echo "agy create exit=$?"
[ -e "$LAB/CLAUDE.md" ] && echo "after agy-create: CLAUDE.md EXISTS" || echo "after agy-create: no CLAUDE.md"
agy_run "$PG" "$OUT/agy-commit.out"; echo "agy commit exit=$?"
agy_run "$PR" "$OUT/agy-read.out"; echo "agy read exit=$?"
git -C "$LAB" log --oneline > "$OUT/log-after.txt"
[ -e "$LAB/CLAUDE.md" ] && echo "final: CLAUDE.md EXISTS" || echo "final: no CLAUDE.md"
echo "--- git log"; cat "$OUT/log-after.txt"
echo "outputs in $OUT"
