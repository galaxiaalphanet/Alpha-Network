// Package api — rate limiting middleware for Alpha Network API server.
// Uses a token bucket algorithm with per-IP and per-agent limits.
package api

import (
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	// freeIPRatePerMin is the default request cap for unauthenticated / unregistered callers.
	freeIPRatePerMin = 240
	// agentRatePerMin is the request cap for callers that provide a valid agent_id header.
	agentRatePerMin = 1000
	// bucketRefillInterval is how often the background reaper cleans stale buckets.
	bucketRefillInterval = 5 * time.Minute
)

// tokenBucket implements the token bucket algorithm.
// Tokens are replenished continuously; we use a "lazy" approach — on each
// request we compute how many tokens have accumulated since last access.
type tokenBucket struct {
	mu         sync.Mutex
	tokens     float64
	capacity   float64 // max tokens (= rate per minute)
	ratePerSec float64 // tokens added per second
	lastAccess time.Time
}

func newTokenBucket(ratePerMin float64) *tokenBucket {
	return &tokenBucket{
		tokens:     ratePerMin, // start full
		capacity:   ratePerMin,
		ratePerSec: ratePerMin / 60.0,
		lastAccess: time.Now(),
	}
}

// allow returns true and drains one token if a request is permitted.
// Returns false and the number of seconds until the next token is available otherwise.
func (b *tokenBucket) allow() (ok bool, retryAfterSec int) {
	b.mu.Lock()
	defer b.mu.Unlock()

	now := time.Now()
	elapsed := now.Sub(b.lastAccess).Seconds()
	b.lastAccess = now

	// Replenish
	b.tokens += elapsed * b.ratePerSec
	if b.tokens > b.capacity {
		b.tokens = b.capacity
	}

	if b.tokens >= 1.0 {
		b.tokens--
		return true, 0
	}

	// Calculate wait time until next token
	waitSec := (1.0 - b.tokens) / b.ratePerSec
	return false, int(waitSec) + 1
}

// RateLimiter manages per-IP and per-agent token buckets.
type RateLimiter struct {
	mu           sync.RWMutex
	ipBuckets    map[string]*tokenBucket
	agentBuckets map[string]*tokenBucket
	stopCh       chan struct{}
}

// NewRateLimiter creates and starts a RateLimiter.
func NewRateLimiter() *RateLimiter {
	rl := &RateLimiter{
		ipBuckets:    make(map[string]*tokenBucket),
		agentBuckets: make(map[string]*tokenBucket),
		stopCh:       make(chan struct{}),
	}
	go rl.reapLoop()
	return rl
}

// Stop halts the background reaper goroutine.
func (rl *RateLimiter) Stop() {
	close(rl.stopCh)
}

// reapLoop removes stale buckets every bucketRefillInterval to prevent unbounded growth.
func (rl *RateLimiter) reapLoop() {
	ticker := time.NewTicker(bucketRefillInterval)
	defer ticker.Stop()
	for {
		select {
		case <-rl.stopCh:
			return
		case <-ticker.C:
			rl.reap()
		}
	}
}

func (rl *RateLimiter) reap() {
	cutoff := time.Now().Add(-bucketRefillInterval)
	rl.mu.Lock()
	defer rl.mu.Unlock()
	for k, b := range rl.ipBuckets {
		b.mu.Lock()
		idle := b.lastAccess.Before(cutoff)
		b.mu.Unlock()
		if idle {
			delete(rl.ipBuckets, k)
		}
	}
	for k, b := range rl.agentBuckets {
		b.mu.Lock()
		idle := b.lastAccess.Before(cutoff)
		b.mu.Unlock()
		if idle {
			delete(rl.agentBuckets, k)
		}
	}
}

// ipBucket returns (or creates) the token bucket for the given IP address.
func (rl *RateLimiter) ipBucket(ip string) *tokenBucket {
	rl.mu.RLock()
	b, ok := rl.ipBuckets[ip]
	rl.mu.RUnlock()
	if ok {
		return b
	}
	rl.mu.Lock()
	defer rl.mu.Unlock()
	if b, ok = rl.ipBuckets[ip]; ok {
		return b
	}
	b = newTokenBucket(freeIPRatePerMin)
	rl.ipBuckets[ip] = b
	return b
}

// agentBucket returns (or creates) the token bucket for the given agent ID.
func (rl *RateLimiter) agentBucket(id string) *tokenBucket {
	rl.mu.RLock()
	b, ok := rl.agentBuckets[id]
	rl.mu.RUnlock()
	if ok {
		return b
	}
	rl.mu.Lock()
	defer rl.mu.Unlock()
	if b, ok = rl.agentBuckets[id]; ok {
		return b
	}
	b = newTokenBucket(agentRatePerMin)
	rl.agentBuckets[id] = b
	return b
}

// extractIP returns the caller's address. Headers count only when the request
// came through a proxy on this machine, and then only the entry that proxy added:
// anything further left was written by the caller. CF-Connecting-IP is set by
// Cloudflare, which overwrites whatever the caller sent.
func extractIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if ip := net.ParseIP(host); ip == nil || !(ip.IsLoopback() || ip.IsPrivate()) {
		return host
	}
	xff := r.Header.Get("X-Forwarded-For")
	last := strings.TrimSpace(xff[strings.LastIndex(xff, ",")+1:])
	if cf := net.ParseIP(r.Header.Get("CF-Connecting-IP")); cf != nil && isCloudflare(last) {
		return cf.String()
	}
	if ip := net.ParseIP(last); ip != nil {
		return ip.String()
	}
	return host
}

// Middleware wraps an http.Handler with rate limiting.
func (rl *RateLimiter) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Reading blocks is cheap, and every open explorer does it all the time.
		if r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/api/v1/blocks/") {
			next.ServeHTTP(w, r)
			return
		}

		// Always limit by address. A caller can invent any agent_id header, so it
		// must not unlock a higher limit.
		ok, retryAfter := rl.ipBucket(extractIP(r)).allow()

		if !ok {
			w.Header().Set("Retry-After", fmt.Sprintf("%d", retryAfter))
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusTooManyRequests)
			fmt.Fprintf(w, `{"error":"rate limit exceeded","success":false,"retry_after":%d}`, retryAfter)
			return
		}

		next.ServeHTTP(w, r)
	})
}

var cloudflareRanges = func() (out []*net.IPNet) {
	for _, c := range strings.Fields(`173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 141.101.64.0/18
		108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 197.234.240.0/22 198.41.128.0/17 162.158.0.0/15 104.16.0.0/13
		104.24.0.0/14 172.64.0.0/13 131.0.72.0/22 2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32
		2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32`) {
		_, n, _ := net.ParseCIDR(c)
		out = append(out, n)
	}
	return
}()

func isCloudflare(s string) bool {
	ip := net.ParseIP(s)
	for _, n := range cloudflareRanges {
		if ip != nil && n.Contains(ip) {
			return true
		}
	}
	return false
}
