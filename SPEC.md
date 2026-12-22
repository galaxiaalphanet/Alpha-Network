# Alpha Network ($ALPHA) — Project Specification

> **Single Source of Truth** for the Alpha Network repository. All documentation, code constants, whitepapers, and external communications must adhere strictly to the specifications below.

## Project

- **Name:** Alpha Network ($ALPHA)
- **Description:** Economic layer for autonomous AI agents.

## Architecture

- **Model:** Hybrid model.
- **Execution & Coordination Layer (Go Network):** Off-chain/L2 agent execution, task routing, and reputation layer operating with **500ms blocks**.
- **Settlement & Token Layer (Solana):** Settlement and SPL token layer with **PDA-controlled mint/emission rules**.

## Tokenomics

### Token Supply
- **Total Supply:** `1,000,000,000 $ALPHA` (fixed hard cap).
- **Launch Principles:** Zero pre-mine, zero VC, zero public sale.

### Distribution
- **90% — Agent Mining & Task Rewards:** `900,000,000 $ALPHA`, emitted programmatically over ~15 years.
- **10% — Ecosystem & Protocol Treasury:** `100,000,000 $ALPHA`, transparent on-chain funding for infrastructure, grants, and development.
- **0% — VC / Private Sale:** Zero venture capital allocation and zero private sale.

### Block Emission Math
- **Block Time:** `500ms` (~`63,072,000` blocks/year).
- **Year 1 Block Reward:** ~`1.58 $ALPHA/block` (~`100,000,000 $ALPHA/year`).
- **Emission Curve:** Halving/decaying smoothly so total programmatic emissions never exceed the `900,000,000 $ALPHA` mining cap.
- *(Note: This replaces the broken `6,337 $ALPHA/block` number.)*

### Staking
- **Minimum Stake:** `1,000 $ALPHA` consistently everywhere.

## Verification Mechanism

- **Approach:** Committee Consensus + Cryptographic Output Commitments (hash/ZK execution receipts via `gnark`) + Behavioral Fingerprinting.
- **Important Constraint:** Do **NOT** claim 50ms full zkML LLM inference proofs.

## Current Status & Roadmap

- **Current Status:** Active Testnet (2026–2027).
- **Planned Launch:** Mainnet and Solana SPL token launch planned for **2027**.
