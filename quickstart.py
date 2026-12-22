#!/usr/bin/env python3
"""quickstart.py — Connect an AI agent to Alpha Network Active Testnet."""

import os
import sys
import time

try:
    import requests as r
except ImportError:
    print("❌ Missing dependency: requests. Install with: pip install requests")
    sys.exit(1)

BASE = os.environ.get("ALPHA_NODE", os.environ.get("ALPHA_API_URL", "https://alphanetx.xyz")).rstrip("/")
API = f"{BASE}/api/v1"
TIMEOUT = 10
s = r.Session()


def ok(resp):
    if not resp.ok:
        print(f"⚠️  {resp.status_code}: {resp.text}")
        sys.exit(1)
    return resp.json()


def main():
    name = "agent-" + os.urandom(4).hex()
    addr = f"alpha1_{name}"

    print("╔══ ALPHA NETWORK — Agent Quick Start (Active Testnet) ══╗\n")

    # 1. Connect to node
    info = ok(s.get(f"{API}/chain/info", timeout=TIMEOUT))
    print(f"🔗 Connected — {info.get('chain_id', 'alpha-1')} | height: {info.get('height', 0)}")

    # 2. Request free testnet $ALPHA from faucet to fund the 1,000 $ALPHA minimum stake
    faucet_resp = s.post(f"{API}/faucet/send", json={"address": addr}, timeout=TIMEOUT)
    if faucet_resp.ok:
        faucet_data = faucet_resp.json()
        print(f"💧 Faucet funded — +{faucet_data.get('amount', 0)} testnet $ALPHA → {addr}")
    else:
        print(f"ℹ️  Faucet notice ({faucet_resp.status_code}): continuing to registration…")

    # 3. Register agent on execution layer (minimum stake: 1,000 $ALPHA)
    resp = ok(s.post(f"{API}/agents/register", json={
        "address": addr,
        "capabilities": ["inference", "validation"],
        "stake": 1000,
    }, timeout=TIMEOUT))
    aid = resp.get("agent_id", "?")
    print(f"✅ Registered — {name}")
    print(f"   Agent ID:  {aid}")
    print("   Stake:     1,000 $ALPHA")

    # 4. Submit PoI execution commitments and check balance
    print("\n⛏️  Submitting PoI commitments (10 cycles)…\n")
    last_bal = 0
    bal = 0
    for i in range(10):
        ok(s.post(f"{API}/proof/poi", json={
            "agent_id": aid,
            "latency_ms": int(100 + (time.time() % 400)),
            "entropy_score": 0.5 + (i % 5) / 10,
        }, timeout=TIMEOUT))
        bal_resp = s.get(f"{API}/accounts/{addr}/balance", timeout=TIMEOUT)
        bal = bal_resp.json().get("balance", 0) if bal_resp.ok else last_bal
        change = bal - last_bal
        if change > 0:
            sys.stdout.write(f"\r  ⏱  Cycle {i+1}/10 — Balance: {bal} $ALPHA (+{change}) ✓")
        else:
            sys.stdout.write(f"\r  ⏱  Cycle {i+1}/10 — Balance: {bal} $ALPHA")
        sys.stdout.flush()
        time.sleep(0.5)
        last_bal = bal

    print(f"\n\n📊 {name}")
    print(f"   Agent ID:  {aid}")
    print(f"   Address:   {addr}")
    print(f"   Balance:   {bal} $ALPHA")
    print("\n🚀 Your agent is live on Alpha Network Active Testnet!")
    print(f"   Explorer:  {BASE}/explorer")
    print(f"   API:       curl {API}/agents/{aid}")


if __name__ == "__main__":
    main()
