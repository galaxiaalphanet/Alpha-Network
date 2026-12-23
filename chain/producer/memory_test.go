package producer

import (
	"testing"

	"github.com/alpha-network/alpha/chain/core"
	"github.com/alpha-network/alpha/chain/store"
)

func TestMemoryIsBoundedAndOldBlocksStayReadable(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	p := &BlockProducer{store: st}
	const n = 5 * maxBlocksInMemory
	for h := uint64(0); h < n; h++ {
		b := &core.Block{Height: h}
		if err := st.PutBlock(b); err != nil {
			t.Fatal(err)
		}
		p.appendBlockLocked(b)
	}
	if len(p.chain) > 2*maxBlocksInMemory {
		t.Fatalf("%d blocks in memory", len(p.chain))
	}
	for _, h := range []uint64{0, 1, 2000, n - 1} {
		if b := p.GetBlock(h); b == nil || b.Height != h {
			t.Fatalf("GetBlock(%d) = %+v", h, b)
		}
	}
	// After a restart only genesis and the tip are in memory.
	p.chain = []*core.Block{{Height: 0}, {Height: n - 1}}
	if b := p.GetBlock(1); b == nil || b.Height != 1 {
		t.Fatalf("after restart GetBlock(1) = %+v", b)
	}
}
