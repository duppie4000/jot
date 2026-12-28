#!/bin/bash
# Refreshes the read-only copy of the notes and lists them.
dir="$HOME/.jot-notes"
cd "$dir" 2>/dev/null || { echo "No notes on this computer yet. Run claude/install.sh from the jot repo."; exit 0; }
if GIT_TERMINAL_PROMPT=0 git -c http.lowSpeedLimit=500 -c http.lowSpeedTime=10 fetch -q --depth 1 origin HEAD 2>/dev/null; then
  git reset -q --hard FETCH_HEAD && git clean -fdq
  echo "Up to date with GitHub."
else
  echo "WARNING: could not reach GitHub, so these notes may be old. Tell the user."
fi
echo "Last change: $(git log -1 --format=%cd --date=format:'%Y-%m-%d %H:%M')"
git -c core.quotePath=false ls-files '*.md' | while IFS= read -r f; do
  echo "$dir/$f ($(grep -cE '^[[:space:]]*[-*+] \[ \] .*[^[:space:]]' "$f") open)"
done
