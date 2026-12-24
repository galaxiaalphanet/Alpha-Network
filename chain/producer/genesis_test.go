package producer

import (
	"testing"

	"github.com/alpha-network/alpha/chain/consensus"
	"github.com/alpha-network/alpha/chain/core"
	"github.com/alpha-network/alpha/chain/ledger"
	"github.com/alpha-network/alpha/chain/store"
)

func TestTheFirstBlockFollowsTheStoredGenesis(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	genesis := &core.Block{Height: 0, Timestamp: 1767225600000}
	genesis.ComputeHash()
	if err := st.PutBlock(genesis); err != nil {
		t.Fatal(err)
	}
	p := NewBlockProducer(consensus.NewPoIEngine(), ledger.NewLedger(1000))
	if err := p.RestoreFromStore(st); err != nil {
		t.Fatal(err)
	}
	if got := p.LatestBlock().Hash; got != genesis.Hash {
		t.Fatalf("block 1 would follow %s, not the stored genesis %s", got, genesis.Hash)
	}
}
