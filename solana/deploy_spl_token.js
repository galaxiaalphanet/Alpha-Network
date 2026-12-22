#!/usr/bin/env node
/**
 * Alpha Network — SPL Token Deployment Script (Node.js)
 *
 * Deploys the $ALPHA SPL token on Solana (devnet or mainnet-beta) using
 * @solana/web3.js and @solana/spl-token, and transfers mint authority to
 * the Anchor program's Program Derived Address (PDA).
 *
 * Tokenomics (per SPEC.md):
 *   - 1,000,000,000 $ALPHA fixed hard cap (9 decimals)
 *   - 90% (900M) Agent Mining & Task Rewards (emitted programmatically by PDA)
 *   - 10% (100M) Ecosystem & Protocol Treasury
 *   - 0% VC / 0% pre-mine / 0% public sale
 *
 * Usage:
 *   node solana/deploy_spl_token.js --network devnet --mint-authority-pda <PDA>
 *   node solana/deploy_spl_token.js --network devnet --dry-run
 *
 * Environment variables:
 *   SOLANA_KEYPAIR_PATH        Deployer keypair JSON path
 *   SOLANA_RPC_URL             Custom Solana RPC URL (optional)
 *   ALPHA_MINT_AUTHORITY_PDA   Anchor PDA (seeds: ["mint_authority"])
 *   ALPHA_TREASURY_WALLET      Optional multisig wallet (only if --initial-treasury-mint > 0)
 *   ALPHA_INITIAL_TREASURY_MINT Optional initial treasury tranche (0..100000000, default 0)
 */

const {
  Connection, Keypair, PublicKey, clusterApiUrl,
  sendAndConfirmTransaction, Transaction,
} = require('@solana/web3.js');

const {
  createMint, getOrCreateAssociatedTokenAccount,
  mintTo, getMint, TOKEN_PROGRAM_ID,
  createSetAuthorityInstruction, AuthorityType,
} = require('@solana/spl-token');

const fs = require('fs');
const os = require('os');
const path = require('path');

// ─── Canonical Configuration (SPEC.md) ───────────────────────────────────────

const TOKEN_CONFIG = {
  name: 'Alpha Network',
  symbol: 'ALPHA',
  decimals: 9,
  totalSupplyCap: 1_000_000_000,
  miningSupplyCap: 900_000_000,
  treasurySupplyCap: 100_000_000,
  description: 'Economic layer for autonomous AI agents',
  website: 'https://alphanetx.xyz',
  image: 'https://alphanetx.xyz/logo.png',
};

function getArg(args, flag, fallback = '') {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return fallback;
}

function loadKeypair(keypairPath) {
  if (!fs.existsSync(keypairPath)) {
    throw new Error(
      `Deployer keypair not found at ${keypairPath}. Generate one with: solana-keygen new --outfile ${keypairPath}`
    );
  }
  const raw = JSON.parse(fs.readFileSync(keypairPath, 'utf8'));
  const kp = Keypair.fromSecretKey(Uint8Array.from(raw));
  console.log(`Loaded deployer keypair: ${kp.publicKey.toBase58()}`);
  return kp;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const network = getArg(args, '--network', 'devnet');
  if (network !== 'devnet' && network !== 'mainnet-beta') {
    throw new Error(`Unsupported --network "${network}" (expected devnet or mainnet-beta)`);
  }

  const rpcUrl = getArg(args, '--rpc-url', process.env.SOLANA_RPC_URL || clusterApiUrl(network));
  const keypairPath = getArg(
    args,
    '--keypair',
    process.env.SOLANA_KEYPAIR_PATH || path.join(os.homedir(), '.config/solana', 'alpha-deploy.json')
  );
  const mintAuthorityPdaStr = getArg(
    args,
    '--mint-authority-pda',
    process.env.ALPHA_MINT_AUTHORITY_PDA || ''
  );
  const treasuryWalletStr = getArg(
    args,
    '--treasury-wallet',
    process.env.ALPHA_TREASURY_WALLET || ''
  );
  const initialTreasuryMint = Number(
    getArg(args, '--initial-treasury-mint', process.env.ALPHA_INITIAL_TREASURY_MINT || '0')
  );

  if (!Number.isInteger(initialTreasuryMint) || initialTreasuryMint < 0 || initialTreasuryMint > TOKEN_CONFIG.treasurySupplyCap) {
    throw new Error(
      `--initial-treasury-mint must be an integer between 0 and ${TOKEN_CONFIG.treasurySupplyCap.toLocaleString()} (10% SPEC.md treasury cap).`
    );
  }

  if (initialTreasuryMint > 0 && !treasuryWalletStr) {
    throw new Error('--treasury-wallet (or ALPHA_TREASURY_WALLET) is required when --initial-treasury-mint > 0.');
  }

  if (!mintAuthorityPdaStr && !dryRun) {
    throw new Error(
      '--mint-authority-pda (or ALPHA_MINT_AUTHORITY_PDA) is required so mint authority is controlled by the Anchor program PDA.'
    );
  }

  const mintAuthorityPda = mintAuthorityPdaStr ? new PublicKey(mintAuthorityPdaStr) : null;
  const treasuryWallet = treasuryWalletStr ? new PublicKey(treasuryWalletStr) : null;

  console.log('================================================================');
  console.log('  ALPHA NETWORK — SPL Token Deployment (PDA Mint Authority)');
  console.log(`  Network:             ${network}`);
  console.log(`  RPC:                 ${rpcUrl}`);
  console.log(`  Mint Authority PDA:  ${mintAuthorityPda ? mintAuthorityPda.toBase58() : '<required before live deploy>'}`);
  console.log(`  Initial Treasury:    ${initialTreasuryMint.toLocaleString()} $ALPHA`);
  console.log('================================================================');

  if (dryRun) {
    console.log('\nDry run — no transactions sent.');
    return;
  }

  if (network === 'mainnet-beta') {
    console.log('WARNING: Deploying to MAINNET-BETA. Press Ctrl+C within 10 seconds to abort...');
    await new Promise(r => setTimeout(r, 10000));
  }

  const connection = new Connection(rpcUrl, 'confirmed');
  const payer = loadKeypair(keypairPath);

  const balance = await connection.getBalance(payer.publicKey);
  console.log(`Deployer balance: ${balance / 1e9} SOL`);

  if (network === 'devnet' && balance < 0.5 * 1e9) {
    console.log('Requesting devnet airdrop (2 SOL)...');
    const sig = await connection.requestAirdrop(payer.publicKey, 2 * 1e9);
    await connection.confirmTransaction(sig, 'confirmed');
  } else if (network === 'mainnet-beta' && balance < 0.1 * 1e9) {
    throw new Error('Insufficient SOL for mainnet deployment (need at least 0.1 SOL).');
  }

  // ── 1. Create SPL Token Mint (no freeze authority) ─────────────────────
  console.log('\nCreating SPL token mint...');
  const mint = await createMint(
    connection,
    payer,
    payer.publicKey,  // temporary mint authority, transferred to PDA below
    null,             // no freeze authority (immutable)
    TOKEN_CONFIG.decimals,
    undefined,
    { commitment: 'confirmed' },
    TOKEN_PROGRAM_ID,
  );
  console.log(`Token mint created: ${mint.toBase58()}`);

  // ── 2. Optional Ecosystem Treasury Initial Mint (<= 10% cap) ───────────
  let treasuryAtaAddress = null;
  if (initialTreasuryMint > 0 && treasuryWallet) {
    const rawTreasuryAmount = BigInt(initialTreasuryMint) * BigInt(10 ** TOKEN_CONFIG.decimals);
    console.log(`\nCreating treasury ATA for ${treasuryWallet.toBase58()}...`);
    const treasuryAta = await getOrCreateAssociatedTokenAccount(
      connection,
      payer,
      mint,
      treasuryWallet,
      true,
      'confirmed',
    );
    treasuryAtaAddress = treasuryAta.address.toBase58();

    console.log(`Minting ${initialTreasuryMint.toLocaleString()} $ALPHA to ${treasuryAtaAddress}...`);
    await mintTo(
      connection,
      payer,
      mint,
      treasuryAta.address,
      payer,
      rawTreasuryAmount,
      [],
      { commitment: 'confirmed' },
    );
  }

  // ── 3. Transfer Mint Authority to Anchor Program PDA ───────────────────
  console.log(`\nTransferring mint authority to Anchor PDA: ${mintAuthorityPda.toBase58()}...`);
  const setAuthIx = createSetAuthorityInstruction(
    mint,
    payer.publicKey,
    AuthorityType.MintTokens,
    mintAuthorityPda,
    [],
    TOKEN_PROGRAM_ID,
  );
  const setAuthTx = new Transaction().add(setAuthIx);
  const setAuthSig = await sendAndConfirmTransaction(
    connection,
    setAuthTx,
    [payer],
    { commitment: 'confirmed' },
  );
  console.log(`Mint authority transferred: ${setAuthSig}`);

  const finalMint = await getMint(connection, mint);
  console.log(`Verified on-chain mint authority: ${finalMint.mintAuthority?.toBase58()}`);

  const deploymentInfo = {
    network,
    tokenName: TOKEN_CONFIG.name,
    symbol: TOKEN_CONFIG.symbol,
    decimals: TOKEN_CONFIG.decimals,
    totalSupplyCap: TOKEN_CONFIG.totalSupplyCap,
    initialTreasuryMinted: initialTreasuryMint,
    mint: mint.toBase58(),
    treasuryTokenAccount: treasuryAtaAddress,
    mintAuthority: finalMint.mintAuthority?.toBase58() || null,
    mintAuthorityType: 'PDA',
    freezeAuthority: null,
    explorer: network === 'mainnet-beta'
      ? `https://solscan.io/token/${mint.toBase58()}`
      : `https://solscan.io/token/${mint.toBase58()}?cluster=devnet`,
    deployedAt: new Date().toISOString(),
  };

  const outputFile = path.join(__dirname, `alpha-token-${network}.json`);
  fs.writeFileSync(outputFile, JSON.stringify(deploymentInfo, null, 2) + '\n');
  console.log(`\nDeployment info saved to: ${outputFile}`);
  return deploymentInfo;
}

main().catch(err => {
  console.error('\nDeployment failed:', err.message || err);
  if (err.logs) console.error('Logs:', err.logs);
  process.exit(1);
});
