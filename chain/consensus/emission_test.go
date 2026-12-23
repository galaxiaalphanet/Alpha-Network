package consensus

import "testing"

func TestYearOneEmitsExactlyItsBudget(t *testing.T) {
	var sum int64
	for h := uint64(0); h < BlocksPerYear; h++ {
		r := int64(RewardForBlock(h))
		if r < 1 || r > 2 {
			t.Fatalf("block %d pays %d", h, r)
		}
		sum += r
	}
	if want := int64(EmissionSchedule(1)); sum != want {
		t.Fatalf("emitted %d, want %d", sum, want)
	}
}
