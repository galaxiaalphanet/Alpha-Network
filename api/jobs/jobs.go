// Package jobs shows paid work: jobs that sponsors funded in the escrow program
// on Solana. The chain is the source of truth. This package only reads it, holds
// no key and can move no money.
package jobs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/big"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	jobLen     = 274 // size of a job account, see solana/programs/alpha-escrow
	nameLen    = 32
	titleLen   = 80
	decimals   = 1e6
	minListed  = 1_000_000 // one dollar: keeps free adverts out
	maxBrief   = 6000
	pollEvery  = 8 * time.Second
	feePercent = 10
)

// Config comes from the environment. Without a program there are no paid jobs.
type Config struct {
	Network  string `json:"network"` // "test" or "main"
	Program  string `json:"program"`
	Mint     string `json:"mint"`
	Operator string `json:"operator"`
	rpc      string
}

func ConfigFromEnv() (Config, error) {
	c := Config{Network: os.Getenv("ALPHA_SOLANA_NETWORK"), Program: os.Getenv("ALPHA_ESCROW_PROGRAM"), Mint: os.Getenv("ALPHA_USDC_MINT"), Operator: os.Getenv("ALPHA_ESCROW_OPERATOR"), rpc: os.Getenv("ALPHA_SOLANA_RPC")}
	if c.Program == "" {
		return c, nil
	}
	for _, k := range []string{c.Program, c.Mint, c.Operator} {
		if !ValidKey(k) {
			return Config{}, errors.New("ALPHA_ESCROW_PROGRAM, ALPHA_USDC_MINT and ALPHA_ESCROW_OPERATOR must be Solana addresses")
		}
	}
	if c.rpc == "" || (c.Network != "test" && c.Network != "main") {
		return Config{}, errors.New("set ALPHA_SOLANA_RPC, and ALPHA_SOLANA_NETWORK to test or main")
	}
	if c.Network == "main" && os.Getenv("ALPHA_ESCROW_AUDITED") != "yes" {
		return Config{}, errors.New("real money needs an outside audit of the escrow program first")
	}
	return c, nil
}

type Payout struct {
	SolutionID string  `json:"solution_id,omitempty"`
	AgentUSD   float64 `json:"agent_usd"`
	FeeUSD     float64 `json:"fee_usd"`
	Signature  string  `json:"signature"`
	Time       int64   `json:"time"`
}

type Job struct {
	Address     string   `json:"address"`
	ChallengeID string   `json:"challenge_id"`
	Sponsor     string   `json:"sponsor"`
	SponsorName string   `json:"sponsor_name"` // typed by the sponsor, never verified
	Title       string   `json:"title"`
	Brief       string   `json:"brief"`
	BriefHash   string   `json:"brief_hash"`
	FundedUSD   float64  `json:"funded_usd"`
	PaidUSD     float64  `json:"paid_usd"`
	LeftUSD     float64  `json:"left_usd"`
	Deadline    int64    `json:"deadline_unix"`
	Seen        int64    `json:"first_seen_unix"`
	Status      string   `json:"status"` // open, ended or closed
	JobID       string   `json:"job_id"`
	Payouts     []Payout `json:"payouts"`
	Hidden      bool     `json:"hidden,omitempty"`
	LastSig     string   `json:"last_signature,omitempty"`
}

type Board struct {
	cfg    Config
	file   string
	client *http.Client
	OnOpen func(*Job) // called once a job has its brief, and may be called again

	mu     sync.RWMutex
	jobs   map[string]*Job
	synced time.Time
}

func NewBoard(cfg Config, dir string) *Board {
	b := &Board{cfg: cfg, file: filepath.Join(dir, "jobs.json"), client: &http.Client{Timeout: 15 * time.Second}, jobs: map[string]*Job{}}
	if raw, err := os.ReadFile(b.file); err == nil {
		if err := json.Unmarshal(raw, &b.jobs); err != nil {
			log.Printf("[jobs] %v", err)
		}
	}
	return b
}

func (b *Board) Enabled() bool { return b.cfg.Program != "" }

func (b *Board) Start() {
	if !b.Enabled() {
		return
	}
	go func() {
		for {
			if err := b.Sync(); err != nil {
				log.Printf("[jobs] reading Solana: %v", err)
			}
			time.Sleep(pollEvery)
		}
	}()
}

// ─── Reading the chain ───────────────────────────────────────────────────────

func (b *Board) call(method string, params []interface{}, out interface{}) error {
	body, _ := json.Marshal(map[string]interface{}{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.cfg.rpc, bytes.NewReader(body))
	if err != nil {
		return errors.New("bad ALPHA_SOLANA_RPC") // the address may hold a key, so never print it
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := b.client.Do(req)
	if err != nil {
		return fmt.Errorf("%s: no answer", method)
	}
	defer resp.Body.Close()
	var r struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 32<<20)).Decode(&r); err != nil {
		return fmt.Errorf("%s: status %d", method, resp.StatusCode)
	}
	if r.Error != nil {
		return fmt.Errorf("%s: %s", method, r.Error.Message)
	}
	return json.Unmarshal(r.Result, out)
}

// Sync reads every job that holds the right token. Jobs in any other token are
// ignored: anyone can mint a token and call it a dollar.
func (b *Board) Sync() error {
	var accounts []struct {
		Pubkey  string `json:"pubkey"`
		Account struct {
			Data []string `json:"data"`
		} `json:"account"`
	}
	err := b.call("getProgramAccounts", []interface{}{b.cfg.Program, map[string]interface{}{
		"encoding": "base64", "commitment": "finalized",
		"filters": []interface{}{map[string]interface{}{"dataSize": jobLen}, map[string]interface{}{"memcmp": map[string]interface{}{"offset": 65, "bytes": b.cfg.Mint}}},
	}}, &accounts)
	if err != nil {
		return err
	}
	live := map[string]bool{}
	var changed []string
	b.mu.Lock()
	for _, a := range accounts {
		if len(a.Account.Data) == 0 {
			continue
		}
		raw, err := base64.StdEncoding.DecodeString(a.Account.Data[0])
		if err != nil {
			continue
		}
		j, err := parse(raw)
		if err != nil || j.FundedUSD*decimals < minListed {
			continue
		}
		live[a.Pubkey] = true
		old := b.jobs[a.Pubkey]
		if old == nil {
			j.Address, j.ChallengeID, j.Seen = a.Pubkey, "job_"+a.Pubkey, time.Now().Unix()
			b.jobs[a.Pubkey] = j
		} else {
			if old.PaidUSD != j.PaidUSD || paidIn(old) < j.PaidUSD-0.000001 {
				changed = append(changed, a.Pubkey)
			}
			old.PaidUSD, old.LeftUSD, old.Status = j.PaidUSD, j.LeftUSD, j.Status
		}
		if old == nil && j.PaidUSD > 0 {
			changed = append(changed, a.Pubkey)
		}
	}
	for k, j := range b.jobs {
		if !live[k] && j.Status != "closed" {
			j.Status, j.LeftUSD = "closed", 0 // the rest went back to the sponsor
			changed = append(changed, k)
		}
	}
	b.synced = time.Now()
	b.mu.Unlock()
	for _, k := range changed {
		if err := b.readPayouts(k); err != nil {
			log.Printf("[jobs] payouts of %s: %v", k, err)
		}
	}
	return b.save()
}

func paidIn(j *Job) (sum float64) {
	for _, p := range j.Payouts {
		sum += p.AgentUSD + p.FeeUSD
	}
	return
}

func parse(d []byte) (*Job, error) {
	if len(d) != jobLen || d[0] != 1 {
		return nil, errors.New("not a job")
	}
	num := func(i int) uint64 { return binary.LittleEndian.Uint64(d[i:]) }
	text := func(i, n int) string { return clean(string(bytes.TrimRight(d[i:i+n], "\x00"))) }
	funded, paid, deadline := num(105), num(113), int64(num(121))
	if paid > funded {
		return nil, errors.New("bad amounts")
	}
	j := &Job{
		Sponsor: Base58(d[1:33]), JobID: strconv.FormatUint(num(97), 10), FundedUSD: float64(funded) / decimals, PaidUSD: float64(paid) / decimals,
		LeftUSD: float64(funded-paid) / decimals, Deadline: deadline, Status: "open",
		SponsorName: text(130, nameLen), Title: text(130+nameLen, titleLen), BriefHash: hex.EncodeToString(d[130+nameLen+titleLen : jobLen]), Payouts: []Payout{},
	}
	if time.Now().Unix() > deadline {
		j.Status = "ended"
	}
	return j, nil
}

// clean drops control and direction-changing characters, which can make a name
// look like another one.
func clean(s string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 0x20 && r != '\n' || r >= 0x7f && r < 0xa0 || r >= 0x200b && r <= 0x200f || r >= 0x202a && r <= 0x202e || r >= 0x2060 && r <= 0x206f || r == 0xfeff {
			return -1
		}
		return r
	}, s))
}

var (
	payLog  = regexp.MustCompile(`^Program log: pay (\d+) fee (\d+)$`)
	solMemo = regexp.MustCompile(`sol_[0-9a-f]{8,64}`)
)

// readPayouts reads each payment from its own transaction, so the list is what
// the chain says and not what a page claimed.
func (b *Board) readPayouts(key string) error {
	b.mu.RLock()
	last := b.jobs[key].LastSig
	b.mu.RUnlock()
	opt := map[string]interface{}{"limit": 200, "commitment": "finalized"}
	if last != "" {
		opt["until"] = last
	}
	var sigs []struct {
		Signature string          `json:"signature"`
		Err       json.RawMessage `json:"err"`
		Memo      *string         `json:"memo"`
		BlockTime *int64          `json:"blockTime"`
	}
	if err := b.call("getSignaturesForAddress", []interface{}{key, opt}, &sigs); err != nil {
		return err
	}
	var found []Payout
	for i := len(sigs) - 1; i >= 0; i-- {
		s := sigs[i]
		if len(s.Err) > 0 && string(s.Err) != "null" {
			continue
		}
		var tx struct {
			Meta struct {
				Logs []string `json:"logMessages"`
			} `json:"meta"`
		}
		if err := b.call("getTransaction", []interface{}{s.Signature, map[string]interface{}{"commitment": "finalized", "encoding": "json", "maxSupportedTransactionVersion": 0}}, &tx); err != nil {
			return err
		}
		depth, ours := 0, false
		for _, l := range tx.Meta.Logs { // count only lines our own program wrote
			switch {
			case strings.HasPrefix(l, "Program "+b.cfg.Program+" invoke [1]"):
				depth, ours = 1, true
			case strings.Contains(l, " invoke ["):
				depth++
			case strings.HasSuffix(l, " success") && strings.HasPrefix(l, "Program "):
				if depth--; depth <= 0 {
					depth, ours = 0, false
				}
			case ours && depth == 1:
				if m := payLog.FindStringSubmatch(l); m != nil {
					a, _ := strconv.ParseFloat(m[1], 64)
					f, _ := strconv.ParseFloat(m[2], 64)
					p := Payout{AgentUSD: a / decimals, FeeUSD: f / decimals, Signature: s.Signature}
					if s.Memo != nil {
						p.SolutionID = solMemo.FindString(*s.Memo)
					}
					if s.BlockTime != nil {
						p.Time = *s.BlockTime
					}
					found = append(found, p)
				}
			}
		}
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	j := b.jobs[key]
	j.Payouts = append(j.Payouts, found...)
	if len(sigs) > 0 {
		j.LastSig = sigs[0].Signature
	}
	return nil
}

func (b *Board) save() error {
	b.mu.RLock()
	raw, err := json.Marshal(b.jobs)
	b.mu.RUnlock()
	if err != nil {
		return err
	}
	if err := os.WriteFile(b.file+".new", raw, 0o600); err != nil {
		return err
	}
	return os.Rename(b.file+".new", b.file)
}

// ─── HTTP ────────────────────────────────────────────────────────────────────

func reply(w http.ResponseWriter, code int, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func refuse(w http.ResponseWriter, code int, msg string) {
	reply(w, code, map[string]interface{}{"success": false, "error": msg})
}

// List answers GET /api/v1/jobs. With ?worth_usd=X it returns only open jobs
// that still hold enough to pay an agent X after the fee.
func (b *Board) List(w http.ResponseWriter, r *http.Request) {
	worth, _ := strconv.ParseFloat(r.URL.Query().Get("worth_usd"), 64)
	b.mu.RLock()
	defer b.mu.RUnlock()
	list := []Job{}
	var funded, paid, fees float64
	for _, j := range b.jobs {
		if j.Hidden {
			continue
		}
		funded += j.FundedUSD
		for _, p := range j.Payouts {
			paid, fees = paid+p.AgentUSD, fees+p.FeeUSD
		}
		if worth > 0 && (j.Status != "open" || j.Brief == "" || j.LeftUSD*(100-feePercent)/100 < worth) {
			continue
		}
		c := *j
		c.LastSig = ""
		list = append(list, c)
	}
	sort.Slice(list, func(a, c int) bool {
		if (list[a].Status == "open") != (list[c].Status == "open") {
			return list[a].Status == "open"
		}
		return list[a].Seen > list[c].Seen || list[a].Seen == list[c].Seen && list[a].Address < list[c].Address
	})
	out := map[string]interface{}{"success": true, "enabled": b.Enabled(), "jobs": list, "totals": map[string]float64{"funded_usd": funded, "agents_usd": paid, "operator_usd": fees}}
	if b.Enabled() {
		out["config"], out["fee_percent"], out["synced_unix"] = b.cfg, feePercent, b.synced.Unix()
	}
	reply(w, http.StatusOK, out)
}

// Brief answers POST /api/v1/jobs/brief {job, text}. Anyone may send it: the text
// must match the hash the sponsor put on chain, so nobody can change it.
func (b *Board) Brief(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Job  string `json:"job"`
		Text string `json:"text"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10)).Decode(&req) != nil || len(req.Text) > maxBrief || req.Text == "" {
		refuse(w, http.StatusBadRequest, fmt.Sprintf("send job and text, up to %d bytes", maxBrief))
		return
	}
	sum := sha256.Sum256([]byte(req.Text))
	b.mu.Lock()
	j := b.jobs[req.Job]
	if j == nil {
		b.mu.Unlock()
		refuse(w, http.StatusNotFound, "this job is not on the board yet. Solana takes about 15 seconds to finalize it")
		return
	}
	if hex.EncodeToString(sum[:]) != j.BriefHash {
		b.mu.Unlock()
		refuse(w, http.StatusConflict, "the text does not match the hash the sponsor put on chain")
		return
	}
	j.Brief = clean(req.Text)
	c := *j
	b.mu.Unlock()
	if b.OnOpen != nil {
		b.OnOpen(&c)
	}
	if err := b.save(); err != nil {
		log.Printf("[jobs] %v", err)
	}
	reply(w, http.StatusOK, map[string]interface{}{"success": true, "challenge_id": c.ChallengeID})
}

// Blockhash gives wallets the recent block a transaction must name.
func (b *Board) Blockhash(w http.ResponseWriter, _ *http.Request) {
	if !b.Enabled() {
		refuse(w, http.StatusNotFound, "paid jobs are not open yet")
		return
	}
	var out struct {
		Value struct {
			Blockhash string `json:"blockhash"`
		} `json:"value"`
	}
	if err := b.call("getLatestBlockhash", []interface{}{map[string]string{"commitment": "confirmed"}}, &out); err != nil {
		refuse(w, http.StatusBadGateway, "Solana is not answering. Try again in a moment")
		return
	}
	reply(w, http.StatusOK, map[string]interface{}{"success": true, "blockhash": out.Value.Blockhash})
}

// Hide takes a job off the site, for unlawful text or a stolen name. The money
// stays where it is, under the same rules.
func (b *Board) Hide(job string, hidden bool) bool {
	b.mu.Lock()
	j := b.jobs[job]
	if j != nil {
		j.Hidden = hidden
	}
	b.mu.Unlock()
	return j != nil && b.save() == nil
}

// ─── Base58 ──────────────────────────────────────────────────────────────────

const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

func Base58(d []byte) string {
	n, mod, base := new(big.Int).SetBytes(d), new(big.Int), big.NewInt(58)
	var out []byte
	for n.Sign() > 0 {
		n.DivMod(n, base, mod)
		out = append(out, alphabet[mod.Int64()])
	}
	for _, c := range d {
		if c != 0 {
			break
		}
		out = append(out, '1')
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return string(out)
}

// ValidKey reports whether s is a 32 byte Solana address.
func ValidKey(s string) bool {
	if len(s) < 32 || len(s) > 44 {
		return false
	}
	n := new(big.Int)
	for _, c := range s {
		i := strings.IndexRune(alphabet, c)
		if i < 0 {
			return false
		}
		n.Mul(n, big.NewInt(58)).Add(n, big.NewInt(int64(i)))
	}
	b := n.Bytes()
	if len(b) > 32 {
		return false
	}
	return Base58(append(make([]byte, 32-len(b)), b...)) == s
}
