#!/bin/bash
set -euo pipefail

REPO="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
FAILED=0
SELF="scripts/security_check.sh"

# Check for identity, credential, and secret leaks in staged diff
PATTERNS=(
  "BEGIN [A-Z ]*PRIVATE KEY"
  "ssh-rsa "
  "ghp_[A-Za-z0-9]{20,}"
  "gho_[A-Za-z0-9]{20,}"
  "sk-[A-Za-z0-9]{20,}"
  "discord\\.com/api/webhooks/"
  "@gmail\\.com"
  "@yahoo\\."
  "@hotmail\\."
  "@outlook\\."
  "@protonmail\\."
  "@proton\\.me"
  "mnemonic"
  "seed phrase"
)

# Optionally load private local-only patterns from an untracked file
EXTRA_PATTERNS_FILE="${SECURITY_EXTRA_PATTERNS_FILE:-$REPO/.security_patterns.local}"
if [ -f "$EXTRA_PATTERNS_FILE" ]; then
  while IFS= read -r line; do
    [[ -z "$line" || "$line" == \#* ]] && continue
    PATTERNS+=("$line")
  done < "$EXTRA_PATTERNS_FILE"
fi

for pattern in "${PATTERNS[@]}"; do
  HITS=$(git -C "$REPO" diff --cached -i -G "$pattern" --name-only 2>/dev/null | grep -v "$SELF" | grep -v ".gitignore" || true)
  if [ -n "$HITS" ]; then
    echo "🔴 BLOCKED: Matched sensitive pattern '$pattern' in staged files: $HITS"
    FAILED=1
  fi
done

# Check for sensitive filenames being staged
SENSITIVE_FILES=(
  ".env"
  ".pem"
  ".key"
  ".secret"
  "keypair.json"
  "alpha-deploy.json"
  ".security_patterns.local"
)

for file in "${SENSITIVE_FILES[@]}"; do
  if git -C "$REPO" diff --cached --name-only 2>/dev/null | grep -v "$SELF" | grep -v ".gitignore" | grep -qF "$file"; then
    echo "🔴 BLOCKED: Sensitive file staged: $file"
    FAILED=1
  fi
done

if [ "$FAILED" -eq 1 ]; then
  echo ""
  echo "❌ Security check FAILED — push blocked"
  echo "Remove sensitive content before pushing"
  exit 1
fi

echo "✅ Security check passed — safe to push"
exit 0
