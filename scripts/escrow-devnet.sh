#!/usr/bin/env bash
# Turns on paid jobs with test money. Run as root on the server:
#
#   bash scripts/escrow-devnet.sh
#
# It installs the contract on Solana's test network and points the node at it.
# Test money only: the keys it makes must never hold anything of value.
set -euo pipefail
export SYSTEMD_PAGER='' PAGER=cat

main() {
  D=/root/alpha-escrow SERVICE=alphanode
  RPC=${RPC:-https://api.devnet.solana.com}
  MINT=${MINT:-4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU} # Circle's USDC on the test network
  REL=${REL:-https://github.com/galaxiaalphanet/Alpha-Network/releases/download/escrow-devnet}
  umask 077; mkdir -p "$D"; cd "$D"

  echo "1. Solana tools"
  [ -x solana-release/bin/solana ] || curl -fL# https://github.com/anza-xyz/agave/releases/download/v2.3.13/solana-release-x86_64-unknown-linux-gnu.tar.bz2 | tar xj
  local sol="$D/solana-release/bin/solana -u $RPC" gen="$D/solana-release/bin/solana-keygen"

  echo "2. Contract"
  for f in alpha_escrow.so operator.txt SHA256SUMS; do curl -fsSL -o "$f" "$REL/$f"; done
  sha256sum -c --quiet SHA256SUMS
  # The buffer holds the upload. Keeping its key lets a broken upload continue
  # instead of losing test SOL, which is hard to get.
  for k in program deployer buffer; do [ -f $k.json ] || $gen new --no-bip39-passphrase --silent -o $k.json >/dev/null; done
  local program deployer operator; program=$($gen pubkey program.json); deployer=$($gen pubkey deployer.json); operator=$(cat operator.txt)

  echo "3. Test SOL to pay for the installation"
  local have need=0.73
  $sol block-height >/dev/null 2>&1 || { echo "   Solana's test network does not answer right now. Try again in a few minutes."; exit 1; }
  installed() { rm -f now.so; $sol program dump "$program" now.so >/dev/null 2>&1 && cmp -s -n "$(stat -c %s alpha_escrow.so)" alpha_escrow.so now.so; }
  if installed; then
    echo "   Not needed, the contract is already installed."
  else
    have=$($sol balance "$deployer" 2>/dev/null | awk '{print $1}'); echo "   This server's test address: $deployer"; echo "   It has ${have:-0} test SOL and needs $need."
    if ! awk -v h="${have:-0}" -v n=$need 'BEGIN{exit !(h >= n)}' && ! $sol account "$($gen pubkey buffer.json)" >/dev/null 2>&1; then
      echo "   Send free test SOL (devnet) to that address, then run this script again."
      echo "   Smaller amounts add up, so several faucets together are fine."
      exit 1
    fi

    echo "4. Installing the contract (a minute or two)"
    $sol program deploy alpha_escrow.so --program-id program.json --buffer buffer.json --keypair deployer.json --fee-payer deployer.json --upgrade-authority deployer.json ||
      { echo "   The upload was interrupted. Nothing is lost: run this script again and it continues."; exit 1; }
  fi

  echo "5. Pointing the node at it"
  local dir=${DROPIN:-/etc/systemd/system/$SERVICE.service.d}; mkdir -p "$dir"
  cat > "$dir/jobs.conf" <<X
[Service]
Environment=ALPHA_SOLANA_NETWORK=test
Environment=ALPHA_SOLANA_RPC=$RPC
Environment=ALPHA_ESCROW_PROGRAM=$program
Environment=ALPHA_USDC_MINT=$MINT
Environment=ALPHA_ESCROW_OPERATOR=$operator
X
  [ -n "${DROPIN:-}" ] && { echo "Rehearsal done"; exit 0; }
  systemctl daemon-reload && systemctl restart "$SERVICE"
  for _ in $(seq 20); do
    sleep 3
    if curl -fsS -m 5 http://127.0.0.1:8080/api/v1/jobs | grep -q '"enabled":true'; then
      echo "Done. Paid jobs are open with test money: https://alphanetx.xyz/jobs/"
      echo "The 10% goes to $operator"
      exit 0
    fi
  done
  echo "The node did not turn paid jobs on. To undo: rm $dir/jobs.conf && systemctl daemon-reload && systemctl restart $SERVICE"
  exit 1
}
main "$@"; exit
