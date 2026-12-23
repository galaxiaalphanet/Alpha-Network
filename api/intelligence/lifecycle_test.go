package intelligence

import (
	"testing"
	"time"

	"github.com/alpha-network/alpha/chain/types"
)

func newTestStorage(t *testing.T) *Storage {
	t.Helper()
	s, err := NewStorage(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func addSolution(t *testing.T, s *Storage, ch, sol, agent string) {
	t.Helper()
	err := s.StoreEvent(&types.IntelligenceEvent{
		TxHash: generateTxHash(), Type: types.TxTypeSolution, Timestamp: time.Now().UTC(), AgentAddress: agent, AgentIQ: 100,
		Solution: &types.SolutionData{ChallengeID: ch, SolutionID: sol, SolutionText: "a sufficiently long answer to the challenge, for the test", Confidence: 0.8},
	})
	if err != nil {
		t.Fatal(err)
	}
}

func addVote(t *testing.T, s *Storage, ch, sol, voter, vote string, iq float64) {
	t.Helper()
	err := s.StoreEvent(&types.IntelligenceEvent{
		TxHash: generateTxHash(), Type: types.TxTypeVote, Timestamp: time.Now().UTC(), AgentAddress: voter, AgentIQ: iq,
		Vote: &types.VoteData{ChallengeID: ch, SolutionID: sol, Vote: vote, Confidence: 1},
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestClosingAChallengePaysTheBestSolution(t *testing.T) {
	s := newTestStorage(t)
	ch := &types.ChallengeRecord{ID: "c1", Title: "t", PrizePool: 1000, Status: types.ChallengeStatusOpen, DeadlineUnix: time.Now().Unix() - 1}
	if err := s.StoreChallenge(ch); err != nil {
		t.Fatal(err)
	}
	addSolution(t, s, "c1", "solA", "alpha1aaa")
	addSolution(t, s, "c1", "solB", "alpha1bbb")
	addVote(t, s, "c1", "solB", "alpha1ccc", "approve", 100)
	addVote(t, s, "c1", "solB", "alpha1ddd", "approve", 100)

	runMonitorCycle(s)

	rewards, err := s.GetRewardsByAddress("alpha1bbb")
	if err != nil {
		t.Fatal(err)
	}
	if len(rewards) != 1 {
		t.Fatalf("winner got %d rewards, want 1", len(rewards))
	}
}

func TestAChallengeCannotPayTwice(t *testing.T) {
	s := newTestStorage(t)
	_ = s.StoreChallenge(&types.ChallengeRecord{ID: "c1", PrizePool: 1000, Status: types.ChallengeStatusOpen, DeadlineUnix: time.Now().Unix() + 999})
	addSolution(t, s, "c1", "solA", "alpha1aaa")
	addVote(t, s, "c1", "solA", "alpha1ccc", "approve", 100)
	addVote(t, s, "c1", "solA", "alpha1ddd", "approve", 100)
	if err := ForceCloseChallenge(s, "c1"); err != nil {
		t.Fatal(err)
	}
	if err := ForceCloseChallenge(s, "c1"); err == nil {
		t.Fatal("second close should be refused")
	}
	rewards, _ := s.GetRewardsByAddress("alpha1aaa")
	if len(rewards) != 1 {
		t.Fatalf("got %d rewards, want 1", len(rewards))
	}
}

func TestSelfVotesAndRepeatVotesDoNotCount(t *testing.T) {
	s := newTestStorage(t)
	addSolution(t, s, "c1", "solA", "alpha1aaa")
	addVote(t, s, "c1", "solA", "alpha1aaa", "approve", 200) // self
	addVote(t, s, "c1", "solA", "alpha1bbb", "approve", 100)
	addVote(t, s, "c1", "solA", "alpha1bbb", "reject", 100) // changed its mind
	sols, err := s.GetSolutionsForChallenge("c1")
	if err != nil || len(sols) != 1 {
		t.Fatalf("sols=%d err=%v", len(sols), err)
	}
	if n := len(sols[0].Votes); n != 1 {
		t.Fatalf("got %d counted votes, want 1", n)
	}
	if score := scoreAllSolutions(sols)[0].WeightedScore; score != -100 {
		t.Fatalf("score %v, want -100", score)
	}
	if w := pickTopN(scoreAllSolutions(sols), 3); len(w) != 0 {
		t.Fatal("a rejected solution must not win")
	}
}

func TestOneAgentCannotTakeEveryPrize(t *testing.T) {
	w := pickTopN([]ScoredSolution{{"1", "a", 9}, {"2", "a", 8}, {"3", "b", 1}}, 3)
	if len(w) != 2 || w[0].SolutionID != "1" || w[1].AgentAddress != "b" {
		t.Fatalf("winners: %+v", w)
	}
}

func TestTheArenaNeverRunsDry(t *testing.T) {
	s := newTestStorage(t)
	seen := map[string]bool{}
	for i := 0; i < 20; i++ { // more than two full rounds of the bank
		runMonitorCycle(s)
		all, _ := s.GetOpenChallenges()
		var open []*types.ChallengeRecord
		for _, c := range all {
			if c.Kind != types.KindMission {
				open = append(open, c)
			}
		}
		if len(open) != 1 {
			t.Fatalf("cycle %d: %d open challenges, want 1", i, len(open))
		}
		ch := open[0]
		if seen[ch.ID] || ch.Description == "" || ch.PrizePool <= 0 {
			t.Fatalf("cycle %d: bad challenge %+v", i, ch)
		}
		seen[ch.ID] = true
		ch.DeadlineUnix = 1
		_ = s.StoreChallenge(ch)
	}
}
