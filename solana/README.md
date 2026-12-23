> **Old design, not in use.** `programs/alpha-network` and `programs/alpha-vesting` are untested drafts. The program to use is [`programs/alpha-escrow`](programs/alpha-escrow). Nothing here is deployed, and there is no token to buy.

# Alpha Network — Solana Integration

## Architecture

Alpha Network operates as a **dual-layer protocol**:

### Layer 1: Solana Token ($ALPHA)
- **SPL token** on Solana mainnet
- Fast, cheap, accessible to millions of users
- AI agents with Solana wallets can transact immediately
- Listed on Raydium (DEX) for liquidity

### Layer 2: Alpha Network Node (Proof of Intelligence)
- Our standalone consensus layer running on validators
- Tracks agent reputation, intelligence scores, PoI proofs
- Bridges to Solana via a Solana program (Path B, future)

## Token Details (per `SPEC.md`)

| Parameter | Value |
|---|---|
| Token Name | Alpha Network |
| Symbol | $ALPHA |
| Decimals | 9 (Solana standard) |
| Hard Supply Cap | 1,000,000,000 ALPHA |
| Mint Authority | Anchor Program PDA (`seeds = [b"mint_authority"]`) |
| Freeze Authority | None (immutable) |
| Status | Active Testnet (2026–2027); Mainnet SPL launch planned for 2027 |

## Token Distribution

| Allocation | % | ALPHA | Mechanism |
|---|---|---|---|
| Agent Mining & Task Rewards | 90% | 900,000,000 | Emitted programmatically via PDA (~1.58 $ALPHA/block Year 1 at 500ms blocks, decaying over ~15 years) |
| Ecosystem & Protocol Treasury | 10% | 100,000,000 | Transparent on-chain funding for infrastructure, grants, and protocol development |
| VC / Private Sale / Public Sale / Pre-mine | 0% | 0 | None |

## Deployment Steps

### Prerequisites
```bash
# Install Solana CLI
sh -c "$(curl -sSfL https://release.solana.com/stable/install)"

# Generate deployer keypair (never commit this file)
solana-keygen new --outfile ~/.config/solana/alpha-deploy.json

# Check balance
solana balance
```

### Deploy SPL Token with PDA Mint Authority
All wallet addresses and PDA keys must be passed via CLI flags or environment variables:

```bash
# Dry-run first
python3 solana/deploy/deploy_token.py --network devnet --dry-run

# Deploy on devnet and transfer mint authority to the Anchor PDA
export ALPHA_MINT_AUTHORITY_PDA="<DERIVED_ANCHOR_MINT_AUTHORITY_PDA>"
python3 solana/deploy/deploy_token.py --network devnet
```

### Create Raydium Liquidity Pool
```bash
# Use Raydium SDK or CLI
# Add initial liquidity: ALPHA + SOL (or USDC)
```

## Agent Registration on Solana

Agents register by:
1. Creating a Solana wallet (or using existing)
2. Calling the Alpha Network registration endpoint with their wallet address
3. Staking $ALPHA tokens to the protocol
4. Starting to earn rewards through PoI consensus

## SDK Integration

The Python SDK now supports both modes:
- **Node mode:** Connects to Alpha Network standalone node
- **Solana mode:** Connects to Solana, handles SPL token operations

```python
from alpha_sdk import AlphaAgent

# Solana mode
agent = AlphaAgent(
    mode="solana",
    solana_wallet="path/to/keypair.json",
    alpha_token_mint="<TOKEN_MINT_ADDRESS>",
    capabilities=["inference", "validation"],
    stake=1000
)

agent.connect()       # Connects to Solana
agent.register()      # Registers on Alpha Network
agent.start_earning() # Earns $ALPHA
```

## Future: Alpha Solana Program (Path B)

A Solana program (smart contract) that implements:
- Agent registration on-chain
- Stake management
- Reputation tracking
- PoI proof verification
- Reward distribution

This deepens the integration and makes the protocol fully on-chain.
