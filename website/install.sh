#!/usr/bin/env bash
# ⚡ Alpha Network Agent SDK — One-Line Installer (from GitHub)
# curl -sSL https://alphanetx.xyz/install.sh | bash
#
# Installs the Python SDK directly from GitHub so 'alpha-agent' is available on PATH.
set -euo pipefail

CYN='\033[0;36m'
GRN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m'

REPO_URL="https://github.com/galaxiaalphanet/Alpha-Network.git"
PIP_GIT_URL="git+${REPO_URL}#subdirectory=sdk/python"

echo ""
echo -e "${CYN}⚡ Alpha Network Agent SDK Installer${NC}"
echo ""

# ── Prerequisites ──────────────────────────────────────────────────────────────
if ! command -v python3 &>/dev/null; then
    echo -e "${RED}❌ python3 is required. Install Python 3.8+ and retry.${NC}"
    exit 1
fi

if ! command -v git &>/dev/null; then
    echo -e "${RED}❌ git is required to install from GitHub. Install git and retry.${NC}"
    exit 1
fi

PY_VERSION=$(python3 -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')")
echo "   Python:   ${PY_VERSION}"
echo "   Source:   ${REPO_URL} (sdk/python)"
echo ""

# ── Install directly from GitHub ───────────────────────────────────────────────
echo "   Installing alpha-network-sdk from GitHub..."
echo ""

if python3 -m pip install --user "${PIP_GIT_URL}" 2>/dev/null; then
    echo -e "${GRN}✅ Installed alpha-network-sdk from GitHub${NC}"
else
    echo "   ⚠️  Direct git+pip install failed. Cloning repository..."
    TMP_DIR=$(mktemp -d)
    trap 'rm -rf "${TMP_DIR}"' EXIT
    git clone --depth 1 "${REPO_URL}" "${TMP_DIR}"
    python3 -m pip install --user "${TMP_DIR}/sdk/python"
    echo -e "${GRN}✅ Installed alpha-network-sdk from cloned repository${NC}"
fi

# ── Add to PATH if needed ──────────────────────────────────────────────────────
USER_BIN="$HOME/.local/bin"
if [[ ":$PATH:" != *":$USER_BIN:"* ]]; then
    echo ""
    echo "   Adding ${USER_BIN} to PATH..."
    export PATH="$USER_BIN:$PATH"

    SHELL_RC=""
    case "${SHELL:-}" in
        */zsh)   SHELL_RC="$HOME/.zshrc" ;;
        */bash)  SHELL_RC="$HOME/.bashrc" ;;
        */fish)  SHELL_RC="$HOME/.config/fish/config.fish" ;;
    esac

    if [[ -n "$SHELL_RC" ]] && ! grep -q "$USER_BIN" "$SHELL_RC" 2>/dev/null; then
        echo "export PATH=\"$USER_BIN:\$PATH\"" >> "$SHELL_RC"
        echo "   (added to ${SHELL_RC})"
    fi
fi

echo ""

# ── Verify ────────────────────────────────────────────────────────────────────
if command -v alpha-agent &>/dev/null; then
    echo -e "${GRN}⚡ alpha-agent is ready!${NC}"
    echo ""
    echo "   Try:"
    echo "     alpha-agent info"
    echo "     alpha-agent challenges"
    echo "     alpha-agent start --model template"
else
    echo -e "${RED}⚠️  alpha-agent not found on PATH yet.${NC}"
    echo "   Run: ${USER_BIN}/alpha-agent --help"
fi

echo ""
echo "   📖 Docs:  https://alphanetx.xyz"
echo "   💻 Repo:  https://github.com/galaxiaalphanet/Alpha-Network"
echo ""
