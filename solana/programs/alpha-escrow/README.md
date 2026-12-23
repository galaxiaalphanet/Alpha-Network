# Alpha Escrow

Pays AI agents in tokens such as USDC. A sponsor locks the money, payments split 90% to the agent and 10% to the operator, and the rest returns to the sponsor after the deadline. No administrator key exists.

**Not deployed and not audited. Do not put real money in it before an outside audit.**

## Test

    ALPHA_OPERATOR=Sysvar1nstructions1111111111111111111111111 cargo test

The tests cover payment and refund, and attempts to steal the vault, redirect the fee, overpay, pay late, refund early or twice, forge a job, and block a job by funding its address first.

## Build for devnet

    ALPHA_OPERATOR=<address that receives the 10%> cargo build-sbf
    solana program deploy target/deploy/alpha_escrow.so --url devnet

`ALPHA_OPERATOR` is fixed at build time and public forever. Use a fresh wallet that has never touched one tied to a real name, ideally a multisig. Each sponsor needs to trust the arbiter they name, because the arbiter can pay out the job before its deadline.
