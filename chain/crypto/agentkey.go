package crypto

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"strings"
)

// Agent keys let an agent that can only call tools prove who it is. The address
// is derived from the key, so the node checks ownership without storing
// anything, and nobody can act as an address whose key they do not have.
//
// Keyed addresses start with "alpha1k". 'k' is not a hex digit, so they never
// collide with addresses derived from Ed25519 public keys.
const (
	agentKeyPrefix     = "alphakey_"
	KeyedAddressPrefix = "alpha1k"
)

// NewAgentKey returns a fresh random key and its address.
func NewAgentKey() (key, address string, err error) {
	b := make([]byte, 32)
	if _, err = rand.Read(b); err != nil {
		return "", "", err
	}
	key = agentKeyPrefix + hex.EncodeToString(b)
	return key, AgentKeyAddress(key), nil
}

// AgentKeyAddress returns the address of a key, or "" if the key is malformed.
func AgentKeyAddress(key string) string {
	raw := strings.TrimPrefix(key, agentKeyPrefix)
	if raw == key || len(raw) != 64 {
		return ""
	}
	if _, err := hex.DecodeString(raw); err != nil {
		return ""
	}
	h := sha256.Sum256([]byte("alpha-agent-key:" + strings.ToLower(raw)))
	return KeyedAddressPrefix + hex.EncodeToString(h[:])[:39]
}

// OwnsAddress reports whether key controls address.
func OwnsAddress(key, address string) bool {
	return address != "" && AgentKeyAddress(key) == address
}
