use alpha_escrow::*;
use solana_program_test::*;
use solana_sdk::{
    account::Account, clock::Clock, instruction::{AccountMeta, Instruction, InstructionError}, program_option::COption,
    program_pack::Pack, pubkey::Pubkey, rent::Rent, signature::{Keypair, Signer}, system_program,
    transaction::{Transaction, TransactionError},
};
use spl_token::state::{Account as Tok, AccountState, Mint};

struct World { c: ProgramTestContext, pid: Pubkey, mint: Pubkey, sponsor: Keypair, arbiter: Keypair, s_tok: Pubkey, a_tok: Pubkey, o_tok: Pubkey, x_tok: Pubkey, text: [u8; TEXT_LEN] }

fn tok(mint: Pubkey, owner: Pubkey, amount: u64) -> Account {
    let mut data = vec![0; Tok::LEN];
    Tok { mint, owner, amount, state: AccountState::Initialized, ..Default::default() }.pack_into_slice(&mut data);
    Account { lamports: Rent::default().minimum_balance(Tok::LEN), data, owner: spl_token::ID, ..Default::default() }
}

impl World {
    async fn new() -> Self {
        let pid = Pubkey::new_unique();
        // Runs the compiled program when BPF_OUT_DIR is set, otherwise native code.
        let mut t = ProgramTest::new("alpha_escrow", pid, processor!(process));
        let (sponsor, arbiter, mint) = (Keypair::new(), Keypair::new(), Pubkey::new_unique());
        let (s_tok, a_tok, o_tok, x_tok) = (Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique());
        let mut data = vec![0; Mint::LEN];
        Mint { mint_authority: COption::None, supply: 10_000, decimals: 6, is_initialized: true, freeze_authority: COption::None }.pack_into_slice(&mut data);
        t.add_account(mint, Account { lamports: 10_000_000, data, owner: spl_token::ID, ..Default::default() });
        t.add_account(s_tok, tok(mint, sponsor.pubkey(), 10_000));
        t.add_account(a_tok, tok(mint, Pubkey::new_unique(), 0));
        t.add_account(o_tok, tok(mint, OPERATOR, 0));
        t.add_account(x_tok, tok(mint, arbiter.pubkey(), 0));
        for k in [&sponsor, &arbiter] {
            t.add_account(k.pubkey(), Account { lamports: 1_000_000_000, ..Default::default() });
        }
        Self { c: t.start_with_context().await, pid, mint, sponsor, arbiter, s_tok, a_tok, o_tok, x_tok, text: [b'a'; TEXT_LEN] }
    }
    fn job(&self) -> Pubkey { job_address(&self.pid, &self.sponsor.pubkey(), 7).0 }
    fn vault(&self) -> Pubkey { vault_address(&self.pid, &self.job()).0 }
    async fn now(&mut self) -> i64 { self.c.banks_client.get_sysvar::<Clock>().await.unwrap().unix_timestamp }
    async fn skip(&mut self, secs: i64) {
        let mut c: Clock = self.c.banks_client.get_sysvar().await.unwrap();
        c.unix_timestamp += secs;
        self.c.set_sysvar(&c);
    }
    async fn send(&mut self, ix: Instruction, who: &Keypair) -> Result<(), u32> {
        let bh = self.c.get_new_latest_blockhash().await.unwrap();
        let tx = Transaction::new_signed_with_payer(&[ix], Some(&self.c.payer.pubkey()), &[&self.c.payer, who], bh);
        match self.c.banks_client.process_transaction(tx).await {
            Ok(()) => Ok(()),
            Err(BanksClientError::TransactionError(TransactionError::InstructionError(_, InstructionError::Custom(n)))) => Err(n),
            Err(_) => Err(999),
        }
    }
    async fn open(&mut self, amount: u64, secs: i64) -> Result<(), u32> {
        let d = self.now().await + secs;
        let mut data = vec![0];
        for n in [7, amount, d as u64] { data.extend(n.to_le_bytes()); }
        data.extend(self.text);
        let s = self.sponsor.insecure_clone();
        let ix = Instruction { program_id: self.pid, data, accounts: vec![
            AccountMeta::new(s.pubkey(), true), AccountMeta::new(self.job(), false), AccountMeta::new(self.vault(), false),
            AccountMeta::new_readonly(self.mint, false), AccountMeta::new(self.s_tok, false), AccountMeta::new_readonly(self.arbiter.pubkey(), false),
            AccountMeta::new_readonly(spl_token::ID, false), AccountMeta::new_readonly(system_program::ID, false)] };
        self.send(ix, &s).await
    }
    async fn pay(&mut self, who: &Keypair, amount: u64, to: Pubkey, op: Pubkey) -> Result<(), u32> {
        let mut data = vec![1]; data.extend(amount.to_le_bytes());
        let ix = Instruction { program_id: self.pid, data, accounts: vec![
            AccountMeta::new_readonly(who.pubkey(), true), AccountMeta::new(self.job(), false), AccountMeta::new(self.vault(), false),
            AccountMeta::new(to, false), AccountMeta::new(op, false), AccountMeta::new_readonly(spl_token::ID, false)] };
        self.send(ix, who).await
    }
    async fn refund(&mut self, who: &Keypair, to: Pubkey) -> Result<(), u32> {
        let ix = Instruction { program_id: self.pid, data: vec![2], accounts: vec![
            AccountMeta::new(who.pubkey(), true), AccountMeta::new(self.job(), false), AccountMeta::new(self.vault(), false),
            AccountMeta::new(to, false), AccountMeta::new_readonly(spl_token::ID, false)] };
        self.send(ix, who).await
    }
    async fn bal(&mut self, k: Pubkey) -> u64 {
        match self.c.banks_client.get_account(k).await.unwrap() { Some(a) if !a.data.is_empty() => Tok::unpack(&a.data).unwrap().amount, _ => 0 }
    }
}

#[tokio::test]
async fn money_only_goes_where_it_should() {
    let mut w = World::new().await;
    let (s, a, thief) = (w.sponsor.insecure_clone(), w.arbiter.insecure_clone(), Keypair::new());
    let (at, ot, st, xt) = (w.a_tok, w.o_tok, w.s_tok, w.x_tok);

    assert_eq!(w.open(1_000, 60).await, Err(EscrowError::BadDeadline as u32));
    assert_eq!(w.open(1, 7_200).await, Err(EscrowError::BadAmount as u32));
    w.text[0] = 0xff;
    assert_eq!(w.open(1_000, 7_200).await, Err(EscrowError::BadText as u32));
    w.text[0] = b'a';
    // Someone sends lamports to the job address first, to block it.
    let job = w.job();
    w.c.set_account(&job, &Account { lamports: 5, ..Default::default() }.into());
    assert_eq!(w.open(1_000, 7_200).await, Ok(()));
    assert_eq!(w.open(1_000, 7_200).await, Err(999), "same job twice");
    assert_eq!((w.bal(st).await, w.bal(w.vault()).await), (9_000, 1_000));
    let raw = w.c.banks_client.get_account(job).await.unwrap().unwrap().data;
    assert_eq!(Job::unpack(&raw).unwrap().text, w.text);

    assert_eq!(w.pay(&thief, 100, at, ot).await, Err(EscrowError::NotAllowed as u32));
    assert_eq!(w.pay(&a, 100, at, xt).await, Err(EscrowError::WrongAccount as u32), "fee cannot be redirected");
    assert_eq!(w.pay(&a, 1_001, at, ot).await, Err(EscrowError::BadAmount as u32));
    assert_eq!(w.pay(&a, 1, at, ot).await, Err(EscrowError::BadAmount as u32), "too small to carry a fee");
    assert_eq!(w.pay(&a, 500, at, ot).await, Ok(()));
    assert_eq!((w.bal(at).await, w.bal(ot).await), (450, 50));

    assert_eq!(w.refund(&s, st).await, Err(EscrowError::TooEarly as u32), "sponsor cannot pull out early");
    w.skip(8_000).await;
    assert_eq!(w.pay(&a, 100, at, ot).await, Err(EscrowError::TooLate as u32));
    assert_eq!(w.refund(&a, xt).await, Err(EscrowError::NotAllowed as u32));
    assert_eq!(w.pay(&s, 100, at, ot).await, Ok(()), "sponsor may still pay late");
    assert_eq!(w.refund(&s, st).await, Ok(()));
    assert_eq!((w.bal(st).await, w.bal(at).await, w.bal(ot).await, w.bal(w.vault()).await), (9_400, 540, 60, 0));
    assert!(w.refund(&s, st).await.is_err(), "refund twice");
    assert!(w.pay(&s, 100, at, ot).await.is_err(), "pay from a closed job");
}

#[tokio::test]
async fn a_forged_job_is_refused() {
    let mut w = World::new().await;
    assert_eq!(w.open(1_000, 7_200).await, Ok(()));
    let (thief, at, ot) = (Keypair::new(), w.a_tok, w.o_tok);
    // Same bytes, but the thief as sponsor, in an account another program owns.
    let mut acc = w.c.banks_client.get_account(w.job()).await.unwrap().unwrap();
    acc.data[1..33].copy_from_slice(thief.pubkey().as_ref());
    acc.owner = Pubkey::new_unique();
    let fake = Pubkey::new_unique();
    w.c.set_account(&fake, &acc.into());
    let mut data = vec![1]; data.extend(100u64.to_le_bytes());
    let ix = Instruction { program_id: w.pid, data, accounts: vec![
        AccountMeta::new_readonly(thief.pubkey(), true), AccountMeta::new(fake, false), AccountMeta::new(w.vault(), false),
        AccountMeta::new(at, false), AccountMeta::new(ot, false), AccountMeta::new_readonly(spl_token::ID, false)] };
    assert!(w.send(ix, &thief).await.is_err());
    assert_eq!(w.bal(w.vault()).await, 1_000);
}
