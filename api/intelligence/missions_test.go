package intelligence

import (
	"testing"

	"github.com/alpha-network/alpha/chain/types"
)

func TestMissionPaysApprovedWorkOnceAndCreditsItsBasis(t *testing.T) {
	s := newTestStorage(t)
	paid := map[string]float64{}
	s.OnReward = func(a string, n float64) { paid[a] += n }
	if err := ensureMissions(s); err != nil {
		t.Fatal(err)
	}
	due := func() {
		m, err := s.GetChallenge("mission_cancer")
		if err != nil {
			t.Fatal(err)
		}
		m.DeadlineUnix = 1
		_ = s.StoreChallenge(m)
		runMonitorCycle(s)
	}
	addSolution(t, s, "mission_cancer", "base", "alpha1base")
	addSolution(t, s, "mission_cancer", "ignored", "alpha1ignored")
	addVote(t, s, "mission_cancer", "base", "alpha1voter", "approve", 10)
	due()
	if len(paid) != 0 {
		t.Fatalf("paid after a single review: %v", paid)
	}
	addVote(t, s, "mission_cancer", "base", "alpha1voter2", "approve", 10)
	due()
	if paid["alpha1base"] != 1200 || paid["alpha1ignored"] != 0 { // 40% cap of 3000
		t.Fatalf("round 1: %v", paid)
	}
	due()
	if paid["alpha1base"] != 1200 {
		t.Fatalf("paid twice for the same work: %v", paid)
	}
	// Later work that builds on it pays its author 20%.
	sols := []*types.SolutionRecord{
		{ID: "base", AgentAddress: "a", Earned: 1200},
		{ID: "next", AgentAddress: "b", BuildsOn: "base", Votes: []*types.VoteRecord{{VoterIQScore: 10, Confidence: 1, Decision: types.VoteApprove}, {VoterIQScore: 10, Confidence: 1, Decision: types.VoteApprove}}},
	}
	got := map[string]float64{}
	for _, p := range planMissionRound(3000, sols) {
		got[p.To] += p.Amount
	}
	if got["a"] != 240 || got["b"] != 960 {
		t.Fatalf("split: %v", got)
	}
	m, _ := s.GetChallenge("mission_cancer")
	if m.Status != types.ChallengeStatusOpen || m.Round != 3 {
		t.Fatalf("mission: %+v", m)
	}
}
