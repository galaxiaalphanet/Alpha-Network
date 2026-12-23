//! Alpha Escrow: pays AI agents for work, with no admin key.
//!
//! A sponsor locks tokens (for example USDC) in a job. Payments leave the vault
//! only as 90% to an agent and 10% to the operator. Whatever is left returns to
//! the sponsor after the deadline.
//!
//! A job carries public text: what the sponsor wants to be called (or nothing), a
//! title, and the hash of the full brief, so nobody can change the brief later.
//! The name is only what the sponsor typed. Nothing proves it.
//!
//! What each party can do:
//!   sponsor   open a job, pay agents, take back the rest after the deadline
//!   arbiter   chosen by the sponsor per job; may pay agents until the deadline
//!   operator  receives the fee, and controls nothing
//!
//! The fee and the operator address are fixed when the program is built, so
//! changing them takes a visible program upgrade. Give up the upgrade authority,
//! or hold it in a multisig, before real use.

#![allow(unexpected_cfgs)]

use solana_program::{
    account_info::{next_account_info, AccountInfo},
    clock::Clock,
    entrypoint::ProgramResult,
    msg,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    program_pack::Pack,
    pubkey::Pubkey,
    rent::Rent,
    system_instruction, system_program,
    sysvar::Sysvar,
};
use spl_token::state::{Account as TokenAccount, Mint};

/// Fee receiver. Set ALPHA_OPERATOR when building.
pub const OPERATOR: Pubkey = Pubkey::from_str_const(env!("ALPHA_OPERATOR"));
pub const FEE_PERCENT: u64 = 10;
pub const MIN_AMOUNT: u64 = 100;
pub const MIN_DURATION: i64 = 3_600;
pub const MAX_DURATION: i64 = 365 * 86_400;
pub const NAME_LEN: usize = 32;
pub const TITLE_LEN: usize = 80;
/// Public text of a job: name, title (both UTF-8, zero padded), SHA-256 of the brief.
pub const TEXT_LEN: usize = NAME_LEN + TITLE_LEN + 32;

#[cfg(not(feature = "no-entrypoint"))]
solana_program::entrypoint!(process);

#[repr(u32)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EscrowError {
    NotAllowed = 1,
    BadDeadline,
    BadAmount,
    TooEarly,
    TooLate,
    WrongAccount,
    BadText,
}
impl From<EscrowError> for ProgramError {
    fn from(e: EscrowError) -> Self {
        ProgramError::Custom(e as u32)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Job {
    pub sponsor: Pubkey,
    pub arbiter: Pubkey,
    pub mint: Pubkey,
    pub id: u64,
    pub funded: u64,
    pub paid: u64,
    pub deadline: i64,
    pub bump: u8,
    pub text: [u8; TEXT_LEN],
}

impl Job {
    pub const LEN: usize = 1 + 32 * 3 + 8 * 4 + 1 + TEXT_LEN;
    const TAG: u8 = 1;

    pub fn unpack(d: &[u8]) -> Result<Self, ProgramError> {
        if d.len() != Self::LEN || d[0] != Self::TAG {
            return Err(ProgramError::InvalidAccountData);
        }
        let key = |i: usize| Pubkey::new_from_array(d[i..i + 32].try_into().unwrap());
        let num = |i: usize| u64::from_le_bytes(d[i..i + 8].try_into().unwrap());
        Ok(Self {
            sponsor: key(1),
            arbiter: key(33),
            mint: key(65),
            id: num(97),
            funded: num(105),
            paid: num(113),
            deadline: num(121) as i64,
            bump: d[129],
            text: d[130..].try_into().unwrap(),
        })
    }

    fn pack(&self, d: &mut [u8]) {
        d[0] = Self::TAG;
        d[1..33].copy_from_slice(self.sponsor.as_ref());
        d[33..65].copy_from_slice(self.arbiter.as_ref());
        d[65..97].copy_from_slice(self.mint.as_ref());
        d[97..105].copy_from_slice(&self.id.to_le_bytes());
        d[105..113].copy_from_slice(&self.funded.to_le_bytes());
        d[113..121].copy_from_slice(&self.paid.to_le_bytes());
        d[121..129].copy_from_slice(&self.deadline.to_le_bytes());
        d[129] = self.bump;
        d[130..].copy_from_slice(&self.text);
    }
}

pub fn job_address(program: &Pubkey, sponsor: &Pubkey, id: u64) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"job", sponsor.as_ref(), &id.to_le_bytes()], program)
}
pub fn vault_address(program: &Pubkey, job: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"vault", job.as_ref()], program)
}

const OPEN_LEN: usize = 24 + TEXT_LEN;

pub fn process(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (tag, rest) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?;
    let num = |i: usize| -> Result<u64, ProgramError> {
        rest.get(i * 8..i * 8 + 8)
            .map(|b| u64::from_le_bytes(b.try_into().unwrap()))
            .ok_or(ProgramError::InvalidInstructionData)
    };
    match (tag, rest.len()) {
        (0, OPEN_LEN) => open(program, accounts, num(0)?, num(1)?, num(2)? as i64, rest[24..].try_into().unwrap()),
        (1, 8) => pay(program, accounts, num(0)?),
        (2, 0) => refund(program, accounts),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

/// Accounts: sponsor (signer, writable), job (w), vault (w), mint, sponsor's
/// token account (w), arbiter, token program, system program.
fn open(program: &Pubkey, accounts: &[AccountInfo], id: u64, amount: u64, deadline: i64, text: [u8; TEXT_LEN]) -> ProgramResult {
    let it = &mut accounts.iter();
    let sponsor = next_account_info(it)?;
    let job_ai = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let mint = next_account_info(it)?;
    let source = next_account_info(it)?;
    let arbiter = next_account_info(it)?;
    let token = next_account_info(it)?;
    let system = next_account_info(it)?;

    if !sponsor.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !spl_token::check_id(token.key) || !system_program::check_id(system.key) || !spl_token::check_id(mint.owner) {
        return Err(ProgramError::IncorrectProgramId);
    }
    Mint::unpack(&mint.try_borrow_data()?)?;
    if amount < MIN_AMOUNT {
        return Err(EscrowError::BadAmount.into());
    }
    for part in [&text[..NAME_LEN], &text[NAME_LEN..NAME_LEN + TITLE_LEN]] {
        if core::str::from_utf8(part).is_err() {
            return Err(EscrowError::BadText.into());
        }
    }
    let now = Clock::get()?.unix_timestamp;
    let length = deadline.checked_sub(now).ok_or(EscrowError::BadDeadline)?;
    if !(MIN_DURATION..=MAX_DURATION).contains(&length) {
        return Err(EscrowError::BadDeadline.into());
    }
    let (job_key, bump) = job_address(program, sponsor.key, id);
    let (vault_key, vault_bump) = vault_address(program, &job_key);
    if job_key != *job_ai.key || vault_key != *vault.key {
        return Err(EscrowError::WrongAccount.into());
    }

    let id_bytes = id.to_le_bytes();
    create(sponsor, job_ai, system, Job::LEN, program, &[b"job", sponsor.key.as_ref(), &id_bytes, &[bump]])?;
    create(sponsor, vault, system, TokenAccount::LEN, &spl_token::ID, &[b"vault", job_key.as_ref(), &[vault_bump]])?;
    invoke(
        &spl_token::instruction::initialize_account3(&spl_token::ID, vault.key, mint.key, &job_key)?,
        &[vault.clone(), mint.clone()],
    )?;
    invoke(
        &spl_token::instruction::transfer(&spl_token::ID, source.key, vault.key, sponsor.key, &[], amount)?,
        &[source.clone(), vault.clone(), sponsor.clone()],
    )?;
    Job { sponsor: *sponsor.key, arbiter: *arbiter.key, mint: *mint.key, id, funded: amount, paid: 0, deadline, bump, text }
        .pack(&mut job_ai.try_borrow_mut_data()?);
    msg!("open {}", amount);
    Ok(())
}

/// Accounts: sponsor or arbiter (signer), job (w), vault (w), agent's token
/// account (w), operator's token account (w), token program.
fn pay(program: &Pubkey, accounts: &[AccountInfo], amount: u64) -> ProgramResult {
    let it = &mut accounts.iter();
    let caller = next_account_info(it)?;
    let job_ai = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let agent = next_account_info(it)?;
    let operator = next_account_info(it)?;
    let token = next_account_info(it)?;

    if !caller.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let mut job = load(program, job_ai, vault, token)?;
    if *caller.key != job.sponsor {
        if *caller.key != job.arbiter {
            return Err(EscrowError::NotAllowed.into());
        }
        if Clock::get()?.unix_timestamp > job.deadline {
            return Err(EscrowError::TooLate.into());
        }
    }
    let left = job.funded.checked_sub(job.paid).ok_or(ProgramError::ArithmeticOverflow)?;
    if amount < MIN_AMOUNT / FEE_PERCENT || amount > left {
        return Err(EscrowError::BadAmount.into());
    }
    if !spl_token::check_id(operator.owner) || !spl_token::check_id(agent.owner) || agent.key == vault.key {
        return Err(EscrowError::WrongAccount.into());
    }
    let op = TokenAccount::unpack(&operator.try_borrow_data()?)?;
    if op.owner != OPERATOR || op.mint != job.mint {
        return Err(EscrowError::WrongAccount.into());
    }

    let fee = amount.checked_mul(FEE_PERCENT).ok_or(ProgramError::ArithmeticOverflow)? / 100;
    job.paid += amount; // cannot overflow: amount <= left
    job.pack(&mut job_ai.try_borrow_mut_data()?);
    send(&job, job_ai, vault, agent, amount - fee)?;
    send(&job, job_ai, vault, operator, fee)?;
    msg!("pay {} fee {}", amount - fee, fee);
    Ok(())
}

/// Accounts: sponsor (signer, w), job (w), vault (w), sponsor's token account
/// (w), token program. After the deadline only.
fn refund(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let sponsor = next_account_info(it)?;
    let job_ai = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let dest = next_account_info(it)?;
    let token = next_account_info(it)?;

    if !sponsor.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let job = load(program, job_ai, vault, token)?;
    if *sponsor.key != job.sponsor {
        return Err(EscrowError::NotAllowed.into());
    }
    if Clock::get()?.unix_timestamp <= job.deadline {
        return Err(EscrowError::TooEarly.into());
    }
    if dest.key == vault.key {
        return Err(EscrowError::WrongAccount.into());
    }
    // The real balance, so tokens sent here by mistake cannot block closing.
    let balance = TokenAccount::unpack(&vault.try_borrow_data()?)?.amount;
    if balance > 0 {
        send(&job, job_ai, vault, dest, balance)?;
    }
    let id = job.id.to_le_bytes();
    invoke_signed(
        &spl_token::instruction::close_account(&spl_token::ID, vault.key, sponsor.key, job_ai.key, &[])?,
        &[vault.clone(), sponsor.clone(), job_ai.clone()],
        &[&[b"job", job.sponsor.as_ref(), &id, &[job.bump]]],
    )?;
    // Close the job so it cannot be used again.
    let rent = job_ai.lamports();
    **sponsor.try_borrow_mut_lamports()? += rent;
    **job_ai.try_borrow_mut_lamports()? = 0;
    job_ai.realloc(0, false)?;
    job_ai.assign(&system_program::ID);
    msg!("refund {}", balance);
    Ok(())
}

/// Reads a job after checking that it, its vault and the token program are real.
fn load(program: &Pubkey, job_ai: &AccountInfo, vault: &AccountInfo, token: &AccountInfo) -> Result<Job, ProgramError> {
    if job_ai.owner != program {
        return Err(ProgramError::IllegalOwner);
    }
    if !spl_token::check_id(token.key) {
        return Err(ProgramError::IncorrectProgramId);
    }
    let job = Job::unpack(&job_ai.try_borrow_data()?)?;
    if vault_address(program, job_ai.key).0 != *vault.key {
        return Err(EscrowError::WrongAccount.into());
    }
    Ok(job)
}

fn send<'a>(job: &Job, job_ai: &AccountInfo<'a>, vault: &AccountInfo<'a>, to: &AccountInfo<'a>, amount: u64) -> ProgramResult {
    let id = job.id.to_le_bytes();
    invoke_signed(
        &spl_token::instruction::transfer(&spl_token::ID, vault.key, to.key, job_ai.key, &[], amount)?,
        &[vault.clone(), to.clone(), job_ai.clone()],
        &[&[b"job", job.sponsor.as_ref(), &id, &[job.bump]]],
    )
}

/// Creates a program-derived account. Works even if someone sent lamports to the
/// address first, which would make a plain create_account fail.
fn create<'a>(payer: &AccountInfo<'a>, new: &AccountInfo<'a>, system: &AccountInfo<'a>, len: usize, owner: &Pubkey, seeds: &[&[u8]]) -> ProgramResult {
    if !system_program::check_id(new.owner) || !new.data_is_empty() {
        return Err(ProgramError::AccountAlreadyInitialized);
    }
    let need = Rent::get()?.minimum_balance(len).saturating_sub(new.lamports());
    let all = [payer.clone(), new.clone(), system.clone()];
    if need > 0 {
        invoke(&system_instruction::transfer(payer.key, new.key, need), &all)?;
    }
    invoke_signed(&system_instruction::allocate(new.key, len as u64), &all, &[seeds])?;
    invoke_signed(&system_instruction::assign(new.key, owner), &all, &[seeds])
}
