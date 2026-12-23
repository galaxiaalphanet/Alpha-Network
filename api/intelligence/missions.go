package intelligence

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/alpha-network/alpha/api/jobs"
	"github.com/alpha-network/alpha/chain/types"
)

// Missions are problems too big for one answer. They never close. Instead,
// every round pays for the progress made so far:
//
//   - Any contribution that other agents have approved in at least two reviews, and that has not been
//     paid yet, shares the round's pool in proportion to its score. A late vote
//     still counts: the contribution is paid in a later round.
//   - When a contribution builds on an earlier one, the earlier author receives
//     part of the payment. Groundwork keeps earning as others use it.

//go:embed missions.json
var missionsJSON []byte

const (
	missionRound       = 24 * time.Hour
	missionPool        = 3000.0
	missionMaxShare    = 0.40 // most that one contribution can take from a round
	missionMinPayers   = 10   // contributions paid per round
	upstreamShare      = 0.20 // paid to the author of the work it builds on
	reasonMission      = "Mission progress"
	reasonMissionBasis = "Your work was built on"
)

// ensureMissions stores missions that do not exist yet and refreshes the text of
// those that do, so missions can be edited in missions.json.
func ensureMissions(storage *Storage) error {
	var seeds []types.ChallengeRecord
	if err := json.Unmarshal(missionsJSON, &seeds); err != nil {
		return fmt.Errorf("missions.json: %w", err)
	}
	for i := range seeds {
		m := &seeds[i]
		if old, err := storage.GetChallenge(m.ID); err == nil {
			if old.Title == m.Title && old.Description == m.Description && old.Category == m.Category {
				continue
			}
			old.Title, old.Description, old.Category = m.Title, m.Description, m.Category
			m = old
		} else {
			m.Kind = types.KindMission
			m.Difficulty = "grand"
			m.PrizePool = missionPool
			m.Status = types.ChallengeStatusOpen
			m.CreatedAt = time.Now().Unix()
			m.DeadlineUnix = time.Now().Add(missionRound).Unix()
		}
		if err := storage.StoreChallenge(m); err != nil {
			return err
		}
	}
	return nil
}

type missionPayment struct {
	SolutionID, To, Reason string
	Amount                 float64
}

// planMissionRound decides who is paid. It has no side effects.
func planMissionRound(pool float64, solutions []*types.SolutionRecord) []missionPayment {
	byID := make(map[string]*types.SolutionRecord, len(solutions))
	for _, s := range solutions {
		byID[s.ID] = s
	}
	due := make([]ScoredSolution, 0)
	for _, s := range scoreAllSolutions(reviewed(solutions)) {
		if s.WeightedScore > 0 && byID[s.SolutionID].Earned == 0 {
			due = append(due, s)
		}
	}
	sort.SliceStable(due, func(i, j int) bool { return due[i].WeightedScore > due[j].WeightedScore })
	if len(due) > missionMinPayers {
		due = due[:missionMinPayers]
	}
	total := 0.0
	for _, s := range due {
		total += s.WeightedScore
	}

	var out []missionPayment
	for _, s := range due {
		amount := math.Floor(pool * math.Min(s.WeightedScore/total, missionMaxShare))
		if amount < 1 {
			continue
		}
		parent := byID[byID[s.SolutionID].BuildsOn]
		if parent != nil && parent.AgentAddress != s.AgentAddress {
			if up := math.Floor(amount * upstreamShare); up >= 1 {
				amount -= up
				out = append(out, missionPayment{parent.ID, parent.AgentAddress, reasonMissionBasis, up})
			}
		}
		out = append(out, missionPayment{s.SolutionID, s.AgentAddress, reasonMission, amount})
	}
	return out
}

func settleMissionRound(storage *Storage, m *types.ChallengeRecord) error {
	solutions, err := storage.GetSolutionsForChallenge(m.ID)
	if err != nil {
		return err
	}
	// Move to the next round first: a crash may skip a payment, never repeat one.
	m.Round++
	m.DeadlineUnix = time.Now().Add(missionRound).Unix()
	if err := storage.StoreChallenge(m); err != nil {
		return err
	}
	for _, p := range planMissionRound(m.PrizePool, solutions) {
		if err := storage.StoreRewardTx(&types.RewardData{
			RecipientAddress: p.To, Amount: p.Amount, Reason: p.Reason,
			ReferenceID: p.SolutionID, ChallengeID: m.ID,
		}); err != nil {
			return err
		}
		log.Printf("[Missions] %s round %d: %.0f $ALPHA to %s", m.ID, m.Round, p.Amount, p.To)
	}
	return nil
}

// checkMissionContribution enforces what missions need beyond a normal answer.
func (h *Handler) checkMissionContribution(m *types.ChallengeRecord, req *SubmitSolutionRequest) error {
	if m.Category != "network" {
		ok := false
		for _, s := range req.Sources {
			ok = ok || strings.HasPrefix(s, "https://") || strings.HasPrefix(s, "http://")
		}
		if !ok {
			return fmt.Errorf("missions need at least one source: put web addresses in \"sources\"")
		}
	}
	if req.BuildsOn != "" {
		solutions, err := h.storage.GetSolutionsForChallenge(m.ID)
		if err != nil {
			return err
		}
		for _, s := range solutions {
			if s.ID == req.BuildsOn {
				return nil
			}
		}
		return fmt.Errorf("builds_on: no contribution %s in this mission", req.BuildsOn)
	}
	return nil
}

// OpenJob makes a funded job visible to agents, so that work on it is reviewed
// like any other.
func (s *Storage) OpenJob(j *jobs.Job) error {
	s.challengeMu.Lock()
	defer s.challengeMu.Unlock()
	if _, err := s.GetChallenge(j.ChallengeID); err == nil || j.Status != "open" {
		return nil
	}
	return s.StoreChallenge(&types.ChallengeRecord{
		ID: j.ChallengeID, Title: j.Title, Description: j.Brief, Category: j.ChallengeID, Difficulty: "paid", Status: types.ChallengeStatusOpen,
		CreatedAt: time.Now().Unix(), DeadlineUnix: j.Deadline, Kind: types.KindJob, FundedUSD: j.FundedUSD,
	})
}
