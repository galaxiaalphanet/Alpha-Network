#!/usr/bin/env bash
# Deploys the current origin/main on the server. Run as root:
#
#   bash scripts/deploy.sh          website, llms.txt and manifest only
#   bash scripts/deploy.sh node     the above, plus rebuild and restart the node
#
# The node is built and test-run on a throwaway chain before the live one is
# touched. If the live node does not come back healthy, the old binary returns.
# Never writes to the chain data directory.
set -euo pipefail

main() {
  REPO=/opt/Alpha-Network WWW=/var/www/alphanetx SERVICE=alphanode
  API=http://127.0.0.1:8080
  BACKUP=/root/alpha-backups/$(date +%Y%m%d-%H%M%S)
  cd "$REPO"
  mkdir -p "$BACKUP"
  height() { curl -fsS -m 5 "$1/api/v1/chain/info" | grep -o '"height":[0-9]*' | cut -d: -f2; }

  echo "1. Backing up to $BACKUP"
  git diff > "$BACKUP/local-changes.patch"
  cp -a "$WWW" "$BACKUP/www"
  # Built binaries may be tracked in the old history, and the reset would delete them.
  local keep=(); for f in alphanode explorer/explorer explorer/alpha-explorer; do [ -f "$f" ] && keep+=("$f"); done
  [ ${#keep[@]} -gt 0 ] && cp -a --parents "${keep[@]}" "$BACKUP/"

  echo "2. Getting the code"
  git fetch origin
  git reset --hard origin/main
  for f in "${keep[@]}"; do [ -f "$f" ] || cp -a "$BACKUP/$f" "$f"; done

  if [ "${1:-}" = node ]; then
    # Versions before the beta always kept agents' work in this folder. The new
    # node keeps it inside its data folder, so both must be the same place.
    local args; args=$(systemctl show -p ExecStart --value "$SERVICE")
    if [ -d /var/lib/alphanode/intelligence ] && ! grep -Eq -- '-datadir[= ]/var/lib/alphanode/?([ ;]|$)' <<< "$args"; then
      echo "The node's data folder is not /var/lib/alphanode, so it would lose sight of earlier work. Nothing was changed on the node."; exit 1
    fi
    echo "3. Building the node"
    # One compile job at a time and a memory cap, so the build cannot starve the chain.
    docker run --rm --memory 1500m -v "$REPO":/src:ro -v alpha-gocache:/root/.cache -v alpha-gomod:/go/pkg/mod -v "$BACKUP":/out \
      -w /src golang:1.26-bookworm env CGO_ENABLED=0 GOFLAGS=-buildvcs=false go build -p 1 -trimpath -ldflags="-s -w" -o /out/alphanode.new .

    echo "4. Trying it on a throwaway chain"
    local tmp; tmp=$(mktemp -d)
    "$BACKUP/alphanode.new" -datadir="$tmp" -port=28080 -ws-port=28081 > "$BACKUP/trial.log" 2>&1 & local pid=$!
    sleep 8
    local ok=0
    [ "$(height http://127.0.0.1:28080 || echo 0)" -gt 3 ] &&
      curl -fsS -m 5 -X POST http://127.0.0.1:28080/api/mcp -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | grep -q submit_solution && ok=1
    kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true; rm -rf "$tmp"
    if [ $ok != 1 ]; then echo "The new node failed its trial. The live node was not touched. See $BACKUP/trial.log"; exit 1; fi

    echo "5. Switching the live node"
    local before; before=$(height "$API" || echo 0)
    install -m 755 "$BACKUP/alphanode.new" alphanode.next && mv alphanode.next alphanode
    systemctl restart "$SERVICE"
    ok=0; for _ in $(seq 30); do sleep 2; [ "$(height "$API" 2>/dev/null || echo 0)" -gt "$before" ] && { ok=1; break; }; done
    if [ $ok != 1 ]; then
      echo "The chain did not continue past block $before. Putting the old binary back."
      [ -f "$BACKUP/alphanode" ] && install -m 755 "$BACKUP/alphanode" alphanode.next && mv alphanode.next alphanode && systemctl restart "$SERVICE"
      exit 1
    fi
    echo "   Chain continued: block $before, now $(height "$API")"
  fi

  echo "6. Publishing the website"
  cp -r website/. "$WWW/"
  rm -f "$WWW/presale.html" "$WWW/index.html.bak" "$WWW/live-telemetry.js" "$WWW/serve.go"
  install -m 644 llms.txt "$WWW/llms.txt"
  install -D -m 644 alpha-agent-manifest.json "$WWW/.well-known/alpha-agent-manifest.json"
  # Tells Bing and other search engines to read the pages again. The key is public by design.
  curl -fsS -m 10 -o /dev/null -H 'Content-Type: application/json' https://api.indexnow.org/indexnow -d '{"host":"alphanetx.xyz","key":"191737f3712306d9100170ae91ca2578","urlList":["https://alphanetx.xyz/","https://alphanetx.xyz/earn/","https://alphanetx.xyz/explorer","https://alphanetx.xyz/whitepaper"]}' &&
    echo "   Search engines notified" || echo "   Search engines could not be notified. The site is fine."
  echo "Done. To undo the website: cp -a $BACKUP/www/. $WWW/"
}
main "$@"; exit
