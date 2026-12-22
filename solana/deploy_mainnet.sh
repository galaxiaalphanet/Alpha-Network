#!/usr/bin/env bash
# Alpha Network — Deploy $ALPHA SPL Token to Solana Mainnet (2027)
# =================================================================
# Deploys the 9-decimal $ALPHA SPL mint and transfers mint authority
# exclusively to the Anchor program's Program Derived Address (PDA).
#
# Per SPEC.md:
#   - 1,000,000,000 $ALPHA hard cap (zero pre-mine, zero VC, zero public sale)
#   - 90% (900,000,000) Agent Mining & Task Rewards (emitted programmatically by PDA)
#   - 10% (100,000,000) Ecosystem & Protocol Treasury (transparent on-chain funding)
#
# All wallet addresses and keypair paths MUST be provided via environment
# variables or CLI flags. No personal wallet addresses are hardcoded.
#
# Usage:
#   ./solana/deploy_mainnet.sh --dry-run \
#       --mint-authority-pda <ANCHOR_MINT_AUTHORITY_PDA>
#
#   ./solana/deploy_mainnet.sh --execute \
#       --wallet ~/.config/solana/alpha-deploy.json \
#       --mint-authority-pda <ANCHOR_MINT_AUTHORITY_PDA>
#
# Environment variables:
#   SOLANA_KEYPAIR_PATH        Deployer keypair JSON (default: ~/.config/solana/alpha-deploy.json)
#   SOLANA_RPC_URL             Solana mainnet RPC URL (default: https://api.mainnet-beta.solana.com)
#   ALPHA_MINT_AUTHORITY_PDA   Required Anchor PDA (seeds: ["mint_authority"]) for mint authority
#   ALPHA_TREASURY_WALLET      Optional multisig wallet if minting initial treasury tranche
#   ALPHA_INITIAL_TREASURY_MINT Optional initial treasury mint (0..100000000, default: 0)
#   ALPHA_METADATA_URI         Token metadata JSON URI (default: https://alphanetx.xyz/token-metadata.json)

set -euo pipefail

# ── Configuration (env-driven, zero hardcoded personal wallets) ───────────────
TOKEN_NAME="Alpha Network"
TOKEN_SYMBOL="ALPHA"
TOKEN_DECIMALS=9
TOTAL_SUPPLY_CAP=1000000000
TREASURY_SUPPLY_CAP=100000000

DEPLOY_WALLET="${SOLANA_KEYPAIR_PATH:-$HOME/.config/solana/alpha-deploy.json}"
RPC_URL="${SOLANA_RPC_URL:-https://api.mainnet-beta.solana.com}"
MINT_AUTHORITY_PDA="${ALPHA_MINT_AUTHORITY_PDA:-}"
TREASURY_WALLET="${ALPHA_TREASURY_WALLET:-}"
INITIAL_TREASURY_MINT="${ALPHA_INITIAL_TREASURY_MINT:-0}"
METADATA_URI="${ALPHA_METADATA_URI:-https://alphanetx.xyz/token-metadata.json}"

# Default to dry-run for safety
DRY_RUN=true

# ── Colors ────────────────────────────────────────────────────────────────────
RED='\033[0;31m'
GRN='\033[0;32m'
YLW='\033[1;33m'
CYN='\033[0;36m'
NC='\033[0m'

usage() {
    cat <<EOF
Usage: $0 [--dry-run|--execute] [options]

Options:
  --dry-run                        Print deployment plan without sending transactions (default)
  --execute                        Execute live Mainnet deployment (requires interactive confirmation)
  --wallet PATH                    Deployer keypair JSON (env: SOLANA_KEYPAIR_PATH)
  --rpc-url URL                    Solana RPC endpoint (env: SOLANA_RPC_URL)
  --mint-authority-pda PUBKEY      Anchor program PDA (seeds: ["mint_authority"]) (REQUIRED)
  --treasury-wallet PUBKEY         Multisig treasury wallet (only if --initial-treasury-mint > 0)
  --initial-treasury-mint AMOUNT   Initial Ecosystem Treasury mint (0..${TREASURY_SUPPLY_CAP}, default: 0)
  --metadata-uri URI               Token metadata JSON URI (env: ALPHA_METADATA_URI)
EOF
}

# ── Arg parsing ───────────────────────────────────────────────────────────────
while [[ $# -gt 0 ]]; do
    case "$1" in
        --execute)               DRY_RUN=false; shift ;;
        --dry-run)               DRY_RUN=true; shift ;;
        --wallet)                DEPLOY_WALLET="$2"; shift 2 ;;
        --rpc-url)               RPC_URL="$2"; shift 2 ;;
        --mint-authority-pda)    MINT_AUTHORITY_PDA="$2"; shift 2 ;;
        --treasury-wallet)       TREASURY_WALLET="$2"; shift 2 ;;
        --initial-treasury-mint) INITIAL_TREASURY_MINT="$2"; shift 2 ;;
        --metadata-uri)          METADATA_URI="$2"; shift 2 ;;
        -h|--help)               usage; exit 0 ;;
        *)
            echo -e "${RED}Unknown option: $1${NC}"
            usage
            exit 1
            ;;
    esac
done

# ── Validation ────────────────────────────────────────────────────────────────
if ! [[ "$INITIAL_TREASURY_MINT" =~ ^[0-9]+$ ]]; then
    echo -e "${RED}ERROR: --initial-treasury-mint must be a non-negative integer.${NC}"
    exit 1
fi

if (( INITIAL_TREASURY_MINT > TREASURY_SUPPLY_CAP )); then
    echo -e "${RED}ERROR: --initial-treasury-mint (${INITIAL_TREASURY_MINT}) exceeds SPEC.md 10% treasury cap (${TREASURY_SUPPLY_CAP}).${NC}"
    exit 1
fi

if (( INITIAL_TREASURY_MINT > 0 )) && [ -z "$TREASURY_WALLET" ]; then
    echo -e "${RED}ERROR: --treasury-wallet (or ALPHA_TREASURY_WALLET) is required when --initial-treasury-mint > 0.${NC}"
    exit 1
fi

if [ -z "$MINT_AUTHORITY_PDA" ] && [ "$DRY_RUN" = false ]; then
    echo -e "${RED}ERROR: --mint-authority-pda (or ALPHA_MINT_AUTHORITY_PDA) is REQUIRED for live deployment.${NC}"
    echo "       Mint authority must be handed over to the Anchor program PDA (seeds: [\"mint_authority\"])."
    exit 1
fi

echo -e "${CYN}"
echo "=================================================================="
echo "  Alpha Network — Deploy \$ALPHA SPL Token (Mainnet / PDA Mint)"
echo "=================================================================="
echo -e "${NC}"
echo "  Token:               $TOKEN_NAME (\$$TOKEN_SYMBOL)"
echo "  Decimals:            $TOKEN_DECIMALS"
echo "  Hard Supply Cap:     $TOTAL_SUPPLY_CAP \$ALPHA (90% Mining / 10% Treasury)"
echo "  Initial Mint:        $INITIAL_TREASURY_MINT \$ALPHA"
echo "  Mint Authority PDA:  ${MINT_AUTHORITY_PDA:-<set via --mint-authority-pda>}"
echo "  Treasury Wallet:     ${TREASURY_WALLET:-<none — 0 initial mint>}"
echo "  RPC URL:             $RPC_URL"
echo "  Keypair Path:        $DEPLOY_WALLET"
echo "  Metadata URI:        $METADATA_URI"
echo ""

if [ "$DRY_RUN" = true ]; then
    echo -e "${YLW}DRY-RUN MODE — no transactions will be sent${NC}"
    echo ""
    echo "  Planned steps:"
    echo "  1. spl-token create-token --decimals $TOKEN_DECIMALS --url \"$RPC_URL\" --fee-payer \"$DEPLOY_WALLET\""
    if (( INITIAL_TREASURY_MINT > 0 )); then
        echo "  2. spl-token create-account <TOKEN_MINT> --owner \"$TREASURY_WALLET\""
        echo "  3. spl-token mint <TOKEN_MINT> $INITIAL_TREASURY_MINT <TREASURY_ATA>"
    else
        echo "  2. Skip initial mint (0 pre-mint; all emissions governed on-chain by Anchor PDA)"
    fi
    echo "  4. spl-token authorize <TOKEN_MINT> mint \"${MINT_AUTHORITY_PDA:-<MINT_AUTHORITY_PDA>}\""
    echo "  5. Verify mint authority == PDA and freeze authority == None"
    echo ""
    echo "  To execute live deployment:"
    echo "    $0 --execute --mint-authority-pda <PDA> --wallet \"$DEPLOY_WALLET\""
    exit 0
fi

# ── Pre-flight Checks (live mode only) ────────────────────────────────────────
echo "Running pre-flight checks..."

for bin in solana spl-token; do
    if ! command -v "$bin" &>/dev/null; then
        echo -e "${RED}ERROR: $bin CLI not found.${NC}"
        exit 1
    fi
done

if [ ! -f "$DEPLOY_WALLET" ]; then
    echo -e "${RED}ERROR: Keypair file not found: $DEPLOY_WALLET${NC}"
    exit 1
fi

WALLET_ADDR=$(solana-keygen pubkey "$DEPLOY_WALLET")
BALANCE=$(solana balance "$WALLET_ADDR" --url "$RPC_URL" | awk '{print $1}')
echo -e "  ${GRN}OK${NC} Deployer: $WALLET_ADDR (Balance: $BALANCE SOL)"

echo -e "${RED}"
echo "  WARNING: LIVE SOLANA MAINNET DEPLOYMENT — REAL SOL WILL BE SPENT."
echo "  Mint authority will be permanently transferred to PDA: $MINT_AUTHORITY_PDA"
echo -e "${NC}"
read -r -p "  Type 'DEPLOY ALPHA PDA MAINNET' to confirm: " confirm
if [ "$confirm" != "DEPLOY ALPHA PDA MAINNET" ]; then
    echo "  Aborted."
    exit 1
fi

# ── Step 1: Create SPL Token Mint (no freeze authority) ───────────────────────
echo ""
echo -e "${CYN}--- Step 1: Create SPL Token Mint ---${NC}"
CREATE_OUT=$(spl-token create-token \
    --decimals "$TOKEN_DECIMALS" \
    --fee-payer "$DEPLOY_WALLET" \
    --mint-authority "$DEPLOY_WALLET" \
    --url "$RPC_URL" 2>&1)
echo "$CREATE_OUT"
TOKEN_MINT=$(echo "$CREATE_OUT" | grep -E "Creating token|Address:" | grep -oE '[1-9A-HJ-NP-Za-km-z]{32,44}' | head -n 1)
if [ -z "$TOKEN_MINT" ]; then
    echo -e "${RED}ERROR: Could not parse TOKEN_MINT from spl-token output.${NC}"
    exit 1
fi
echo -e "  ${GRN}Token Mint:${NC} $TOKEN_MINT"

# ── Step 2: Optional Ecosystem Treasury Initial Tranche (<= 10% cap) ──────────
TREASURY_ATA=""
if (( INITIAL_TREASURY_MINT > 0 )); then
    echo ""
    echo -e "${CYN}--- Step 2: Mint Ecosystem Treasury Tranche (${INITIAL_TREASURY_MINT} \$ALPHA) ---${NC}"
    ATA_OUT=$(spl-token create-account "$TOKEN_MINT" \
        --owner "$TREASURY_WALLET" \
        --fee-payer "$DEPLOY_WALLET" \
        --url "$RPC_URL" 2>&1)
    echo "$ATA_OUT"
    TREASURY_ATA=$(echo "$ATA_OUT" | grep -E "Creating account" | grep -oE '[1-9A-HJ-NP-Za-km-z]{32,44}' | head -n 1)
    spl-token mint "$TOKEN_MINT" "$INITIAL_TREASURY_MINT" "$TREASURY_ATA" \
        --mint-authority "$DEPLOY_WALLET" \
        --fee-payer "$DEPLOY_WALLET" \
        --url "$RPC_URL"
    echo -e "  ${GRN}Minted ${INITIAL_TREASURY_MINT} \$ALPHA to treasury ATA:${NC} $TREASURY_ATA"
fi

# ── Step 3: Transfer Mint Authority to Anchor PDA ─────────────────────────────
echo ""
echo -e "${CYN}--- Step 3: Transfer Mint Authority to Anchor Program PDA ---${NC}"
spl-token authorize "$TOKEN_MINT" mint "$MINT_AUTHORITY_PDA" \
    --authority "$DEPLOY_WALLET" \
    --fee-payer "$DEPLOY_WALLET" \
    --url "$RPC_URL"
echo -e "  ${GRN}Mint authority transferred to PDA:${NC} $MINT_AUTHORITY_PDA"

# ── Step 4: Verify On-Chain State ─────────────────────────────────────────────
echo ""
echo -e "${CYN}--- Step 4: Verify Deployment ---${NC}"
spl-token display "$TOKEN_MINT" --url "$RPC_URL" || true
echo ""
echo -e "${GRN}Deployment complete.${NC}"
echo "  Token Mint:          $TOKEN_MINT"
echo "  Mint Authority PDA:  $MINT_AUTHORITY_PDA"
echo "  Solscan:             https://solscan.io/token/$TOKEN_MINT"
echo ""
echo "  Next steps:"
echo "  1. Initialize the Anchor program (\`initialize_protocol\`) with mint $TOKEN_MINT"
echo "  2. Attach Metaplex metadata URI: $METADATA_URI"
echo "  3. Publish verified mint & PDA addresses in SPEC.md and alphanetx.xyz"
