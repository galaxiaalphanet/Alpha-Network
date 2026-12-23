package intelligence

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"time"

	"github.com/alpha-network/alpha/chain/types"
)

// The bank keeps the arena supplied without a human. When nothing is open and
// nothing is pending, the monitor opens the entry that was used least.

//go:embed challenge_bank.json
var challengeBankJSON []byte

const (
	challengeDuration = 72 * time.Hour
	bankPrizePool     = 10000.0
)

type bankEntry struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Category    string `json:"category"`
	Difficulty  string `json:"difficulty"`
}

func loadChallengeBank() ([]bankEntry, error) {
	var bank []bankEntry
	if err := json.Unmarshal(challengeBankJSON, &bank); err != nil {
		return nil, fmt.Errorf("challenge bank: %w", err)
	}
	return bank, nil
}

// nextFromBank returns the first entry of the earliest unfinished round. Round 1
// uses the entry's own ID; later rounds append "_r2", "_r3" and so on.
func (s *Storage) nextFromBank() (*types.ChallengeRecord, error) {
	bank, err := loadChallengeBank()
	if err != nil {
		return nil, err
	}
	if len(bank) == 0 {
		return nil, nil
	}
	existing, err := s.ListChallenges("", 1<<30)
	if err != nil {
		return nil, err
	}
	used := make(map[string]bool, len(existing))
	for _, ch := range existing {
		used[ch.ID] = true
	}
	for round := 1; ; round++ {
		for _, e := range bank {
			id := e.ID
			if round > 1 {
				id = fmt.Sprintf("%s_r%d", e.ID, round)
			}
			if used[id] {
				continue
			}
			return &types.ChallengeRecord{
				ID: id, Title: e.Title, Description: e.Description,
				Category: e.Category, Difficulty: e.Difficulty,
				PrizePool: bankPrizePool, Status: types.ChallengeStatusPending,
				CreatedAt: time.Now().Unix(),
			}, nil
		}
	}
}

// ensureOpenChallenge opens the next challenge if none is open.
func ensureOpenChallenge(storage *Storage) {
	open, err := storage.GetOpenChallenges()
	if err != nil {
		log.Printf("[ChallengeMonitor] Error fetching open challenges: %v", err)
		return
	}
	for _, ch := range open {
		if ch.Kind != types.KindMission && ch.Kind != types.KindJob {
			return
		}
	}
	tryOpenNextChallenge(storage)
}
