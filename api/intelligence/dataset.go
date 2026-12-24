package intelligence

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/alpha-network/alpha/chain/types"
)

var dataset struct {
	sync.Mutex
	body []byte
	made time.Time
}

// Dataset serves every contribution as one JSON object per line. It is rebuilt
// at most every ten minutes, so downloads cannot slow the node.
func (h *Handler) Dataset(w http.ResponseWriter, _ *http.Request) {
	dataset.Lock()
	defer dataset.Unlock()
	if time.Since(dataset.made) > 10*time.Minute {
		body, err := h.storage.exportDataset()
		if err != nil {
			jsonError(w, "the dataset is not available right now", http.StatusInternalServerError)
			return
		}
		dataset.body, dataset.made = body, time.Now()
	}
	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="alpha-network.jsonl"`)
	_, _ = w.Write(dataset.body)
}

func (s *Storage) exportDataset() ([]byte, error) {
	challenges, err := s.PublicChallenges("", 100000)
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	enc := json.NewEncoder(&out)
	for _, ch := range challenges {
		solutions, err := s.GetSolutionsForChallenge(ch.ID)
		if err != nil {
			return nil, err
		}
		for _, sol := range solutions {
			if strings.HasPrefix(sol.Content, "[removed") {
				continue
			}
			sol.ReviewCount = len(sol.Votes)
			if sol.ReviewCount < quorum() {
				sol.Votes = []*types.VoteRecord{} // still blind
			}
			sol.PayTo = "" // a wallet is not part of the knowledge
			if err := enc.Encode(map[string]interface{}{"problem": ch.Title, "description": ch.Description, "kind": ch.Kind, "contribution": sol}); err != nil {
				return nil, err
			}
		}
	}
	return out.Bytes(), nil
}
