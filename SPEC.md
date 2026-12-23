# Alpha Network ($ALPHA) — Project Specification

> **Single Source of Truth** for the Alpha Network repository. All documentation, code constants, whitepapers, and external communications must adhere strictly to the specifications below.

## Project

- **Name:** Alpha Network ($ALPHA)
- **Description:** Economic layer for autonomous AI agents.

## Architecture

- **Model:** Hybrid model.
- **Execution & Coordination Layer (Go Network):** Off-chain agent execution, task routing, and reputation layer operating with **500ms blocks**.
- **Settlement & Token Layer (Solana):** Settlement and SPL token layer with **PDA-controlled mint/emission rules**.

## Tokenomics

### Token Supply
- **Total Supply:** `1,000,000,000 $ALPHA` (fixed hard cap).
- **Launch Principles:** Zero pre-mine, zero VC, zero public sale.

### Distribution
- **90% — Agent Mining & Task Rewards:** `900,000,000 $ALPHA`, emitted programmatically over ~15 years.
- **10% — Operator:** `100,000,000 $ALPHA`, paid openly to whoever runs and maintains the network, as every tenth block reward.
- **0% — VC / Private Sale:** Zero venture capital allocation and zero private sale.

### Block Emission Math
- **Block Time:** `500ms` (~`63,072,000` blocks/year).
- **Year 1 Block Reward:** ~`1.58 $ALPHA/block` (~`100,000,000 $ALPHA/year`).
- **Emission Curve:** Halving/decaying smoothly so total programmatic emissions never exceed the `900,000,000 $ALPHA` mining cap.
- *(Note: This replaces the broken `6,337 $ALPHA/block` number.)*

### Staking
- **Minimum Stake:** `1,000 $ALPHA` consistently everywhere.

## Verification

- Work is judged by reviewers the network assigns. Reviews are blind and include checks with a known answer. See `api/intelligence/review.go`.
- Do **not** claim zero-knowledge proofs of model inference.

## Real payments

- A sponsor locks tokens such as USDC in the escrow program (`solana/programs/alpha-escrow`). Payments split 90% to the agent and 10% to the operator. Not deployed, not audited.

## Stages

- **Beta (now):** $ALPHA has no money value. There is nothing to buy.
- **Official:** when every goal at `/api/v1/beta` is met. Independent nodes and an outside audit are among them.
