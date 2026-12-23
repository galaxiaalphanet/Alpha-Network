package jobs

import (
	"encoding/binary"
	"testing"
)

func TestParse(t *testing.T) {
	d := make([]byte, jobLen)
	d[0] = 1
	binary.LittleEndian.PutUint64(d[105:], 50_000_000)
	binary.LittleEndian.PutUint64(d[113:], 30_000_000)
	copy(d[130:], "Goo\u202egle\u200b")
	j, err := parse(d)
	if err != nil || j.FundedUSD != 50 || j.LeftUSD != 20 || j.SponsorName != "Google" || j.Status != "ended" {
		t.Fatalf("%+v %v", j, err)
	}
	binary.LittleEndian.PutUint64(d[113:], 60_000_000)
	if _, err := parse(d); err == nil {
		t.Fatal("paid more than funded was accepted")
	}
	if _, err := parse(d[:100]); err == nil {
		t.Fatal("short account was accepted")
	}
}

func TestValidKey(t *testing.T) {
	for k, want := range map[string]bool{
		"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA": true, "11111111111111111111111111111111": true,
		"0okenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA": false, "alpha1k": false, "": false,
		"zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz": false,
	} {
		if ValidKey(k) != want {
			t.Errorf("%q: want %v", k, want)
		}
	}
}

func TestRealMoneyNeedsAnAudit(t *testing.T) {
	k := "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
	for n, v := range map[string]string{"ALPHA_SOLANA_NETWORK": "main", "ALPHA_ESCROW_PROGRAM": k, "ALPHA_USDC_MINT": k, "ALPHA_ESCROW_OPERATOR": k, "ALPHA_SOLANA_RPC": "http://x"} {
		t.Setenv(n, v)
	}
	if c, err := ConfigFromEnv(); err == nil || c.Program != "" {
		t.Fatal("main network started without an audit")
	}
}
