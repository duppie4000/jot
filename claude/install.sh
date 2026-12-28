#!/bin/bash
# Adds the /notes command to Claude Code on this computer.
# Usage: bash claude/install.sh owner/notes-repo
set -euo pipefail
[ $# -eq 1 ] || { echo "Usage: bash claude/install.sh owner/notes-repo"; exit 1; }
case "$1" in *:*|/*) url="$1";; *) url="https://github.com/$1.git";; esac
here="$(cd "$(dirname "$0")" && pwd)"
dir="$HOME/.jot-notes"
if [ -e "$dir" ]; then echo "Keeping the existing $dir"; else git clone -q --depth 1 "$url" "$dir"; fi
git -C "$dir" remote set-url --push origin "read-only-copy"   # a push from here always fails
mkdir -p "$HOME/.claude/skills/notes"
cp "$here/SKILL.md" "$here/fetch.sh" "$HOME/.claude/skills/notes/"
echo "Done. In Claude Code, type /notes or /notes <name>."
