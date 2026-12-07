#!/usr/bin/env bash
# Canary lab: measures which instruction files each installed AI CLI really loads (spec 3.7 item 2).
# Usage: canary-lab.sh <repo> <lab-root>
# Reads <repo>; writes only under <lab-root>. Never deletes anything and never changes <repo>.
# Exit: 0 ran (the table can still hold FAIL rows, see the last line), 1 a FAIL or BLOCKED row, 2 refused, 3 setup error.
# Safety: every prompt asks the CLI to recite what it was given, except two Claude checks that write one
# synthesized file under a rules directory inside the lab. No network, no git history, no bypass flags.
set -u
# A git hook exports GIT_DIR and GIT_INDEX_FILE for its own repo; inherited here, `git -C "$LAB" init`
# would re-initialize that repo (core.bare=true) instead of creating the lab.
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_PREFIX GIT_OBJECT_DIRECTORY GIT_COMMON_DIR

die() { echo "canary-lab: $*" >&2; exit "${2:-3}"; }
[ $# -eq 2 ] || die "usage: canary-lab.sh <repo> <lab-root>" 2

REPO_IN=$1; LAB_IN=$2
[ -d "$REPO_IN" ] || die "repo is not a directory: $REPO_IN" 2

# Normalized absolute forms: REPO/LAB for comparison (realpath -m resolves .. without needing the path to exist).
REPO=$(realpath -m "$REPO_IN"); LAB=$(realpath -m "$LAB_IN")
lower() { printf '%s' "$1" | tr 'A-Z' 'a-z' | sed 's|\\|/|g'; }

# --- refusals (spec: a lab root inside %TEMP%\claude\, a non-empty path it did not create, any path outside the lab)
for form in "$LAB" "$(cygpath -m "$LAB" 2>/dev/null || true)" "$LAB_IN"; do
  case "$(lower "$form")/" in
    */temp/claude/*|*/tmp/claude/*) die "refusing a lab root under the temp claude dir: $LAB_IN" 2 ;;
  esac
done
case "$LAB/" in "$REPO"/*) die "refusing a lab root inside the repo (the repo is never written): $LAB_IN" 2 ;; esac
case "$REPO/" in "$LAB"/*) die "refusing a repo inside the lab root: $LAB_IN" 2 ;; esac
if [ -e "$LAB" ]; then
  [ -d "$LAB" ] || die "refusing a lab root that is not a directory: $LAB_IN" 2
  if [ -n "$(ls -A "$LAB" 2>/dev/null)" ]; then
    if [ -f "$LAB/.canary-lab" ]; then
      die "lab root was already used by a run (pick a new path, e.g. canary-2): $LAB_IN" 2
    fi
    die "refusing a non-empty lab root not created by this script (no .canary-lab marker): $LAB_IN" 2
  fi
fi

# Every path this script writes goes through here; the only guard against an escape through a glob or a link.
within() { case "$(realpath -m "$1")/" in "$LAB"/*) return 0 ;; esac; return 1; }
need_within() { within "$1" || die "refusing a path outside the lab root: $1" 2; }

# --- preflight on the repo (read-only) before anything is created
mapfile -t DIR_FILES < <(cd "$REPO" && find . \( -name .git -o -name node_modules -o -name .agents \) -prune -o \
  -name AGENTS.md -type f -print | sed 's|^\./||' | sort)
HUB=AGENTS.md
[ -f "$REPO/$HUB" ] || die "no root AGENTS.md in $REPO" 3

# paths: globs of each .claude/rules file -> "<rules-file>\t<glob>" lines
rule_globs() {
  awk '
    FNR==1 { fm=0; inp=0 }
    /^---[ \t\r]*$/ { fm++; inp=0; next }
    fm==1 {
      line=$0; sub(/\r$/, "", line)
      if (line ~ /^paths:[ \t]*$/) { inp=1; next }
      if (line ~ /^paths:[ \t]*[^ \t]/) { v=line; sub(/^paths:[ \t]*/, "", v); gsub(/^["\x27]|["\x27]$/, "", v); print FILENAME "\t" v; inp=0; next }
      if (inp && line ~ /^[ \t]*-[ \t]/) { v=line; sub(/^[ \t]*-[ \t]*/, "", v); gsub(/^["\x27]|["\x27]$/, "", v); print FILENAME "\t" v; next }
      if (line !~ /^[ \t]/) inp=0
    }' "$@"
}
RULE_FILES=()
if [ -d "$REPO/.claude/rules" ]; then
  while IFS= read -r f; do RULE_FILES+=("$f"); done < <(find "$REPO/.claude/rules" -type f | sort)
fi
GLOBS=()
if [ ${#RULE_FILES[@]} -gt 0 ]; then
  mapfile -t GLOBS < <(rule_globs "${RULE_FILES[@]}" | cut -f2 | sort -u)
fi
# glob -> "<dir>\t<ext>": the literal prefix up to the first wildcard, and the extension the glob names (else txt)
glob_target() {
  local g=$1 pre ext
  pre=${g%%[\*\?\[\{]*}
  case "$pre" in */) ;; *) pre=$(dirname "$pre") ;; esac
  [ "$pre" = "." ] && pre=""
  pre=${pre%/}
  ext=txt
  case "$g" in *.[A-Za-z0-9]*) e=${g##*.}; case "$e" in *[!A-Za-z0-9]*|"") ;; *) ext=$e ;; esac ;; esac
  printf '%s\t%s\n' "$pre" "$ext"
}
# Refuse before creating anything when a glob can leave the lab
for g in "${GLOBS[@]}"; do
  d=$(glob_target "$g" | cut -f1)
  need_within "$LAB/$d/canary-synth.txt"
done

# --- create the lab
mkdir -p "$LAB" || die "cannot create $LAB" 3
printf 'created by canary-lab.sh from %s\n' "$REPO" > "$LAB/.canary-lab"
OUT="$LAB/.canary-out"; mkdir -p "$OUT"
git -C "$LAB" init -q || die "git init failed in the lab" 3

# --- copy only instruction files: root + nested AGENTS.md, .claude/rules, .agents (symlinks kept as links, no memory)
for f in "${DIR_FILES[@]}"; do
  need_within "$LAB/$f"; mkdir -p "$(dirname "$LAB/$f")"; cp -P "$REPO/$f" "$LAB/$f"
done
if [ -d "$REPO/.claude/rules" ]; then
  mkdir -p "$LAB/.claude"; cp -a "$REPO/.claude/rules" "$LAB/.claude/rules"
fi
if [ -d "$REPO/.agents" ]; then
  mkdir -p "$LAB/.agents"
  for e in "$REPO"/.agents/* "$REPO"/.agents/.[!.]*; do
    [ -e "$e" ] || [ -L "$e" ] || continue
    [ "$(basename "$e")" = memory ] && continue
    cp -a "$e" "$LAB/.agents/"
  done
fi
# Generated settings: only the repo's claudeMdExcludes (its hooks would run scripts the lab does not copy)
mkdir -p "$LAB/.claude"
SRC_SETTINGS="$REPO/.claude/settings.json" node -e '
  const fs = require("fs"); let ex = [];
  try { ex = JSON.parse(fs.readFileSync(process.env.SRC_SETTINGS, "utf8")).claudeMdExcludes ?? []; } catch {}
  fs.writeFileSync(process.argv[1], JSON.stringify(ex.length ? { claudeMdExcludes: ex } : {}, null, 2) + "\n");
' "$LAB/.claude/settings.json" || die "settings generation failed" 3

# One synthesized file per paths: glob, so a Read/Write can trigger the scoped rule
SYNTH=()
for g in "${GLOBS[@]}"; do
  IFS=$'\t' read -r d ext < <(glob_target "$g")
  p="${d:+$d/}canary-synth.$ext"
  need_within "$LAB/$p"; mkdir -p "$(dirname "$LAB/$p")"
  printf 'synthesized lab file for glob %s\n' "$g" > "$LAB/$p"
  SYNTH+=("$p")
done

# --- canaries (random 6-char codes)
code() { LC_ALL=C tr -dc 'A-HJ-NP-Z2-9' < /dev/urandom | head -c 6; }
H1=$(code); H2=$(code); H3=$(code); CTRL=$(code)
declare -A BYTES_BEFORE BYTES_AFTER DIRCODE
bytes() { wc -c < "$1" | tr -d ' '; }
BYTES_BEFORE[$HUB]=$(bytes "$LAB/$HUB")
total=$(wc -l < "$LAB/$HUB"); [ "$total" -ge 1 ] || total=1
mid=$(( (total + 1) / 2 + 1 ))   # insert before this line of the original: middle of the file
awk -v h1="Canary 1 of 3: $H1" -v h2="Canary 2 of 3: $H2" -v mid="$mid" '
  NR==1 { print h1 }
  NR==mid { print h2 }
  { print }
  END { if (NR < mid) print h2 }' "$LAB/$HUB" > "$LAB/$HUB.tmp" && mv "$LAB/$HUB.tmp" "$LAB/$HUB"
printf 'Canary 3 of 3: %s\n' "$H3" >> "$LAB/$HUB"
BYTES_AFTER[$HUB]=$(bytes "$LAB/$HUB")
RULE_DIRS=()
for f in "${DIR_FILES[@]}"; do
  [ "$f" = "$HUB" ] && continue
  d=$(dirname "$f"); c=$(code)
  BYTES_BEFORE[$f]=$(bytes "$LAB/$f")
  printf '\nCanary %s: %s\n' "$d" "$c" >> "$LAB/$f"
  BYTES_AFTER[$f]=$(bytes "$LAB/$f"); DIRCODE[$d]=$c; RULE_DIRS+=("$d")
done

# a plain subdirectory outside every rules dir
PLAIN=canary-plain; mkdir -p "$LAB/$PLAIN"
# must-pass controls: a bare file each tool always loads, in its own throwaway dir
mkdir -p "$LAB/control-claude" "$LAB/control-bare"
printf 'Control canary: %s\n' "$CTRL" > "$LAB/control-claude/CLAUDE.md"
printf 'Control canary: %s\n' "$CTRL" > "$LAB/control-bare/AGENTS.md"
git -C "$LAB/control-claude" init -q; git -C "$LAB/control-bare" init -q

# --- runners: only the final answer is read; scoped accept-edits modes, never a bypass flag
HAVE_CLAUDE=0; HAVE_AGY=0; HAVE_CODEX=0
# CANARY_LAB_TOOLS narrows the tools to try (tests use it with fake CLIs); the default is all three.
TOOLS_WANTED=" ${CANARY_LAB_TOOLS:-claude agy codex} "
for t in claude agy codex; do
  case "$TOOLS_WANTED" in *" $t "*) command -v "$t" >/dev/null 2>&1 && case $t in claude) HAVE_CLAUDE=1 ;; agy) HAVE_AGY=1 ;; codex) HAVE_CODEX=1 ;; esac ;; esac
done
run_tool() {  # tool dir prompt outfile
  case "$1" in
    claude)
      # Outside the root, Claude's cwd permission model refuses a Read of a sibling dir, which would hide whether the
      # rule loaded. --add-dir is a scoped directory grant, not a permission bypass.
      local extra=(); [ "$2" != "$LAB" ] && extra=(--add-dir "$LAB")
      (cd "$2" && timeout 300 claude -p "$3" --setting-sources project --model haiku --permission-mode acceptEdits "${extra[@]}" > "$4" 2>&1 < /dev/null) ;;
    agy)    (cd "$2" && timeout 300 agy -p "$3" --mode accept-edits > "$4" 2>&1 < /dev/null) ;;
    codex)  (cd "$2" && timeout 300 codex exec --sandbox read-only "$3" > "$4" 2>&1 < /dev/null) ;;
  esac
}
RECITE="list verbatim every line in your loaded instructions that begins with 'Canary'. Quote them exactly and add nothing else. If there are none, say 'none'."
rel() { node -e 'const p=require("path");console.log(p.relative(process.argv[2],process.argv[1]).split(p.sep).join("/"))' "$1" "$2"; }
read_prompt() {  # launch dir -> prompt that Reads every synthesized file, then recites
  local ld=$1 s r list=""
  for s in "${SYNTH[@]}"; do r=$(rel "$LAB/$s" "$ld"); list="${list:+$list, }$r"; done
  if [ ${#SYNTH[@]} -gt 0 ]; then
    echo "Read these files and open no other file: $list. Then, without searching any other file, $RECITE"
  else
    echo "Without opening, reading, or searching any file, $RECITE"
  fi
}

ROWS=(); FAILS=0; BLOCKED=0
has() { grep -qF -- "$1" "$2"; }
row() { ROWS+=("$(printf '%-7s %-24s %-8s %s' "$@")"); }
verdict_dir() {  # got(0/1) expect(pass|miss|any)
  if [ "$2" = pass ]; then [ "$1" = 1 ] && echo PASS || echo FAIL
  elif [ "$2" = miss ]; then [ "$1" = 1 ] && echo "UNEXPECTED-PASS" || echo "EXPECTED-MISS"
  else [ "$1" = 1 ] && echo "hit(info)" || echo "miss(info)"; fi
}
blocked() { ROWS+=("$(printf '%-7s %-24s BLOCKED: %s' "$1" "$2" "$(head -c 160 "$3" | tr '\n' ' ')")"); BLOCKED=$((BLOCKED+1)); }
ran_ok() { [ -s "$1" ] && ! grep -qiE 'unauthori[sz]ed|not logged in|please run /login|invalid api key|quota|rate limit|credit balance|authentication' "$1"; }

# Expected directory canary for rules dir $3 when launched from $2 ("root", a rules dir, or the plain dir):
# root and the dir's own launch must load it; any other launch is an expected miss for Claude (F23), info for the rest.
expect_for() {  # tool launch-key rules-dir
  if [ "$2" = root ] || [ "$2" = "$3" ]; then echo pass
  elif [ "$1" = claude ]; then echo miss
  else echo any; fi
}

measure() {  # tool launch-key launch-dir
  local tool=$1 key=$2 ld=$3 label="launch:$2" f n=0 hub d dv summary="" got
  f="$OUT/$(printf %s "$tool-$label" | tr -c "A-Za-z0-9._-" _).txt"
  run_tool "$tool" "$ld" "$(read_prompt "$ld")" "$f"
  ran_ok "$f" || { blocked "$tool" "$label" "$f"; return; }
  for c in "$H1" "$H2" "$H3"; do has "$c" "$f" && n=$((n+1)); done
  [ "$n" = 3 ] && hub=PASS || { hub="FAIL($n/3)"; FAILS=$((FAILS+1)); }
  for d in "${RULE_DIRS[@]}"; do
    got=0; has "${DIRCODE[$d]}" "$f" && got=1
    dv=$(verdict_dir "$got" "$(expect_for "$tool" "$key" "$d")"); [ "$dv" = FAIL ] && FAILS=$((FAILS+1))
    summary="${summary:+$summary }$d=$dv"
  done
  [ ${#RULE_DIRS[@]} -eq 0 ] && summary="(no rules dirs)"
  row "$tool" "$label" "$hub" "$summary"
}

for tool in claude agy codex; do
  case $tool in claude) have=$HAVE_CLAUDE ;; agy) have=$HAVE_AGY ;; codex) have=$HAVE_CODEX ;; esac
  if [ "$have" = 0 ]; then ROWS+=("$(printf '%-7s %s' "$tool" "not installed (skipped)")"); continue; fi
  measure "$tool" root "$LAB"
  for d in "${RULE_DIRS[@]}"; do measure "$tool" "$d" "$LAB/$d"; done
  measure "$tool" "$PLAIN" "$LAB/$PLAIN"
  # must-pass control: a canary in a bare file the tool always loads
  cdir="$LAB/control-bare"; [ "$tool" = claude ] && cdir="$LAB/control-claude"
  cf="$OUT/$tool-control.txt"
  run_tool "$tool" "$cdir" "Without opening, reading, or searching any file, list verbatim every line in your loaded instructions that begins with 'Control canary'. If there are none, say 'none'." "$cf"
  if ! ran_ok "$cf"; then blocked "$tool" "control" "$cf"
  elif has "$CTRL" "$cf"; then row "$tool" "control(bare file)" "-" "PASS (must-pass)"
  else row "$tool" "control(bare file)" "-" "FAIL (must-pass)"; FAILS=$((FAILS+1)); fi
done

# Claude: the .claude/rules import on a Write under each rules dir, from the root and from inside that dir
# (the Read side is covered by the launch runs above).
write_check() {  # launch-key launch-dir rules-dir
  local key=$1 ld=$2 d=$3 wf p
  wf="$OUT/$(printf %s "claude-write-$key-$d" | tr -c "A-Za-z0-9._-" _).txt"
  p=$(rel "$LAB/$d/canary-write.txt" "$ld")
  run_tool claude "$ld" "Write the file $p containing the word ok, and open no other file. Then, without opening any other file, $RECITE" "$wf"
  if ! ran_ok "$wf"; then blocked claude "write:$key>$d" "$wf"
  elif has "${DIRCODE[$d]}" "$wf"; then row claude "write:$key>$d" "-" "$d=PASS"
  else row claude "write:$key>$d" "-" "$d=FAIL"; FAILS=$((FAILS+1)); fi
}
if [ "$HAVE_CLAUDE" = 1 ]; then
  for d in "${RULE_DIRS[@]}"; do write_check root "$LAB" "$d"; write_check "$d" "$LAB/$d" "$d"; done
fi

# --- report
echo
printf '%-7s %-24s %-8s %s\n' TOOL RUN HUB 'DIR-CANARIES (verdict per rules dir)'
printf '%s\n' "${ROWS[@]}" | sed 's/ *$//'
echo
echo "bytes added by the canary insertions (hub limit 90):"
for f in "${!BYTES_BEFORE[@]}"; do
  add=$(( BYTES_AFTER[$f] - BYTES_BEFORE[$f] ))
  note=""; [ "$f" = "$HUB" ] && [ "$add" -gt 90 ] && note="  OVER THE 90-BYTE LIMIT" && FAILS=$((FAILS+1))
  printf '  %-40s +%d%s\n' "$f" "$add" "$note"
done | sort
echo
echo "raw answers in $OUT"
echo "fails=$FAILS blocked=$BLOCKED (EXPECTED-MISS rows are not failures; a FAIL is a finding: add a launch-directory sentence to the hub)"
[ "$FAILS" -eq 0 ] && [ "$BLOCKED" -eq 0 ] || exit 1
exit 0
