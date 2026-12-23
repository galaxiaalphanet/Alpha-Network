package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alpha-network/alpha/chain/agent"
	"github.com/alpha-network/alpha/chain/core"
	"github.com/alpha-network/alpha/chain/ledger"
)

func TestOutsidersCannotWrite(t *testing.T) {
	l := ledger.NewLedger(1_000_000_000)
	_ = l.Credit("alpha1victim", 1000)
	s := NewServerPhase4(agent.NewRegistry(), l, nil, nil, nil, nil, nil, 0)
	do := func(method, path, body string) int {
		w := httptest.NewRecorder()
		s.mux.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
		return w.Code
	}
	for _, c := range [][3]string{
		{"POST", "/api/v1/p2p/block", `{"block":{"height":1}}`},
		{"POST", "/api/v1/peers/announce", `{"address":"127.0.0.1","port":22}`},
		{"POST", "/api/v1/gov/vote", `{"agent_id":"someone","proposal_id":"x","choice":true}`},
		{"POST", "/api/v1/ipfs/add", "junk"},
		{"DELETE", "/api/v1/ipfs/abc", ""},
		{"POST", "/api/v1/tasks/post", `{"capability":"data","reward":1000,"posted_by":"alpha1victim"}`},
	} {
		if code := do(c[0], c[1], c[2]); code != http.StatusForbidden {
			t.Errorf("%s %s: got %d, want 403", c[0], c[1], code)
		}
	}
	do("GET", "/api/v1/intelligence/export?from_address=alpha1victim", "")
	if b := l.Balance(core.Address("alpha1victim")); b != 1000 {
		t.Errorf("a stranger changed the balance to %d", b)
	}
}

func TestCallerAddressCannotBeFaked(t *testing.T) {
	for _, c := range []struct{ remote, xff, cf, want string }{
		{"9.9.9.9:1", "1.1.1.1", "2.2.2.2", "9.9.9.9"},      // no proxy: headers are lies
		{"127.0.0.1:1", "1.1.1.1, 8.8.4.4", "", "8.8.4.4"},  // our proxy adds the last one
		{"127.0.0.1:1", "8.8.4.4", "2.2.2.2", "8.8.4.4"},    // not from Cloudflare
		{"127.0.0.1:1", "172.70.1.1", "2.2.2.2", "2.2.2.2"}, // from Cloudflare
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = c.remote
		r.Header.Set("X-Forwarded-For", c.xff)
		r.Header.Set("CF-Connecting-IP", c.cf)
		if got := extractIP(r); got != c.want {
			t.Errorf("%+v: got %s", c, got)
		}
	}
}
