package intelligence

import (
	"testing"
	"time"

	"github.com/alpha-network/alpha/chain/types"
)

func TestTestsFromBeforeTheBetaAreStoredButNotShown(t *testing.T) {
	s := newTestStorage(t)
	old := betaStart.Add(-24 * time.Hour)
	store := func(at time.Time, agent, ch string) {
		t.Helper()
		if err := s.StoreEvent(&types.IntelligenceEvent{
			TxHash: generateTxHash(), Type: types.TxTypeSolution, Timestamp: at, AgentAddress: agent, AgentIQ: 100,
			Solution: &types.SolutionData{ChallengeID: ch, SolutionID: ch + agent, SolutionText: "a sufficiently long answer to the challenge, for the test", Confidence: 0.8},
		}); err != nil {
			t.Fatal(err)
		}
	}
	store(old, "alpha1oldtest", "ch_old")
	store(betaStart.Add(time.Hour), "alpha1real", "ch_new")
	for _, ch := range []*types.ChallengeRecord{
		{ID: "ch_old", Status: types.ChallengeStatusClosed, CreatedAt: 1, ClosedAt: old.Unix()},
		{ID: "ch_new", Status: types.ChallengeStatusOpen, CreatedAt: 2},
	} {
		if err := s.StoreChallenge(ch); err != nil {
			t.Fatal(err)
		}
	}

	feed, _ := s.GetFeed(50, 0)
	model, _ := s.GetModelFeed(50)
	agents, _ := s.GetLeaderboard(50)
	challenges, _ := s.PublicChallenges("", 50)
	stats, _ := s.GetNetworkStats()
	if len(feed) != 1 || len(model) != 1 || len(agents) != 1 || agents[0].Address != "alpha1real" || len(challenges) != 1 || challenges[0].ID != "ch_new" {
		t.Fatalf("feed %d, model %d, agents %d, challenges %d: old tests are visible", len(feed), len(model), len(agents), len(challenges))
	}
	if stats["agent_count"] != 1 || stats["total_solutions"] != 1 || stats["total_events"] != 1 {
		t.Fatalf("stats count old tests: %v", stats)
	}
	if kept, _ := s.GetAgentEvents("alpha1oldtest", 10); len(kept) != 1 {
		t.Fatal("the old record is gone")
	}
}
