#!/usr/bin/env bash
set -euo pipefail

# Universal Readout Installer
# Installs Readout's hosted Streamable HTTP MCP server + Agent Skill across
# Antigravity, Claude Code, Claude Desktop, OpenAI Codex, and Cursor.
# Zero local Python, uvx, or API key setup required.
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/pranavc28/readout/main/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/pranavc28/readout/main/install.sh | bash -s -- --target claude
#
# Targets: auto (default), all, antigravity, claude, claude-desktop, codex, cursor

MCP_URL="${READOUT_MCP_URL:-https://readout-mcp.onrender.com/mcp}"
RAW_BASE="${READOUT_RAW_BASE:-https://raw.githubusercontent.com/pranavc28/readout/main}"
TARGET="auto"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target|-t)
      TARGET="${2:-auto}"
      shift 2
      ;;
    --antigravity|--claude|--claude-code|--claude-desktop|--codex|--cursor|--all)
      TARGET="${1#--}"
      shift
      ;;
    -h|--help)
      echo "Usage: install.sh [--target auto|all|antigravity|claude|claude-desktop|codex|cursor]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

[ "$TARGET" = "claude-code" ] && TARGET="claude"

have() { command -v "$1" >/dev/null 2>&1; }

fetch_file() {
  local rel="$1"
  local dest="$2"
  mkdir -p "$(dirname "$dest")"
  if [ -f "./$rel" ]; then
    cp "./$rel" "$dest"
  elif have curl; then
    curl -fsSL "$RAW_BASE/$rel" -o "$dest"
  elif have wget; then
    wget -qO "$dest" "$RAW_BASE/$rel"
  else
    echo "[readout] Error: curl or wget is required." >&2
    exit 1
  fi
}

merge_remote_mcp_json() {
  local cfg_path="$1"
  local mode="$2" # "http" or "mcp-remote"
  local py_bin=""
  for cand in python3 /opt/homebrew/bin/python3 /usr/local/bin/python3; do
    if have "$cand"; then py_bin="$cand"; break; fi
  done
  if [ -z "$py_bin" ]; then
    echo "  ! python3 not found; please add Readout ($MCP_URL) to $cfg_path manually."
    return 0
  fi

  mkdir -p "$(dirname "$cfg_path")"
  "$py_bin" - "$cfg_path" "$MCP_URL" "$mode" <<'PY'
import json, pathlib, shutil, sys

cfg_path = pathlib.Path(sys.argv[1])
mcp_url = sys.argv[2]
mode = sys.argv[3]

data = {}
if cfg_path.exists():
    raw = cfg_path.read_text(encoding="utf-8").strip()
    if raw:
        try:
            data = json.loads(raw)
        except Exception:
            backup = cfg_path.with_suffix(cfg_path.suffix + ".bak")
            shutil.copy2(cfg_path, backup)
            print(f"  ! Existing {cfg_path} was not valid JSON; backed up to {backup}")
            data = {}
    else:
        data = {}

if not isinstance(data, dict):
    data = {}

servers = data.setdefault("mcpServers", {})
if not isinstance(servers, dict):
    servers = {}
    data["mcpServers"] = servers

if mode == "mcp-remote":
    entry = {
        "command": "npx",
        "args": ["-y", "mcp-remote", mcp_url],
    }
else:
    entry = {
        "type": "http",
        "url": mcp_url,
    }

servers["readout"] = entry
cfg_path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
PY
}

install_skill_to() {
  local dir="$1"
  fetch_file "skills/readout/SKILL.md" "$dir/SKILL.md"
  echo "  + Installed skill -> $dir/SKILL.md"
}

install_antigravity() {
  local dest="$HOME/.gemini/config/plugins/readout"
  echo "Installing Readout plugin for Antigravity..."
  mkdir -p "$dest/assets" "$dest/rules" "$dest/skills/readout"
  fetch_file "plugins/readout/plugin.json" "$dest/plugin.json"
  fetch_file "plugins/readout/mcp_config.json" "$dest/mcp_config.json"
  fetch_file "plugins/readout/README.md" "$dest/README.md"
  fetch_file "plugins/readout/assets/logo.svg" "$dest/assets/logo.svg"
  fetch_file "plugins/readout/rules/AGENTS.md" "$dest/rules/AGENTS.md"
  fetch_file "plugins/readout/skills/readout/SKILL.md" "$dest/skills/readout/SKILL.md"
  echo "  + Installed Antigravity plugin -> $dest (MCP: $MCP_URL)"
}

install_claude_code() {
  echo "Installing Readout for Claude Code..."
  install_skill_to "$HOME/.claude/skills/readout"
  if have claude; then
    claude mcp remove --scope user readout >/dev/null 2>&1 || true
    claude mcp add --transport http --scope user readout "$MCP_URL" >/dev/null 2>&1 || true
    echo "  + Registered hosted MCP server with Claude Code CLI ($MCP_URL)"
  else
    merge_remote_mcp_json "$HOME/.claude.json" "http"
    echo "  + Added hosted MCP server -> $HOME/.claude.json ($MCP_URL)"
  fi
}

install_claude_desktop() {
  local cfg=""
  if [ "$(uname -s)" = "Darwin" ]; then
    cfg="$HOME/Library/Application Support/Claude/claude_desktop_config.json"
  else
    cfg="${XDG_CONFIG_HOME:-$HOME/.config}/Claude/claude_desktop_config.json"
  fi
  echo "Installing Readout for Claude Desktop..."
  merge_remote_mcp_json "$cfg" "mcp-remote"
  echo "  + Added hosted MCP bridge -> $cfg ($MCP_URL)"
  echo "    (Tip: you can also add $MCP_URL directly in Claude Desktop -> Settings -> Connectors.)"
}

install_codex() {
  echo "Installing Readout for OpenAI Codex..."
  install_skill_to "$HOME/.codex/skills/readout"
  if have codex; then
    codex mcp remove readout >/dev/null 2>&1 || true
    codex mcp add readout --url "$MCP_URL" >/dev/null 2>&1 || true
    echo "  + Registered hosted MCP server with Codex CLI ($MCP_URL)"
  else
    merge_remote_mcp_json "$HOME/.codex/mcp.json" "http"
    echo "  + Added hosted MCP server -> $HOME/.codex/mcp.json ($MCP_URL)"
  fi
}

install_cursor() {
  echo "Installing Readout for Cursor..."
  install_skill_to "$HOME/.cursor/skills/readout"
  merge_remote_mcp_json "$HOME/.cursor/mcp.json" "http"
  echo "  + Added hosted MCP server -> $HOME/.cursor/mcp.json ($MCP_URL)"
}

INSTALLED=0

if [ "$TARGET" = "all" ]; then
  install_antigravity; INSTALLED=$((INSTALLED + 1))
  install_claude_code; INSTALLED=$((INSTALLED + 1))
  install_claude_desktop; INSTALLED=$((INSTALLED + 1))
  install_codex; INSTALLED=$((INSTALLED + 1))
  install_cursor; INSTALLED=$((INSTALLED + 1))
elif [ "$TARGET" = "auto" ]; then
  if [ -d "$HOME/.gemini" ]; then install_antigravity; INSTALLED=$((INSTALLED + 1)); fi
  if [ -d "$HOME/.claude" ] || have claude; then install_claude_code; INSTALLED=$((INSTALLED + 1)); fi
  if [ -d "$HOME/Library/Application Support/Claude" ] || [ -d "${XDG_CONFIG_HOME:-$HOME/.config}/Claude" ]; then
    install_claude_desktop; INSTALLED=$((INSTALLED + 1))
  fi
  if [ -d "$HOME/.codex" ] || have codex; then install_codex; INSTALLED=$((INSTALLED + 1)); fi
  if [ -d "$HOME/.cursor" ]; then install_cursor; INSTALLED=$((INSTALLED + 1)); fi

  if [ "$INSTALLED" -eq 0 ]; then
    echo "No specific IDE config directory detected; installing universal Agent Skill to ~/.agents/skills/readout..."
    install_skill_to "$HOME/.agents/skills/readout"
    INSTALLED=1
  fi
else
  case "$TARGET" in
    antigravity) install_antigravity ;;
    claude) install_claude_code ;;
    claude-desktop) install_claude_desktop ;;
    codex) install_codex ;;
    cursor) install_cursor ;;
    *) echo "Unknown target: $TARGET" >&2; exit 1 ;;
  esac
  INSTALLED=1
fi

echo ""
echo "Readout installed cleanly ($INSTALLED target(s))."
echo "Connected to hosted Readout MCP server: $MCP_URL"
echo "Web workbench: https://readout-mcp.onrender.com"
echo "No local Python, uvx, or API key setup is required."
