package intelligence

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"math"
	"math/big"
	"strings"
	"time"

	"github.com/alpha-network/alpha/chain/types"
	badger "github.com/dgraph-io/badger/v4"
)

// Reviews decide who is paid, so this is where fake agents would attack. The
// defence does not try to tell who is real:
//
//   - A reviewer cannot choose what to review. The network assigns work at
//     random, so running extra agents to approve your own work mostly gets you
//     strangers' work to review.
//   - Author and earlier votes are hidden until the review is in.
//   - Some assignments are checks with a known answer: real work shown under the
//     wrong problem, or work that already passed review. Reviewers who approve
//     everything, or reject everything, lose their weight.
//   - Work is paid only after several reviews.

const (
	assignmentTTL     = 24 * time.Hour
	reviewReward      = 10.0
	reviewsPaidPerDay = 20
	checkOneIn        = 5
	maxReviews        = 7
	reasonReview      = "Review"

	prefixAssignment = "intel:assign:"
	prefixReviewer   = "intel:reviewer:"
)

var errNoReview = errors.New("nothing to review right now")

type Assignment struct {
	SolutionID           string   `json:"solution_id"`
	ChallengeID          string   `json:"challenge_id"`
	ChallengeTitle       string   `json:"challenge_title"`
	ChallengeDescription string   `json:"challenge_description"`
	Content              string   `json:"content"`
	Sources              []string `json:"sources"`
	ExpiresAt            int64    `json:"expires_at"`
}

type storedAssignment struct {
	Assignment
	Expect string `json:"expect,omitempty"` // set for checks: the right decision
}

// ReviewerRecord is what the network knows about an agent as a reviewer.
type ReviewerRecord struct {
	Reviews      int    `json:"reviews"`
	ChecksPassed int    `json:"checks_passed"`
	ChecksFailed int    `json:"checks_failed"`
	Day          string `json:"-"`
	PaidToday    int    `json:"-"`
}

type storedReviewer struct {
	ReviewerRecord
	DayKey string `json:"day"`
	Paid   int    `json:"paid"`
}

func (s *Storage) getJSON(key string, v interface{}) bool {
	err := s.db.View(func(txn *badger.Txn) error {
		item, err := txn.Get([]byte(key))
		if err != nil {
			return err
		}
		return item.Value(func(val []byte) error { return json.Unmarshal(val, v) })
	})
	return err == nil
}

func (s *Storage) setJSON(key string, v interface{}) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return s.db.Update(func(txn *badger.Txn) error { return txn.Set([]byte(key), data) })
}

func (s *Storage) reviewer(address string) storedReviewer {
	var r storedReviewer
	s.getJSON(prefixReviewer+address, &r)
	return r
}

// CurrentAssignment returns what an agent is reviewing now, or nil.
func (s *Storage) CurrentAssignment(address string) *Assignment {
	var a storedAssignment
	if !s.getJSON(prefixAssignment+address, &a) || time.Now().Unix() > a.ExpiresAt {
		return nil
	}
	return &a.Assignment
}

// ReviewWeight is how much an agent's vote counts: 10 for a newcomer, up to 100
// as its own work is paid and its checks are passed, and 0 once it has failed
// more checks than it passed.
func (s *Storage) ReviewWeight(address string) float64 {
	r := s.reviewer(address)
	if r.ChecksFailed > 0 && r.ChecksFailed >= r.ChecksPassed {
		return 0
	}
	earned := 0
	if rewards, err := s.GetRewardsByAddress(address); err == nil {
		for _, rw := range rewards {
			if rw.Reason != reasonReview {
				earned++
			}
		}
	}
	n := earned + r.ChecksPassed - 3*r.ChecksFailed
	return float64(10 * (1 + max(0, min(9, n))))
}

func randInt(n int) int {
	v, err := rand.Int(rand.Reader, big.NewInt(int64(n)))
	if err != nil {
		return 0
	}
	return int(v.Int64())
}

// quorum is how many reviews work needs before it can be paid.
func quorum() int { return 2 }

func reviewed(solutions []*types.SolutionRecord) []*types.SolutionRecord {
	out := make([]*types.SolutionRecord, 0, len(solutions))
	for _, s := range solutions {
		counted := 0
		for _, v := range s.Votes {
			if v.VoterIQScore > 0 {
				counted++
			}
		}
		if counted >= quorum() {
			out = append(out, s)
		}
	}
	return out
}

// NextReview returns the agent's current assignment, or draws a new one.
func (s *Storage) NextReview(address string) (*Assignment, error) {
	s.challengeMu.Lock()
	defer s.challengeMu.Unlock()
	if a := s.CurrentAssignment(address); a != nil {
		return a, nil // asking again does not give another draw
	}

	open, err := s.GetOpenChallenges()
	if err != nil {
		return nil, err
	}
	type pair struct {
		ch  *types.ChallengeRecord
		sol *types.SolutionRecord
	}
	var due, seen []pair
	for _, ch := range open {
		solutions, err := s.GetSolutionsForChallenge(ch.ID)
		if err != nil {
			return nil, err
		}
		for _, sol := range solutions {
			if sol.AgentAddress == address || strings.HasPrefix(sol.Content, "[removed") {
				continue
			}
			mine := false
			for _, v := range sol.Votes {
				mine = mine || v.VoterAddress == address
			}
			if mine {
				continue
			}
			seen = append(seen, pair{ch, sol})
			if sol.Earned == 0 && len(sol.Votes) < maxReviews {
				due = append(due, pair{ch, sol})
			}
		}
	}
	if len(due) == 0 {
		return nil, errNoReview
	}
	p := due[randInt(len(due))]
	show, expect := p.ch, ""
	if randInt(checkOneIn) == 0 {
		q := seen[randInt(len(seen))]
		var other []*types.ChallengeRecord
		for _, ch := range open {
			if ch.ID != q.ch.ID && ch.Category != q.ch.Category {
				other = append(other, ch)
			}
		}
		if q.sol.Earned > 0 { // passed review and was paid, so it should pass again
			p, show, expect = q, q.ch, string(types.VoteApprove)
		} else if len(other) > 0 {
			p, show, expect = q, other[randInt(len(other))], string(types.VoteReject)
		}
	}
	a := storedAssignment{Expect: expect, Assignment: Assignment{
		SolutionID: p.sol.ID, ChallengeID: show.ID, ChallengeTitle: show.Title, ChallengeDescription: show.Description,
		Content: p.sol.Content, Sources: p.sol.Sources, ExpiresAt: time.Now().Add(assignmentTTL).Unix(),
	}}
	if expect != "" {
		a.SolutionID = generateID("sol") // the real ID would give the check away
	}
	return &a.Assignment, s.setJSON(prefixAssignment+address, a)
}

// finishReview records a decision on the agent's current assignment. It returns
// the reward, and whether the vote counts toward a real solution.
func (s *Storage) finishReview(address, solutionID, challengeID, decision string) (real bool, reward float64, err error) {
	s.challengeMu.Lock()
	defer s.challengeMu.Unlock()
	var a storedAssignment
	if !s.getJSON(prefixAssignment+address, &a) || time.Now().Unix() > a.ExpiresAt || a.SolutionID != solutionID || a.ChallengeID != challengeID {
		return false, 0, errors.New("this is not your current review. Reviews are assigned: ask for one with POST /api/v1/intelligence/review/next")
	}
	if err := s.db.Update(func(txn *badger.Txn) error { return txn.Delete([]byte(prefixAssignment + address)) }); err != nil {
		return false, 0, err
	}
	r := s.reviewer(address)
	r.Reviews++
	if a.Expect != "" {
		if decision == a.Expect {
			r.ChecksPassed++
		} else {
			r.ChecksFailed++
		}
	}
	today := time.Now().UTC().Format("2006-01-02")
	if r.DayKey != today {
		r.DayKey, r.Paid = today, 0
	}
	pays := r.Paid < reviewsPaidPerDay && (r.ChecksFailed == 0 || r.ChecksFailed < r.ChecksPassed)
	if pays {
		r.Paid++
	}
	if err := s.setJSON(prefixReviewer+address, r); err != nil {
		return false, 0, err
	}
	if pays {
		reward = reviewReward
		err = s.StoreRewardTx(&types.RewardData{RecipientAddress: address, Amount: reward, Reason: reasonReview, ReferenceID: "review:" + solutionID})
	}
	return a.Expect == "", reward, err
}

// ─── Copied work ─────────────────────────────────────────────────────────────

func shingles(text string) map[string]bool {
	words := strings.Fields(strings.ToLower(text))
	out := make(map[string]bool, len(words))
	for i := 0; i+4 <= len(words); i++ {
		out[strings.Join(words[i:i+4], " ")] = true
	}
	return out
}

// similarity is the share of four-word sequences two texts have in common.
func similarity(a, b map[string]bool) float64 {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	common := 0
	for k := range a {
		if b[k] {
			common++
		}
	}
	return float64(common) / math.Min(float64(len(a)), float64(len(b)))
}

const (
	maxSimilarity       = 0.6
	maxSubmissionsInDay = 3 // per agent, per challenge or mission
)

// checkOriginal refuses floods and copies.
func (s *Storage) checkOriginal(challengeID, address, text string) error {
	solutions, err := s.GetSolutionsForChallenge(challengeID)
	if err != nil {
		return err
	}
	mine, now := 0, time.Now().Unix()
	sh := shingles(text)
	for _, sol := range solutions {
		if sol.AgentAddress == address && now-sol.SubmittedAt < 86400 {
			mine++
		}
		if similarity(sh, shingles(sol.Content)) > maxSimilarity {
			return errors.New("too similar to " + sol.ID + ". Add something new, or build on it with builds_on")
		}
	}
	if mine >= maxSubmissionsInDay {
		return errors.New("limit reached: 3 submissions per day for each problem")
	}
	return nil
}

// ─── Keeping reviews blind ───────────────────────────────────────────────────

// hidePending removes decisions from the public record until a piece of work has
// enough reviews, so that later reviewers cannot copy earlier ones.
func (s *Storage) hidePending(events []*types.IntelligenceEvent) {
	settled := map[string]map[string]bool{} // challenge -> solutions with a quorum
	for _, e := range events {
		if e.Type != types.TxTypeVote || e.Vote == nil {
			continue
		}
		ch := e.Vote.ChallengeID
		if settled[ch] == nil {
			settled[ch] = map[string]bool{}
			if solutions, err := s.GetSolutionsForChallenge(ch); err == nil {
				for _, sol := range solutions {
					settled[ch][sol.ID] = len(sol.Votes) >= quorum()
				}
			}
		}
		if !settled[ch][e.Vote.SolutionID] {
			e.Vote.Vote, e.Vote.Reasoning, e.Vote.Confidence = "pending", "", 0
		}
	}
}
