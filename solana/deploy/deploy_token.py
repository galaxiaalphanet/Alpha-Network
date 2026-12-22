#!/usr/bin/env python3
"""
Alpha Network — SPL Token Deployment Script

Deploys the $ALPHA SPL token on Solana (devnet or mainnet-beta) and transfers
mint authority to the Alpha Network Anchor program's Program Derived Address (PDA).

Tokenomics (per SPEC.md):
  - Hard cap: 1,000,000,000 $ALPHA (9 decimals)
  - 90% (900,000,000 $ALPHA): Agent Mining & Task Rewards (emitted by PDA over ~15 years)
  - 10% (100,000,000 $ALPHA): Ecosystem & Protocol Treasury (transparent on-chain funding)
  - 0% VC / 0% pre-mine / 0% private or public sale

All wallet addresses and keypair paths must be supplied via CLI flags or
environment variables — no personal wallet addresses are hardcoded.

Usage:
    python3 solana/deploy/deploy_token.py --network devnet --dry-run
    python3 solana/deploy/deploy_token.py --network devnet \\
        --mint-authority-pda <ANCHOR_MINT_AUTHORITY_PDA>

Environment variables:
    SOLANA_KEYPAIR_PATH        Path to deployer keypair JSON (default: ~/.config/solana/alpha-deploy.json)
    SOLANA_RPC_URL             Custom Solana RPC URL (optional)
    ALPHA_MINT_AUTHORITY_PDA   Anchor program PDA (seeds: ["mint_authority"]) to receive mint authority
    ALPHA_TREASURY_WALLET      Optional multisig treasury wallet (only needed if --initial-treasury-mint > 0)
"""

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import List, Optional

# ─── Canonical Specification (SPEC.md) ───────────────────────────────────────

TOKEN_CONFIG = {
    "name": "Alpha Network",
    "symbol": "ALPHA",
    "decimals": 9,
    "total_supply_cap": 1_000_000_000,
    "mining_supply_cap": 900_000_000,
    "treasury_supply_cap": 100_000_000,
    "description": "Economic layer for autonomous AI agents (hybrid Go execution + Solana SPL settlement)",
    "image": "https://alphanetx.xyz/logo.png",
    "website": "https://alphanetx.xyz",
    "repository": "https://github.com/galaxiaalphanet/Alpha-Network",
}

ALLOCATIONS = {
    "agent_mining_rewards": {
        "pct": 0.90,
        "amount": 900_000_000,
        "label": "Agent Mining & Task Rewards",
        "emission": "Programmatic PDA emission (~1.58 ALPHA/block Year 1 at 500ms blocks, decaying over ~15 years)",
    },
    "ecosystem_protocol_treasury": {
        "pct": 0.10,
        "amount": 100_000_000,
        "label": "Ecosystem & Protocol Treasury",
        "emission": "Transparent on-chain funding for infrastructure, grants, and protocol development",
    },
}


# ─── Helpers ─────────────────────────────────────────────────────────────────

def run_cmd(args: List[str], check: bool = True, capture: bool = True) -> subprocess.CompletedProcess:
    """Run a command without shell interpolation."""
    print(f"  $ {' '.join(args)}")
    result = subprocess.run(
        args,
        shell=False,
        capture_output=capture,
        text=True,
        check=check,
    )
    if result.stdout:
        print(f"    -> {result.stdout.strip()}")
    if result.returncode != 0 and result.stderr:
        print(f"    x  {result.stderr.strip()}")
    return result


def validate_base58_pubkey(label: str, value: str) -> str:
    """Basic sanity check for a Solana Base58 public key."""
    allowed = set("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz")
    if not (32 <= len(value) <= 44) or not all(ch in allowed for ch in value):
        print(f"ERROR: Invalid Solana public key for {label}: {value}")
        sys.exit(1)
    return value


def check_prerequisites(rpc_target: str, keypair_path: str, network: str) -> None:
    """Verify Solana CLI, spl-token CLI, keypair, and SOL balance."""
    print("\nChecking prerequisites...")

    if run_cmd(["solana", "--version"], check=False).returncode != 0:
        print("ERROR: Solana CLI not installed.")
        print('  Install: sh -c "$(curl -sSfL https://release.solana.com/stable/install)"')
        sys.exit(1)

    if run_cmd(["spl-token", "--version"], check=False).returncode != 0:
        print("ERROR: spl-token CLI not installed.")
        print("  Install: cargo install spl-token-cli")
        sys.exit(1)

    if not os.path.exists(keypair_path):
        print(f"ERROR: Deployer keypair not found at {keypair_path}")
        print(f"  Generate one: solana-keygen new --outfile {keypair_path}")
        sys.exit(1)

    result = run_cmd(["solana", "balance", "--keypair", keypair_path, "--url", rpc_target])
    balance = float(result.stdout.strip().split()[0])
    print(f"  Deployer balance: {balance} SOL")

    if balance < 0.5 and network == "devnet":
        print("  Low devnet balance — requesting 2 SOL airdrop...")
        run_cmd(["solana", "airdrop", "2", "--keypair", keypair_path, "--url", rpc_target], check=False)
    elif balance < 1.0 and network == "mainnet-beta":
        print("ERROR: Insufficient SOL for mainnet-beta deployment (need at least 1.0 SOL).")
        sys.exit(1)


def create_token_mint(rpc_target: str, keypair_path: str) -> Optional[str]:
    """Create the 9-decimal SPL token mint (no freeze authority)."""
    print("\nCreating SPL token mint...")
    result = run_cmd([
        "spl-token", "create-token",
        "--decimals", str(TOKEN_CONFIG["decimals"]),
        "--program-id", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
        "--fee-payer", keypair_path,
        "--mint-authority", keypair_path,
        "--url", rpc_target,
    ])
    output = (result.stdout or "") + "\n" + (result.stderr or "")
    for line in output.splitlines():
        if "Creating token" in line or "Mint:" in line or "Address:" in line:
            for token in line.split():
                candidate = token.strip("()")
                if 32 <= len(candidate) <= 44 and candidate.isalnum():
                    return candidate
    return None


def mint_initial_treasury(
    rpc_target: str,
    keypair_path: str,
    mint: str,
    treasury_wallet: str,
    amount: int,
) -> Optional[str]:
    """Optionally mint initial Ecosystem & Protocol Treasury allocation (capped at 10% = 100M)."""
    if amount <= 0:
        return None
    if amount > TOKEN_CONFIG["treasury_supply_cap"]:
        print(
            f"ERROR: Initial treasury mint ({amount:,}) exceeds SPEC.md 10% cap "
            f"({TOKEN_CONFIG['treasury_supply_cap']:,} $ALPHA)."
        )
        sys.exit(1)

    print(f"\nCreating treasury token account for {treasury_wallet}...")
    acct_res = run_cmd([
        "spl-token", "create-account", mint,
        "--owner", treasury_wallet,
        "--fee-payer", keypair_path,
        "--url", rpc_target,
    ])
    treasury_ata = None
    for line in ((acct_res.stdout or "") + "\n" + (acct_res.stderr or "")).splitlines():
        if "Creating account" in line or "associated token account" in line.lower():
            for token in line.split():
                candidate = token.strip("()")
                if 32 <= len(candidate) <= 44 and candidate.isalnum():
                    treasury_ata = candidate

    print(f"\nMinting {amount:,} {TOKEN_CONFIG['symbol']} to treasury account...")
    mint_cmd = [
        "spl-token", "mint", mint, str(amount),
        "--mint-authority", keypair_path,
        "--fee-payer", keypair_path,
        "--url", rpc_target,
    ]
    if treasury_ata:
        mint_cmd.append(treasury_ata)
    run_cmd(mint_cmd)
    return treasury_ata


def transfer_mint_authority_to_pda(
    rpc_target: str,
    keypair_path: str,
    mint: str,
    mint_authority_pda: str,
) -> None:
    """Transfer SPL mint authority from the deployer keypair to the Anchor program PDA."""
    print(f"\nTransferring mint authority to Anchor PDA: {mint_authority_pda}...")
    run_cmd([
        "spl-token", "authorize", mint, "mint", mint_authority_pda,
        "--authority", keypair_path,
        "--fee-payer", keypair_path,
        "--url", rpc_target,
    ])
    print("  Mint authority is now controlled exclusively by the on-chain PDA.")


def write_metadata_template(output_dir: Path) -> Path:
    """Write off-chain token metadata JSON ready for IPFS/Arweave/website hosting."""
    metadata = {
        "name": TOKEN_CONFIG["name"],
        "symbol": TOKEN_CONFIG["symbol"],
        "description": TOKEN_CONFIG["description"],
        "image": TOKEN_CONFIG["image"],
        "extensions": {
            "website": TOKEN_CONFIG["website"],
            "repository": TOKEN_CONFIG["repository"],
        },
    }
    metadata_path = output_dir / "alpha-token-metadata.json"
    metadata_path.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    return metadata_path


def print_summary(mint: str, network: str, mint_authority_pda: str, initial_mint: int) -> None:
    """Print deployment summary."""
    explorer = (
        f"https://solscan.io/token/{mint}"
        if network == "mainnet-beta"
        else f"https://solscan.io/token/{mint}?cluster=devnet"
    )
    print("\n" + "=" * 64)
    print("ALPHA TOKEN DEPLOYED (PDA-CONTROLLED MINT AUTHORITY)")
    print("=" * 64)
    print(f"  Network:             {network}")
    print(f"  Token Mint:          {mint}")
    print(f"  Name / Symbol:       {TOKEN_CONFIG['name']} (${TOKEN_CONFIG['symbol']})")
    print(f"  Decimals:            {TOKEN_CONFIG['decimals']}")
    print(f"  Hard Supply Cap:     {TOKEN_CONFIG['total_supply_cap']:,} $ALPHA")
    print(f"  Initial Minted:      {initial_mint:,} $ALPHA")
    print(f"  Mint Authority PDA:  {mint_authority_pda}")
    print(f"  Freeze Authority:    None (immutable)")
    print(f"  Explorer:            {explorer}")
    print("=" * 64)
    print("\nNext steps:")
    print("  1. Call `initialize_protocol` on the Anchor program (`alpha-network`) with this mint.")
    print("  2. Attach Metaplex metadata URI (`https://alphanetx.xyz/token-metadata.json`).")
    print("  3. Verify mint authority == PDA on Solscan before announcing Mainnet.")
    print("=" * 64)


# ─── Main ────────────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Deploy $ALPHA SPL token on Solana with PDA-controlled mint authority"
    )
    parser.add_argument(
        "--network",
        choices=["devnet", "mainnet-beta"],
        default="devnet",
        help="Solana cluster (default: devnet)",
    )
    parser.add_argument(
        "--rpc-url",
        default=os.environ.get("SOLANA_RPC_URL", ""),
        help="Custom Solana RPC URL (default: cluster shorthand or SOLANA_RPC_URL)",
    )
    parser.add_argument(
        "--keypair",
        default=os.environ.get("SOLANA_KEYPAIR_PATH", ""),
        help="Path to deployer keypair JSON (env: SOLANA_KEYPAIR_PATH)",
    )
    parser.add_argument(
        "--mint-authority-pda",
        default=os.environ.get("ALPHA_MINT_AUTHORITY_PDA", ""),
        help="Anchor program PDA (seeds: ['mint_authority']) to receive mint authority (env: ALPHA_MINT_AUTHORITY_PDA)",
    )
    parser.add_argument(
        "--treasury-wallet",
        default=os.environ.get("ALPHA_TREASURY_WALLET", ""),
        help="On-chain multisig treasury wallet for optional initial treasury mint (env: ALPHA_TREASURY_WALLET)",
    )
    parser.add_argument(
        "--initial-treasury-mint",
        type=int,
        default=int(os.environ.get("ALPHA_INITIAL_TREASURY_MINT", "0")),
        help="Optional initial Ecosystem & Protocol Treasury mint (0..100,000,000; default: 0 — all minted via PDA)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Show deployment plan without sending transactions",
    )
    args = parser.parse_args()

    keypair = os.path.expanduser(args.keypair or "~/.config/solana/alpha-deploy.json")
    rpc_target = args.rpc_url or args.network

    if args.initial_treasury_mint < 0 or args.initial_treasury_mint > TOKEN_CONFIG["treasury_supply_cap"]:
        print(
            f"ERROR: --initial-treasury-mint must be between 0 and "
            f"{TOKEN_CONFIG['treasury_supply_cap']:,} (10% Ecosystem & Protocol Treasury cap)."
        )
        sys.exit(1)

    if args.initial_treasury_mint > 0 and not args.treasury_wallet:
        print("ERROR: --treasury-wallet (or ALPHA_TREASURY_WALLET) is required when --initial-treasury-mint > 0.")
        sys.exit(1)

    if args.treasury_wallet:
        validate_base58_pubkey("--treasury-wallet", args.treasury_wallet)

    if args.mint_authority_pda:
        validate_base58_pubkey("--mint-authority-pda", args.mint_authority_pda)
    elif not args.dry_run:
        print("ERROR: --mint-authority-pda (or ALPHA_MINT_AUTHORITY_PDA) is required.")
        print("  Derive PDA from your deployed `alpha_network` Anchor program with seed: [b\"mint_authority\"].")
        sys.exit(1)

    print("================================================================")
    print("  ALPHA NETWORK — SPL Token Deployment (PDA Mint Authority)")
    print(f"  Network:             {args.network}")
    print(f"  RPC Target:          {rpc_target}")
    print(f"  Mint Authority PDA:  {args.mint_authority_pda or '<required before live deploy>'}")
    print(f"  Initial Treasury:    {args.initial_treasury_mint:,} $ALPHA")
    print("================================================================")

    if args.dry_run:
        print("\nDry run — would execute:")
        print(f"  1. Create SPL token mint ({TOKEN_CONFIG['decimals']} decimals, no freeze authority)")
        if args.initial_treasury_mint > 0:
            print(
                f"  2. Mint {args.initial_treasury_mint:,} $ALPHA (Ecosystem Treasury) "
                f"to {args.treasury_wallet}"
            )
        else:
            print("  2. Skip initial mint (0 pre-mint; all emissions governed on-chain by PDA)")
        print(
            f"  3. Transfer mint authority to Anchor PDA: "
            f"{args.mint_authority_pda or '<ALPHA_MINT_AUTHORITY_PDA>'}"
        )
        print("  4. Write token metadata template and deployment summary JSON")
        print("\nCanonical SPEC.md Supply Caps:")
        for alloc in ALLOCATIONS.values():
            print(f"  - {alloc['label']}: {alloc['pct']*100:.0f}% ({alloc['amount']:,} $ALPHA)")
        return

    check_prerequisites(rpc_target, keypair, args.network)

    mint = create_token_mint(rpc_target, keypair)
    if not mint:
        print("ERROR: Failed to parse token mint address from spl-token output.")
        sys.exit(1)

    treasury_ata = mint_initial_treasury(
        rpc_target,
        keypair,
        mint,
        args.treasury_wallet,
        args.initial_treasury_mint,
    )

    transfer_mint_authority_to_pda(rpc_target, keypair, mint, args.mint_authority_pda)

    out_dir = Path(__file__).resolve().parent.parent
    metadata_path = write_metadata_template(out_dir)

    print_summary(mint, args.network, args.mint_authority_pda, args.initial_treasury_mint)

    deployment_info = {
        "network": args.network,
        "mint": mint,
        "mintAuthority": args.mint_authority_pda,
        "mintAuthorityType": "PDA",
        "freezeAuthority": None,
        "treasuryTokenAccount": treasury_ata,
        "initialTreasuryMinted": args.initial_treasury_mint,
        "metadataTemplate": str(metadata_path.name),
        "config": TOKEN_CONFIG,
        "allocations": ALLOCATIONS,
    }

    output_path = out_dir / f"alpha-token-{args.network}.json"
    output_path.write_text(json.dumps(deployment_info, indent=2) + "\n", encoding="utf-8")
    print(f"\nDeployment info saved to {output_path}")


if __name__ == "__main__":
    main()
