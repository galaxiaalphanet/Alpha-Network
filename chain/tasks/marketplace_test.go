package tasks

import (
	"testing"

	"github.com/alpha-network/alpha/chain/core"
	"github.com/alpha-network/alpha/chain/ledger"
)

func TestATaskPaysOnce(t *testing.T) {
	l := ledger.NewLedger(1_000_000)
	m := NewMarketplace(l)
	if err := m.PostTask(&core.Task{TaskID: "t", Reward: 100, Capability: core.CapabilityData}); err != nil {
		t.Fatal(err)
	}
	if err := m.CompleteTask("t", "h"); err == nil {
		t.Fatal("completed a task with no results")
	}
	_ = m.AssignToAgent("t", "a")
	_ = m.SubmitResult("a", "t", "h", "")
	if err := m.CompleteTask("t", "someone-elses-hash"); err == nil {
		t.Fatal("accepted a hash nobody submitted")
	}
	before := l.Balance("alpha_agent_a")
	for i := 0; i < 5; i++ {
		_ = m.CompleteTask("t", "h")
	}
	if got := l.Balance("alpha_agent_a") - before; got != 100 {
		t.Fatalf("paid %d, want 100", got)
	}
}
