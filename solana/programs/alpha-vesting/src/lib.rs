use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer as TokenTransfer};

declare_id!("AlphaVestX1111111111111111111111111111111111");

/// Alpha Network — On-Chain Grant & Reward Vesting Program
///
/// Manages time-locked disbursements from the Ecosystem & Protocol Treasury (10% cap)
/// and optional linear unlock schedules for agent mining/task rewards (90% cap),
/// per SPEC.md (zero VC, zero pre-mine, zero team allocation).
///
/// Vault token accounts are controlled exclusively by a Program Derived Address
/// (`seeds = [b"vault_authority"]`) — never by a hardcoded personal wallet.
#[program]
pub mod alpha_vesting {
    use super::*;

    // ─── Errors ────────────────────────────────────────────────────────────

    #[error_code]
    pub enum AlphaVestingError {
        #[msg("Cliff period not yet elapsed")]
        CliffNotElapsed,
        #[msg("Vesting period not yet complete or inactive")]
        VestingNotComplete,
        #[msg("Insufficient unlocked amount")]
        InsufficientUnlocked,
        #[msg("Invalid allocation type or parameter")]
        InvalidAllocationType,
        #[msg("Amount exceeds available vest")]
        AmountExceedsAvailable,
        #[msg("Unauthorized caller")]
        Unauthorized,
        #[msg("Arithmetic overflow")]
        MathOverflow,
        #[msg("Reward vest not configured")]
        RewardVestNotConfigured,
    }

    // ─── Constants ─────────────────────────────────────────────────────────

    pub const SECONDS_PER_DAY: i64 = 86_400;

    /// Optional reward vesting: 20% immediate + 80% linear over 30 days
    pub const REWARD_IMMEDIATE_PCT: u64 = 20;
    pub const REWARD_VEST_DAYS: i64 = 30;

    // ─── Vesting Schedules ─────────────────────────────────────────────────

    /// Create a linear vesting schedule for an Ecosystem & Protocol Treasury grant.
    ///
    /// # Allocation Types (SPEC.md aligned):
    /// - 0: Infrastructure Grant
    /// - 1: Protocol Development Grant
    /// - 2: Security Audit / Bug Bounty
    /// - 3: Community & Ecosystem Builder Grant
    pub fn create_vesting_schedule(
        ctx: Context<CreateVestingSchedule>,
        allocation_type: u8,
        total_amount: u64,
        start_time: i64,
        cliff_days: i64,
        vest_days: i64,
        immediate_pct: u64,
    ) -> Result<()> {
        require!(allocation_type <= 3, AlphaVestingError::InvalidAllocationType);
        require!(immediate_pct <= 100, AlphaVestingError::InvalidAllocationType);
        require!(cliff_days >= 0 && vest_days > 0, AlphaVestingError::InvalidAllocationType);

        let schedule = &mut ctx.accounts.vesting_schedule;
        schedule.allocation_type = allocation_type;
        schedule.total_amount = total_amount;
        schedule.start_time = start_time;
        schedule.cliff_days = cliff_days;
        schedule.vest_days = vest_days;
        schedule.immediate_pct = immediate_pct;
        schedule.claimed_amount = 0;
        schedule.is_active = true;
        schedule.recipient = ctx.accounts.recipient.key();

        msg!(
            "Vesting schedule created for {} (total: {} ALPHA, cliff: {}d, vest: {}d)",
            schedule.recipient,
            total_amount / 1_000_000_000,
            cliff_days,
            vest_days
        );
        Ok(())
    }

    /// Claim vested tokens from the PDA-controlled vesting vault.
    pub fn claim_vested(ctx: Context<ClaimVested>) -> Result<()> {
        let schedule = &mut ctx.accounts.vesting_schedule;
        let now = Clock::get()?.unix_timestamp;

        require!(schedule.is_active, AlphaVestingError::VestingNotComplete);

        let available = calculate_vested_amount(schedule, now)?;
        let claimable = available
            .checked_sub(schedule.claimed_amount)
            .ok_or(AlphaVestingError::AmountExceedsAvailable)?;

        require!(claimable > 0, AlphaVestingError::InsufficientUnlocked);

        let bump = ctx.bumps.vault_authority;
        let signer_seeds: &[&[&[u8]]] = &[&[b"vault_authority", &[bump]]];
        let cpi_accounts = TokenTransfer {
            from: ctx.accounts.vesting_vault.to_account_info(),
            to: ctx.accounts.recipient_token_account.to_account_info(),
            authority: ctx.accounts.vault_authority.to_account_info(),
        };
        let cpi_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            cpi_accounts,
            signer_seeds,
        );
        token::transfer(cpi_ctx, claimable)?;

        schedule.claimed_amount = schedule
            .claimed_amount
            .checked_add(claimable)
            .ok_or(AlphaVestingError::MathOverflow)?;

        msg!(
            "Claimed {} vested ALPHA ({} / {})",
            claimable / 1_000_000_000,
            schedule.claimed_amount / 1_000_000_000,
            schedule.total_amount / 1_000_000_000
        );
        Ok(())
    }

    /// Record an agent reward vesting tranche (20% immediate + 80% over 30 days).
    pub fn record_reward(
        ctx: Context<RecordReward>,
        nonce: u64,
        reward_amount: u64,
    ) -> Result<()> {
        let reward_vest = &mut ctx.accounts.reward_vest;
        let now = Clock::get()?.unix_timestamp;

        let immediate_amount = reward_amount
            .checked_mul(REWARD_IMMEDIATE_PCT)
            .ok_or(AlphaVestingError::MathOverflow)?
            / 100;
        let vested_amount = reward_amount
            .checked_sub(immediate_amount)
            .ok_or(AlphaVestingError::MathOverflow)?;

        reward_vest.agent_address = ctx.accounts.agent.key();
        reward_vest.nonce = nonce;
        reward_vest.total_reward = reward_amount;
        reward_vest.immediate_unlocked = immediate_amount;
        reward_vest.vested_amount = vested_amount;
        reward_vest.vested_claimed = 0;
        reward_vest.start_time = now;
        reward_vest.vest_days = REWARD_VEST_DAYS;
        reward_vest.is_active = true;

        msg!(
            "Reward vest recorded (nonce {}): {} ALPHA",
            nonce,
            reward_amount / 1_000_000_000
        );
        Ok(())
    }

    /// Claim unlocked agent reward tokens from the PDA-controlled reward vault.
    pub fn claim_reward_vest(ctx: Context<ClaimRewardVest>) -> Result<()> {
        let reward_vest = &mut ctx.accounts.reward_vest;
        let now = Clock::get()?.unix_timestamp;

        require!(reward_vest.is_active, AlphaVestingError::RewardVestNotConfigured);

        let vested_available = calculate_reward_vested_amount(reward_vest, now)?;
        let claimable = vested_available
            .checked_sub(reward_vest.vested_claimed)
            .ok_or(AlphaVestingError::AmountExceedsAvailable)?;

        require!(claimable > 0, AlphaVestingError::InsufficientUnlocked);

        let bump = ctx.bumps.vault_authority;
        let signer_seeds: &[&[&[u8]]] = &[&[b"vault_authority", &[bump]]];
        let cpi_accounts = TokenTransfer {
            from: ctx.accounts.reward_vault.to_account_info(),
            to: ctx.accounts.recipient_token_account.to_account_info(),
            authority: ctx.accounts.vault_authority.to_account_info(),
        };
        let cpi_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            cpi_accounts,
            signer_seeds,
        );
        token::transfer(cpi_ctx, claimable)?;

        reward_vest.vested_claimed = reward_vest
            .vested_claimed
            .checked_add(claimable)
            .ok_or(AlphaVestingError::MathOverflow)?;

        msg!("Claimed {} vested reward ALPHA", claimable / 1_000_000_000);
        Ok(())
    }

    // ─── Helper Functions ──────────────────────────────────────────────────

    fn calculate_vested_amount(schedule: &VestingSchedule, now: i64) -> Result<u64> {
        let immediate = (schedule.total_amount as u128)
            .saturating_mul(schedule.immediate_pct as u128)
            / 100u128;

        if now <= schedule.start_time {
            return Ok(immediate as u64);
        }

        let elapsed = (now - schedule.start_time) as u128;
        let cliff_seconds = (schedule.cliff_days * SECONDS_PER_DAY) as u128;
        let vest_seconds = (schedule.vest_days * SECONDS_PER_DAY) as u128;

        if elapsed < cliff_seconds {
            return Ok(immediate as u64);
        }

        let vested_after_cliff = elapsed.saturating_sub(cliff_seconds);
        let remaining_to_vest = (schedule.total_amount as u128).saturating_sub(immediate);
        let vest_progress = vested_after_cliff
            .saturating_mul(remaining_to_vest)
            / vest_seconds.max(1);

        let total_available = immediate.saturating_add(vest_progress);
        Ok(total_available.min(schedule.total_amount as u128) as u64)
    }

    fn calculate_reward_vested_amount(reward_vest: &RewardVest, now: i64) -> Result<u64> {
        if now <= reward_vest.start_time {
            return Ok(reward_vest.immediate_unlocked);
        }

        let elapsed = (now - reward_vest.start_time) as u128;
        let vest_seconds = (reward_vest.vest_days * SECONDS_PER_DAY) as u128;

        if elapsed < vest_seconds {
            let vested = elapsed.saturating_mul(reward_vest.vested_amount as u128)
                / vest_seconds.max(1);
            let total = (reward_vest.immediate_unlocked as u128).saturating_add(vested);
            return Ok(total.min(reward_vest.total_reward as u128) as u64);
        }

        Ok(reward_vest.total_reward)
    }
}

// ─── Account Structures ────────────────────────────────────────────────────

#[derive(Accounts)]
#[instruction(allocation_type: u8)]
pub struct CreateVestingSchedule<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    pub recipient: SystemAccount<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + VestingSchedule::INIT_SPACE,
        seeds = [b"vesting", recipient.key().as_ref(), &[allocation_type]],
        bump
    )]
    pub vesting_schedule: Account<'info, VestingSchedule>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClaimVested<'info> {
    #[account(mut)]
    pub claimer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"vesting", claimer.key().as_ref(), &[vesting_schedule.allocation_type]],
        bump,
        constraint = vesting_schedule.recipient == claimer.key() @ AlphaVestingError::Unauthorized
    )]
    pub vesting_schedule: Account<'info, VestingSchedule>,

    #[account(
        mut,
        constraint = vesting_vault.mint == recipient_token_account.mint,
        constraint = vesting_vault.owner == vault_authority.key() @ AlphaVestingError::Unauthorized
    )]
    pub vesting_vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = recipient_token_account.owner == claimer.key() @ AlphaVestingError::Unauthorized
    )]
    pub recipient_token_account: Account<'info, TokenAccount>,

    /// CHECK: Deterministic PDA authority controlling the vesting vault.
    #[account(
        seeds = [b"vault_authority"],
        bump
    )]
    pub vault_authority: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct RecordReward<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    pub agent: SystemAccount<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + RewardVest::INIT_SPACE,
        seeds = [b"reward", agent.key().as_ref(), nonce.to_le_bytes().as_ref()],
        bump
    )]
    pub reward_vest: Account<'info, RewardVest>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClaimRewardVest<'info> {
    #[account(mut)]
    pub claimer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"reward", claimer.key().as_ref(), reward_vest.nonce.to_le_bytes().as_ref()],
        bump,
        constraint = reward_vest.agent_address == claimer.key() @ AlphaVestingError::Unauthorized
    )]
    pub reward_vest: Account<'info, RewardVest>,

    #[account(
        mut,
        constraint = reward_vault.mint == recipient_token_account.mint,
        constraint = reward_vault.owner == vault_authority.key() @ AlphaVestingError::Unauthorized
    )]
    pub reward_vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = recipient_token_account.owner == claimer.key() @ AlphaVestingError::Unauthorized
    )]
    pub recipient_token_account: Account<'info, TokenAccount>,

    /// CHECK: Deterministic PDA authority controlling the reward vault.
    #[account(
        seeds = [b"vault_authority"],
        bump
    )]
    pub vault_authority: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
}

// ─── Data Structures ───────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct VestingSchedule {
    /// Grant category (0=infrastructure, 1=development, 2=security, 3=ecosystem)
    pub allocation_type: u8,
    pub total_amount: u64,
    pub start_time: i64,
    pub cliff_days: i64,
    pub vest_days: i64,
    pub immediate_pct: u64,
    pub claimed_amount: u64,
    pub is_active: bool,
    pub recipient: Pubkey,
}

#[account]
#[derive(InitSpace)]
pub struct RewardVest {
    pub agent_address: Pubkey,
    pub nonce: u64,
    pub total_reward: u64,
    pub immediate_unlocked: u64,
    pub vested_amount: u64,
    pub vested_claimed: u64,
    pub start_time: i64,
    pub vest_days: i64,
    pub is_active: bool,
}
