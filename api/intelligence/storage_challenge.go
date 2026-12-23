// api/intelligence/storage_challenge.go
//
// Storage extension methods for Grand Challenge lifecycle.
// These extend the existing Storage struct in storage.go — do NOT modify that file.
// All methods use the existing StoreEvent() and StoreChallenge() patterns.

package intelligence

import (
	"fmt"
	"log"
	"math"
	"sort"
	"time"

	"github.com/alpha-network/alpha/chain/types"
	badger "github.com/dgraph-io/badger/v4"
)

// ─── Read ─────────────────────────────────────────────────────────────────────

// GetOpenChallenges returns all challenges with Status == ChallengeStatusOpen.
func (s *Storage) GetOpenChallenges() ([]*types.ChallengeRecord, error) {
	return s.GetChallengesByStatus(types.ChallengeStatusOpen)
}

// GetNextPendingChallenge returns the earliest-created challenge with Status == Pending,
// ready to be opened after the current one closes.
func (s *Storage) GetNextPendingChallenge() (*types.ChallengeRecord, error) {
	pending, err := s.GetChallengesByStatus(types.ChallengeStatusPending)
	if err != nil {
		return nil, err
	}
	if len(pending) == 0 {
		return nil, nil
	}
	// Return the oldest pending (lowest CreatedAt), so challenges open in order
	oldest := pending[0]
	for _, ch := range pending[1:] {
		if ch.CreatedAt < oldest.CreatedAt {
			oldest = ch
		}
	}
	return oldest, nil
}

// GetSolutionsForChallenge rebuilds a challenge's solutions and their votes from
// its recorded events, oldest solution first.
//
// Only votes that should count are attached: one per voter per solution (the
// latest wins), and never an agent's vote on its own solution.
func (s *Storage) GetSolutionsForChallenge(challengeID string) ([]*types.SolutionRecord, error) {
	hashes, err := s.scanIndexReverse(prefixByChallenge+challengeID+":", math.MaxInt32)
	if err != nil {
		return nil, err
	}
	events, err := s.fetchEventsByHashes(dedupe(hashes))
	if err != nil {
		return nil, err
	}
	sort.SliceStable(events, func(i, j int) bool { return events[i].Timestamp.Before(events[j].Timestamp) })

	solutions := make([]*types.SolutionRecord, 0)
	byID := make(map[string]*types.SolutionRecord)
	for _, e := range events {
		if e.Type != types.TxTypeSolution || e.Solution == nil || byID[e.Solution.SolutionID] != nil {
			continue
		}
		sol := &types.SolutionRecord{
			ID:           e.Solution.SolutionID,
			ChallengeID:  challengeID,
			AgentAddress: e.AgentAddress,
			Content:      e.Solution.SolutionText,
			SubmittedAt:  e.Timestamp.Unix(),
			BuildsOn:     e.Solution.BuildsOn,
			Sources:      e.Solution.Sources,
			PayTo:        e.Solution.PayTo,
			Votes:        []*types.VoteRecord{},
		}
		byID[sol.ID] = sol
		solutions = append(solutions, sol)
	}

	for _, e := range events {
		if e.Type == types.TxTypeReward && e.Reward != nil && byID[e.Reward.ReferenceID] != nil && e.Reward.Reason != reasonMissionBasis {
			byID[e.Reward.ReferenceID].Earned += e.Reward.Amount
		}
	}

	latest := make(map[string]*types.VoteRecord) // solution + voter -> their vote
	for _, e := range events {
		if e.Type != types.TxTypeVote || e.Vote == nil {
			continue
		}
		sol := byID[e.Vote.SolutionID]
		if sol == nil || sol.AgentAddress == e.AgentAddress {
			continue
		}
		vote := types.VoteRecord{
			VoterAddress: e.AgentAddress,
			Reasoning:    e.Vote.Reasoning,
			VoterIQScore: e.AgentIQ,
			Confidence:   e.Vote.Confidence,
			Decision:     types.VoteDecision(e.Vote.Vote),
			Timestamp:    e.Timestamp.Unix(),
		}
		key := sol.ID + "|" + e.AgentAddress
		if prev := latest[key]; prev != nil {
			*prev = vote
			continue
		}
		v := vote
		latest[key] = &v
		sol.Votes = append(sol.Votes, &v)
	}
	return solutions, nil
}

// ─── Write ────────────────────────────────────────────────────────────────────

// StoreRewardTx writes a TxTypeReward event to the chain store.
// This is permanent, on-chain proof of winning. When mainnet token launches,
// the SDK reads these records to determine real SPL transfer amounts.
func (s *Storage) StoreRewardTx(reward *types.RewardData) error {
	event := &types.IntelligenceEvent{
		TxHash:       generateTxHash(),
		Type:         types.TxTypeReward,
		Timestamp:    time.Now().UTC(),
		AgentAddress: reward.RecipientAddress,
		Reward:       reward,
	}
	if err := s.StoreEvent(event); err != nil {
		return err
	}
	if s.OnReward != nil {
		s.OnReward(reward.RecipientAddress, reward.Amount)
	}
	return nil
}

// AddCounts changes a challenge's counters without losing concurrent updates.
func (s *Storage) AddCounts(challengeID string, solutions, votes int) error {
	s.challengeMu.Lock()
	defer s.challengeMu.Unlock()
	ch, err := s.GetChallenge(challengeID)
	if err != nil {
		return err
	}
	ch.TotalSolutions += solutions
	ch.TotalVotes += votes
	return s.StoreChallenge(ch)
}

// RemoveSolutionText blanks a solution's text everywhere it is served, for
// content that must not be published. The entry and its votes stay.
func (s *Storage) RemoveSolutionText(challengeID, solutionID string) error {
	hashes, err := s.scanIndexReverse(prefixByChallenge+challengeID+":", math.MaxInt32)
	if err != nil {
		return err
	}
	events, err := s.fetchEventsByHashes(dedupe(hashes))
	if err != nil {
		return err
	}
	for _, e := range events {
		if e.Solution != nil && e.Solution.SolutionID == solutionID {
			e.Solution.SolutionText = "[removed by the maintainers]"
			e.Solution.Sources = nil
			e.Solution.Perspectives = nil
			data, err := e.ToJSON()
			if err != nil {
				return err
			}
			return s.db.Update(func(txn *badger.Txn) error { return txn.Set([]byte(prefixEvent+e.TxHash), data) })
		}
	}
	return fmt.Errorf("no solution %s in %s", solutionID, challengeID)
}

// StoreChallengeTx writes a TxTypeChallengeClose event to the chain store.
// This is the authoritative close record — immutable, queryable by the SDK.
func (s *Storage) StoreChallengeTx(closeData *types.ChallengeCloseData) error {
	event := &types.IntelligenceEvent{
		TxHash:       generateTxHash(),
		Type:         types.TxTypeChallengeClose,
		Timestamp:    time.Now().UTC(),
		AgentAddress: closeData.ChallengeID, // indexed by challenge ID for easy lookup
		ChallengeClose: closeData,
	}
	return s.StoreEvent(event)
}

// MarkChallengeClosed updates the ChallengeRecord status to Closed and sets ClosedAt.
// Uses the existing StoreChallenge() to overwrite the record in BadgerDB.
func (s *Storage) MarkChallengeClosed(challengeID string, closedAt int64, winnerIDs []string) error {
	ch, err := s.GetChallengeByID(challengeID)
	if err != nil {
		return fmt.Errorf("GetChallengeByID: %w", err)
	}

	ch.Status = types.ChallengeStatusClosed
	ch.ClosedAt = closedAt
	ch.WinnerIDs = winnerIDs

	return s.StoreChallenge(ch)
}

// SeedInitialChallenges fills in fields missing from the original challenge_001
// on chains that have it. Every other challenge comes from challenge_bank.json.
// Safe to call on every startup.
func (s *Storage) SeedInitialChallenges() {
	ch, err := s.GetChallengeByID("challenge_001")
	if err != nil || ch.Status != types.ChallengeStatusOpen {
		return
	}
	if ch.DeadlineUnix == 0 {
		ch.DeadlineUnix = time.Now().Add(challengeDuration).Unix()
	}
	if ch.PrizePool == 0 {
		ch.PrizePool = bankPrizePool
	}
	if err := s.StoreChallenge(ch); err != nil {
		log.Printf("[Seed] challenge_001: %v", err)
	}
}
