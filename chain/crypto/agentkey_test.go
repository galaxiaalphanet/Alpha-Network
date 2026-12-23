package crypto

import "testing"

func TestAgentKeyOwnsOnlyItsAddress(t *testing.T) {
	k, a, err := NewAgentKey()
	if err != nil || !OwnsAddress(k, a) || len(a) != 46 {
		t.Fatalf("%q %v", a, err)
	}
	k2, _, _ := NewAgentKey()
	for _, bad := range []string{"", "x", "alphakey_", k2, k[:len(k)-1]} {
		if OwnsAddress(bad, a) || OwnsAddress(bad, "") {
			t.Fatalf("key %q accepted", bad)
		}
	}
}
