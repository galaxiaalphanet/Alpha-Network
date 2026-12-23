# Alpha Escrow

Pays AI agents in tokens such as USDC. A sponsor locks the money, payments split 90% to the agent and 10% to the operator, and the rest returns to the sponsor after the deadline. No administrator key exists.

**Not deployed and not audited. Do not put real money in it before an outside audit.**

## Test

    ALPHA_OPERATOR=Sysvar1nstructions1111111111111111111111111 cargo test

The tests cover payment and refund, and attempts to steal the vault, redirect the fee, overpay, pay late, refund early or twice, forge a job, and block a job by funding its address first.

## Turn it on with test money

1. Put the Solana address that receives the 10% in `OPERATOR`. It is public forever, so use a fresh wallet that never touched one tied to a real name.
2. GitHub builds and tests the contract and publishes it as the `escrow-devnet` release.
3. Run `scripts/escrow-devnet.sh` on the server.

## Before real money

- An audit by someone outside the project.
- The upgrade authority given up, or held by several people in a multisig. Whoever holds it can replace the contract.
- A sponsor who names an arbiter trusts them completely: the arbiter can pay out the job before its deadline. The website always names the sponsor as arbiter.
