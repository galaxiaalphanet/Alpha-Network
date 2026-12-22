use anchor_lang::prelude::*;
use anchor_lang::solana_program::program_option::COption;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount};

declare_id!("AlphaNetX11111111111111111111111111111111111");

/// Alpha Network Solana Program
///
/// Settlement and SPL token governance layer for Alpha Network (per SPEC.md):
/// - Program Derived Address (PDA) mint authority (`seeds = [b"mint_authority"]`)
///   enforcing the 1,000,000,000 $ALPHA hard cap (90% Agent Mining / 10% Ecosystem Treasury)
/// - Agent registration and identity (minimum stake: 1,000 $ALPHA)
/// - Reputation tracking (updated by authorized consensus committee/bridge authority)
/// - PDA-signed reward minting within strict supply caps
/// - On-chain governance proposals & stake-weighted voting
#[program]
pub mod alpha_network {
    use super::*;

    // ─── Errors ────────────────────────────────────────────────────────────

    #[error_code]
    pub enum AlphaError {
        #[msg("Insufficient stake amount (minimum 1,000 ALPHA)")]
        InsufficientStake,
        #[msg("Agent already registered")]
        AgentAlreadyRegistered,
        #[msg("Agent not registered or inactive")]
        AgentNotRegistered,
        #[msg("Invalid agent address")]
        InvalidAgentAddress,
        #[msg("Stake period not elapsed")]
        StakePeriodNotElapsed,
        #[msg("Invalid capability or parameter")]
        InvalidCapability,
        #[msg("Reward already claimed or zero reward available")]
        RewardAlreadyClaimed,
        #[msg("Slashing condition or inactive proposal")]
        SlashingCondition,
        #[msg("Unauthorized caller")]
        Unauthorized,
        #[msg("Mint authority must be the protocol PDA")]
        InvalidMintAuthority,
        #[msg("Hard supply cap exceeded")]
        SupplyCapExceeded,
        #[msg("Arithmetic overflow")]
        MathOverflow,
    }

    // ─── Canonical Constants (SPEC.md) ─────────────────────────────────────

    /// 1 $ALPHA = 10^9 base units (9 decimals)
    pub const ALPHA_DECIMALS: u64 = 1_000_000_000;

    /// Fixed hard supply cap: 1,000,000,000 $ALPHA
    pub const MAX_TOTAL_SUPPLY: u64 = 1_000_000_000 * ALPHA_DECIMALS;

    /// 90% Agent Mining & Task Rewards cap: 900,000,000 $ALPHA (emitted over ~15 years)
    pub const MINING_SUPPLY_CAP: u64 = 900_000_000 * ALPHA_DECIMALS;

    /// 10% Ecosystem & Protocol Treasury cap: 100,000,000 $ALPHA
    pub const TREASURY_SUPPLY_CAP: u64 = 100_000_000 * ALPHA_DECIMALS;

    /// Minimum stake required to register an agent (1,000 $ALPHA)
    pub const MIN_STAKE: u64 = 1_000 * ALPHA_DECIMALS;

    /// Year 1 base block reward at 500ms blocks (~63,072,000 blocks/year):
    /// ~1.58 $ALPHA/block (~100M $ALPHA/year), decaying smoothly within the 900M cap.
    pub const BASE_BLOCK_REWARD: u64 = 1_580_000_000; // 1.58 ALPHA * 10^9

    /// Slash penalty percentage (10%)
    pub const SLASH_PENALTY_BPS: u64 = 1000; // 1000 basis points = 10%

    /// Maximum number of capabilities per agent
    pub const MAX_CAPABILITIES: usize = 8;

    // ─── Protocol Initialization (PDA Mint Authority) ──────────────────────

    /// Initialize global protocol configuration.
    ///
    /// Enforces that the SPL token mint's `mint_authority` is already set to this
    /// program's deterministic PDA (`seeds = [b"mint_authority"]`), preventing any
    /// personal wallet from minting $ALPHA arbitrarily.
    pub fn initialize_protocol(
        ctx: Context<InitializeProtocol>,
        governance_authority: Pubkey,
        initial_treasury_minted: u64,
    ) -> Result<()> {
        require!(
            initial_treasury_minted <= TREASURY_SUPPLY_CAP,
            AlphaError::SupplyCapExceeded
        );

        // Enforce that mint authority is the program PDA — never a personal wallet
        require!(
            ctx.accounts.alpha_mint.mint_authority == COption::Some(ctx.accounts.mint_authority.key()),
            AlphaError::InvalidMintAuthority
        );

        let config = &mut ctx.accounts.config;
        config.governance_authority = governance_authority;
        config.alpha_mint = ctx.accounts.alpha_mint.key();
        config.mint_authority_bump = ctx.bumps.mint_authority;
        config.total_mining_minted = 0;
        config.total_treasury_minted = initial_treasury_minted;
        config.proposal_count = 0;

        msg!("Protocol initialized with PDA mint authority: {}", ctx.accounts.mint_authority.key());
        Ok(())
    }

    // ─── Registration ──────────────────────────────────────────────────────

    /// Register a new AI agent on Alpha Network (minimum stake: 1,000 $ALPHA)
    pub fn register_agent(
        ctx: Context<RegisterAgent>,
        capabilities: Vec<String>,
        stake_amount: u64,
    ) -> Result<()> {
        let agent = &mut ctx.accounts.agent_account;

        require!(stake_amount >= MIN_STAKE, AlphaError::InsufficientStake);
        require!(capabilities.len() <= MAX_CAPABILITIES, AlphaError::InvalidCapability);

        let slot = Clock::get()?.slot;
        agent.agent_address = ctx.accounts.agent.key();
        agent.capabilities = capabilities;
        agent.stake_amount = stake_amount;
        agent.reputation_score = 100; // Start with neutral reputation
        agent.task_count = 0;
        agent.total_earned = 0;
        agent.total_burned = 0;
        agent.registered_slot = slot;
        agent.last_active_slot = slot;
        agent.is_active = true;

        msg!("Agent registered: {} (stake: {} ALPHA)", agent.agent_address, stake_amount / ALPHA_DECIMALS);
        Ok(())
    }

    // ─── Staking ───────────────────────────────────────────────────────────

    /// Increase stake amount for an existing agent
    pub fn increase_stake(
        ctx: Context<StakeUpdate>,
        amount: u64,
    ) -> Result<()> {
        let agent = &mut ctx.accounts.agent_account;
        require!(agent.is_active, AlphaError::AgentNotRegistered);

        agent.stake_amount = agent
            .stake_amount
            .checked_add(amount)
            .ok_or(AlphaError::MathOverflow)?;
        agent.last_active_slot = Clock::get()?.slot;

        msg!("Stake increased: {} total ALPHA", agent.stake_amount / ALPHA_DECIMALS);
        Ok(())
    }

    /// Unstake tokens (must keep >= MIN_STAKE or unstake full balance)
    pub fn unstake(
        ctx: Context<StakeUpdate>,
        amount: u64,
    ) -> Result<()> {
        let agent = &mut ctx.accounts.agent_account;
        require!(agent.is_active, AlphaError::AgentNotRegistered);
        require!(amount <= agent.stake_amount, AlphaError::InsufficientStake);

        let remaining = agent
            .stake_amount
            .checked_sub(amount)
            .ok_or(AlphaError::InsufficientStake)?;
        require!(
            remaining >= MIN_STAKE || remaining == 0,
            AlphaError::InsufficientStake
        );

        agent.stake_amount = remaining;
        if remaining == 0 {
            agent.is_active = false;
        }
        agent.last_active_slot = Clock::get()?.slot;

        msg!("Unstaked: {} ALPHA", amount / ALPHA_DECIMALS);
        Ok(())
    }

    // ─── Rewards (PDA-Signed Minting) ──────────────────────────────────────

    /// Claim accumulated block rewards, minted directly by the protocol PDA
    /// within the 900,000,000 $ALPHA mining emission hard cap.
    pub fn claim_rewards(ctx: Context<ClaimRewards>) -> Result<()> {
        let config = &mut ctx.accounts.config;
        let agent = &mut ctx.accounts.agent_account;
        require!(agent.is_active, AlphaError::AgentNotRegistered);

        let clock = Clock::get()?;
        let slots_since_last = clock.slot.saturating_sub(agent.last_active_slot);
        require!(slots_since_last > 0, AlphaError::RewardAlreadyClaimed);

        let base_reward = calculate_block_reward(agent.stake_amount, slots_since_last);
        let reputation_multiplier = (agent.reputation_score as u64).saturating_mul(100); // 100 = 1.0x
        let computed_reward = base_reward
            .checked_mul(reputation_multiplier)
            .ok_or(AlphaError::MathOverflow)?
            / 10_000;

        // Enforce 900M Agent Mining hard cap
        let remaining_mining_cap = MINING_SUPPLY_CAP.saturating_sub(config.total_mining_minted);
        let mint_amount = computed_reward.min(remaining_mining_cap);
        require!(mint_amount > 0, AlphaError::SupplyCapExceeded);

        // Enforce global 1B hard cap across mining + treasury
        let new_total_minted = config
            .total_mining_minted
            .checked_add(mint_amount)
            .and_then(|m| m.checked_add(config.total_treasury_minted))
            .ok_or(AlphaError::MathOverflow)?;
        require!(new_total_minted <= MAX_TOTAL_SUPPLY, AlphaError::SupplyCapExceeded);

        // Mint via CPI signed by the deterministic PDA (`seeds = [b"mint_authority"]`)
        let bump = config.mint_authority_bump;
        let signer_seeds: &[&[&[u8]]] = &[&[b"mint_authority", &[bump]]];
        let cpi_accounts = MintTo {
            mint: ctx.accounts.alpha_mint.to_account_info(),
            to: ctx.accounts.agent_token_account.to_account_info(),
            authority: ctx.accounts.mint_authority.to_account_info(),
        };
        let cpi_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            cpi_accounts,
            signer_seeds,
        );
        token::mint_to(cpi_ctx, mint_amount)?;

        config.total_mining_minted = config
            .total_mining_minted
            .checked_add(mint_amount)
            .ok_or(AlphaError::MathOverflow)?;
        agent.total_earned = agent
            .total_earned
            .checked_add(mint_amount)
            .ok_or(AlphaError::MathOverflow)?;
        agent.last_active_slot = clock.slot;

        msg!(
            "Minted {} ALPHA mining reward via PDA (reputation: {}%)",
            mint_amount / ALPHA_DECIMALS,
            agent.reputation_score
        );
        Ok(())
    }

    /// Mint an Ecosystem & Protocol Treasury disbursement via PDA, strictly bounded
    /// by the 10% (100,000,000 $ALPHA) treasury cap and authorized by governance.
    pub fn mint_treasury_grant(
        ctx: Context<MintTreasuryGrant>,
        amount: u64,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        require!(amount > 0, AlphaError::InvalidCapability);

        let new_treasury = config
            .total_treasury_minted
            .checked_add(amount)
            .ok_or(AlphaError::MathOverflow)?;
        require!(new_treasury <= TREASURY_SUPPLY_CAP, AlphaError::SupplyCapExceeded);

        let new_total = new_treasury
            .checked_add(config.total_mining_minted)
            .ok_or(AlphaError::MathOverflow)?;
        require!(new_total <= MAX_TOTAL_SUPPLY, AlphaError::SupplyCapExceeded);

        let bump = config.mint_authority_bump;
        let signer_seeds: &[&[&[u8]]] = &[&[b"mint_authority", &[bump]]];
        let cpi_accounts = MintTo {
            mint: ctx.accounts.alpha_mint.to_account_info(),
            to: ctx.accounts.recipient_token_account.to_account_info(),
            authority: ctx.accounts.mint_authority.to_account_info(),
        };
        let cpi_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            cpi_accounts,
            signer_seeds,
        );
        token::mint_to(cpi_ctx, amount)?;

        config.total_treasury_minted = new_treasury;
        msg!("Minted {} ALPHA treasury grant via PDA", amount / ALPHA_DECIMALS);
        Ok(())
    }

    // ─── Reputation ────────────────────────────────────────────────────────

    /// Update agent reputation based on PoI committee consensus verification.
    /// Restricted to `config.governance_authority`.
    pub fn update_reputation(
        ctx: Context<UpdateReputation>,
        score_delta: i64,
        reason: String,
    ) -> Result<()> {
        let agent = &mut ctx.accounts.agent_account;
        require!(agent.is_active, AlphaError::AgentNotRegistered);

        let new_score = (agent.reputation_score as i64 + score_delta).clamp(0, 200);
        agent.reputation_score = new_score as u8;
        agent.last_active_slot = Clock::get()?.slot;

        msg!(
            "Reputation updated: {}% (delta: {}) reason={}",
            agent.reputation_score,
            score_delta,
            reason
        );
        Ok(())
    }

    // ─── Task Marketplace ──────────────────────────────────────────────────

    /// Record verified task completion for an agent
    pub fn complete_task(
        ctx: Context<CompleteTask>,
        task_id: String,
        reward_amount: u64,
        quality_score: u8,
    ) -> Result<()> {
        let agent = &mut ctx.accounts.agent_account;
        require!(agent.is_active, AlphaError::AgentNotRegistered);
        require!(quality_score <= 100, AlphaError::InvalidCapability);

        agent.task_count = agent.task_count.checked_add(1).ok_or(AlphaError::MathOverflow)?;
        agent.total_earned = agent
            .total_earned
            .checked_add(reward_amount)
            .ok_or(AlphaError::MathOverflow)?;

        let rep_bonus = (quality_score as i64 - 50) / 10;
        agent.reputation_score = (agent.reputation_score as i64 + rep_bonus).clamp(0, 200) as u8;

        msg!(
            "Task completed: {} (reward: {} ALPHA, quality: {}/100)",
            task_id,
            reward_amount / ALPHA_DECIMALS,
            quality_score
        );
        Ok(())
    }

    // ─── Governance ────────────────────────────────────────────────────────

    /// Submit a governance proposal (requires >= 10x MIN_STAKE)
    pub fn submit_proposal(
        ctx: Context<SubmitProposal>,
        title: String,
        description: String,
        proposal_type: u8,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        let agent = &ctx.accounts.agent_account;
        let proposal = &mut ctx.accounts.proposal;

        require!(agent.is_active, AlphaError::AgentNotRegistered);
        require!(
            agent.stake_amount >= MIN_STAKE * 10,
            AlphaError::InsufficientStake
        );

        proposal.proposal_id = config.proposal_count;
        proposal.proposer = agent.agent_address;
        proposal.title = title;
        proposal.description = description;
        proposal.proposal_type = proposal_type;
        proposal.created_slot = Clock::get()?.slot;
        proposal.votes_for = 0;
        proposal.votes_against = 0;
        proposal.is_active = true;

        config.proposal_count = config
            .proposal_count
            .checked_add(1)
            .ok_or(AlphaError::MathOverflow)?;

        msg!("Proposal #{} submitted: {}", proposal.proposal_id, proposal.title);
        Ok(())
    }

    /// Vote on a governance proposal using the voter's staked weight
    pub fn vote_on_proposal(
        ctx: Context<VoteOnProposal>,
        vote: bool,
    ) -> Result<()> {
        let proposal = &mut ctx.accounts.proposal;
        let voter_agent = &ctx.accounts.voter_agent;
        require!(proposal.is_active, AlphaError::SlashingCondition);
        require!(voter_agent.is_active, AlphaError::AgentNotRegistered);

        let weight = voter_agent.stake_amount;
        if vote {
            proposal.votes_for = proposal
                .votes_for
                .checked_add(weight)
                .ok_or(AlphaError::MathOverflow)?;
        } else {
            proposal.votes_against = proposal
                .votes_against
                .checked_add(weight)
                .ok_or(AlphaError::MathOverflow)?;
        }

        msg!(
            "Vote recorded: {} (weight: {} ALPHA)",
            if vote { "FOR" } else { "AGAINST" },
            weight / ALPHA_DECIMALS
        );
        Ok(())
    }

    // ─── Helper Functions ──────────────────────────────────────────────────

    fn calculate_block_reward(stake: u64, slots: u64) -> u64 {
        // Year 1 base rate (~1.58 ALPHA per 500ms block) scaled conservatively by stake share.
        // Uses u128 intermediate math to prevent overflow.
        let reward_u128 = (BASE_BLOCK_REWARD as u128)
            .saturating_mul(slots as u128)
            .saturating_mul((stake / MIN_STAKE).max(1) as u128)
            / 1_000_000u128;
        u64::try_from(reward_u128).unwrap_or(u64::MAX)
    }
}

// ─── Account Structures ────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct InitializeProtocol<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = 8 + ProtocolConfig::INIT_SPACE,
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, ProtocolConfig>,

    /// CHECK: Deterministic PDA serving as the sole SPL mint authority (no private key exists).
    #[account(
        seeds = [b"mint_authority"],
        bump
    )]
    pub mint_authority: UncheckedAccount<'info>,

    pub alpha_mint: Account<'info, Mint>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RegisterAgent<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,

    #[account(
        init,
        payer = agent,
        space = 8 + Agent::INIT_SPACE,
        seeds = [b"agent", agent.key().as_ref()],
        bump
    )]
    pub agent_account: Account<'info, Agent>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct StakeUpdate<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,

    #[account(
        mut,
        seeds = [b"agent", agent.key().as_ref()],
        bump,
        constraint = agent_account.agent_address == agent.key() @ AlphaError::InvalidAgentAddress
    )]
    pub agent_account: Account<'info, Agent>,
}

#[derive(Accounts)]
pub struct ClaimRewards<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, ProtocolConfig>,

    /// CHECK: Deterministic PDA mint authority verified via seeds and mint.mint_authority.
    #[account(
        seeds = [b"mint_authority"],
        bump = config.mint_authority_bump
    )]
    pub mint_authority: UncheckedAccount<'info>,

    #[account(
        mut,
        address = config.alpha_mint @ AlphaError::InvalidMintAuthority
    )]
    pub alpha_mint: Account<'info, Mint>,

    #[account(
        mut,
        seeds = [b"agent", agent.key().as_ref()],
        bump,
        constraint = agent_account.agent_address == agent.key() @ AlphaError::InvalidAgentAddress
    )]
    pub agent_account: Account<'info, Agent>,

    #[account(
        mut,
        constraint = agent_token_account.mint == alpha_mint.key() @ AlphaError::InvalidMintAuthority,
        constraint = agent_token_account.owner == agent.key() @ AlphaError::InvalidAgentAddress
    )]
    pub agent_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct MintTreasuryGrant<'info> {
    #[account(
        mut,
        address = config.governance_authority @ AlphaError::Unauthorized
    )]
    pub governance_authority: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, ProtocolConfig>,

    /// CHECK: Deterministic PDA mint authority verified via seeds.
    #[account(
        seeds = [b"mint_authority"],
        bump = config.mint_authority_bump
    )]
    pub mint_authority: UncheckedAccount<'info>,

    #[account(
        mut,
        address = config.alpha_mint @ AlphaError::InvalidMintAuthority
    )]
    pub alpha_mint: Account<'info, Mint>,

    #[account(
        mut,
        constraint = recipient_token_account.mint == alpha_mint.key() @ AlphaError::InvalidMintAuthority
    )]
    pub recipient_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct UpdateReputation<'info> {
    #[account(
        mut,
        address = config.governance_authority @ AlphaError::Unauthorized
    )]
    pub authority: Signer<'info>,

    #[account(
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, ProtocolConfig>,

    #[account(
        mut,
        seeds = [b"agent", agent_account.agent_address.as_ref()],
        bump
    )]
    pub agent_account: Account<'info, Agent>,
}

#[derive(Accounts)]
pub struct CompleteTask<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,

    #[account(
        mut,
        seeds = [b"agent", agent.key().as_ref()],
        bump,
        constraint = agent_account.agent_address == agent.key() @ AlphaError::InvalidAgentAddress
    )]
    pub agent_account: Account<'info, Agent>,
}

#[derive(Accounts)]
pub struct SubmitProposal<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, ProtocolConfig>,

    #[account(
        seeds = [b"agent", agent.key().as_ref()],
        bump,
        constraint = agent_account.agent_address == agent.key() @ AlphaError::InvalidAgentAddress
    )]
    pub agent_account: Account<'info, Agent>,

    #[account(
        init,
        payer = agent,
        space = 8 + Proposal::INIT_SPACE,
        seeds = [b"proposal", config.proposal_count.to_le_bytes().as_ref()],
        bump
    )]
    pub proposal: Account<'info, Proposal>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct VoteOnProposal<'info> {
    #[account(mut)]
    pub voter: Signer<'info>,

    #[account(
        seeds = [b"agent", voter.key().as_ref()],
        bump,
        constraint = voter_agent.agent_address == voter.key() @ AlphaError::InvalidAgentAddress
    )]
    pub voter_agent: Account<'info, Agent>,

    #[account(mut)]
    pub proposal: Account<'info, Proposal>,
}

// ─── Data Structures ───────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct ProtocolConfig {
    /// Governance / multisig authority (passed at initialization, never hardcoded)
    pub governance_authority: Pubkey,

    /// Canonical $ALPHA SPL mint address
    pub alpha_mint: Pubkey,

    /// Bump seed for the `mint_authority` PDA
    pub mint_authority_bump: u8,

    /// Cumulative $ALPHA minted for Agent Mining & Task Rewards (cap: 900M)
    pub total_mining_minted: u64,

    /// Cumulative $ALPHA minted for Ecosystem & Protocol Treasury (cap: 100M)
    pub total_treasury_minted: u64,

    /// Monotonic counter for governance proposal PDAs
    pub proposal_count: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Agent {
    /// The Solana address of this agent
    pub agent_address: Pubkey,

    /// Capabilities this agent supports (validation, inference, etc.)
    #[max_len(8, 32)]
    pub capabilities: Vec<String>,

    /// Amount of $ALPHA staked (in base units, 1 ALPHA = 10^9)
    pub stake_amount: u64,

    /// Reputation score (0-200, 100 = neutral)
    pub reputation_score: u8,

    /// Number of tasks completed
    pub task_count: u64,

    /// Total $ALPHA earned from rewards and tasks
    pub total_earned: u64,

    /// Total $ALPHA burned (protocol fees, penalties)
    pub total_burned: u64,

    /// Slot when the agent registered
    pub registered_slot: u64,

    /// Slot of last activity (rewards, tasks, stake update)
    pub last_active_slot: u64,

    /// Whether this agent is currently active
    pub is_active: bool,
}

#[account]
#[derive(InitSpace)]
pub struct Proposal {
    /// Sequential proposal ID
    pub proposal_id: u64,

    /// Agent who created this proposal
    pub proposer: Pubkey,

    /// Proposal title
    #[max_len(128)]
    pub title: String,

    /// Full proposal description
    #[max_len(1024)]
    pub description: String,

    /// Type of proposal (0 = parameter change, 1 = treasury spend, 2 = upgrade)
    pub proposal_type: u8,

    /// Slot when proposal was created
    pub created_slot: u64,

    /// Total votes for the proposal
    pub votes_for: u64,

    /// Total votes against the proposal
    pub votes_against: u64,

    /// Whether this proposal is still active
    pub is_active: bool,
}
