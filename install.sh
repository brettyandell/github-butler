#!/usr/bin/env bash
# Installs the github-butler skill into an agent's personal skills folder.
#   bash ./install.sh [claude|agents|gemini|antigravity|copilot|all|<absolute path to a skills folder>]
#
#   claude       ~/.claude/skills          Claude Code (terminal, or the Code tab of the Claude desktop app)
#   agents       ~/.agents/skills          Codex and other agents that read ~/.agents/skills
#   gemini       ~/.gemini/skills          Gemini CLI
#   antigravity  ~/.gemini/config/skills   Google Antigravity
#   copilot      ~/.copilot/skills         GitHub Copilot
#   all          every folder above
#
# The default is claude. A custom folder must be a full absolute path (a quoted "~/..." is not expanded).
set -euo pipefail
# -P gives the real folder, so a link the installer was started through can be removed safely.
here="$(cd "$(dirname "$0")" && pwd -P)"
src="$here/skills/github-butler"
name="github-butler"

[ $# -le 1 ] || { echo "Give one target at most (try --help)." >&2; exit 2; }
target="${1:-claude}"
case "$target" in
  -h|--help) sed -n '2,13s/^# \{0,1\}//p' "$0"; exit 0 ;;
  -*) echo "Unknown option: $target (try --help)" >&2; exit 2 ;;
  claude) folders=("$HOME/.claude/skills") ;;
  agents) folders=("$HOME/.agents/skills") ;;
  gemini) folders=("$HOME/.gemini/skills") ;;
  antigravity) folders=("$HOME/.gemini/config/skills") ;;
  copilot) folders=("$HOME/.copilot/skills") ;;
  all) folders=("$HOME/.claude/skills" "$HOME/.agents/skills" "$HOME/.gemini/skills" "$HOME/.gemini/config/skills" "$HOME/.copilot/skills") ;;
  /*|[A-Za-z]:[\\/]*) folders=("$target") ;;
  *) echo "Unknown target: $target. Use claude, agents, gemini, antigravity, copilot, all, or a full absolute path to a skills folder." >&2; exit 2 ;;
esac
[ -f "$src/SKILL.md" ] || { echo "Skill source not found at $src" >&2; exit 1; }

# True when $2 is $1 or one of the folders above it. -ef compares the folders themselves,
# so case, links and junctions in either path do not matter.
within() {
  local p="$1" up
  while :; do
    [ "$p" -ef "$2" ] && return 0
    up="$(dirname -- "$p")"
    [ "$up" = "$p" ] && return 1
    p="$up"
  done
}

for folder in "${folders[@]}"; do
  dst="${folder%/}/$name"
  # Refuse a destination inside the skill before anything is created there.
  near="$folder"
  while [ ! -d "$near" ]; do near="$(dirname -- "$near")"; done
  if within "$(cd "$near" && pwd -P)" "$src"; then
    echo "$folder is inside the skill being installed; choose another folder." >&2
    exit 1
  fi
  mkdir -p -- "$folder"
  # Never remove the copy being installed from, or a folder that holds it (the repo cloned as $dst).
  # A link at the destination is left to rm, which removes the link and not what it points to.
  if [ -e "$dst" ] && [ ! -L "$dst" ] && within "$src" "$dst"; then
    echo "$dst contains the copy being installed from (this repo); move the repo somewhere else, or install to another folder." >&2
    exit 1
  fi
  rm -rf -- "$dst"
  cp -R -- "$src" "$dst"
  echo "Installed to $dst"
done
version="$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$here/package.json" 2>/dev/null | head -n 1)" || version=""
command -v node >/dev/null || echo "Note: Node.js 18+ was not found; the skill's scripts need it (https://nodejs.org)."
command -v gh >/dev/null || echo "Note: the GitHub CLI (gh) was not found; the preview and publish steps need it (https://cli.github.com)."
echo "Start a new session to use it."
echo "$name${version:+ $version}. Created by Brett Yandell"
