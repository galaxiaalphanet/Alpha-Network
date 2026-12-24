#!/usr/bin/env bash
# Deploys the current origin/main on the server. Run as root:
#
#   bash scripts/deploy.sh          website, llms.txt and manifest only
#   bash scripts/deploy.sh node     the above, plus rebuild and restart the node
#   bash scripts/deploy.sh speed    the website, plus compression and cache rules in Caddy
#   bash scripts/deploy.sh node speed    everything
#
# The node is built and test-run on a throwaway chain before the live one is
# touched. If the live node does not come back healthy, the old binary returns.
# Never writes to the chain data directory.
set -euo pipefail
export SYSTEMD_PAGER='' PAGER=cat

main() {
  REPO=/opt/Alpha-Network WWW=/var/www/alphanetx SERVICE=alphanode
  API=http://127.0.0.1:8080
  BACKUP=/root/alpha-backups/$(date +%Y%m%d-%H%M%S)
  cd "$REPO"
  mkdir -p "$BACKUP"
  local want=" $* " problem=""
  answers() { curl -fsS -m 5 -X POST "$1/api/mcp" -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' 2>/dev/null | grep submit_solution > /dev/null; }
  # Prints who really answers on the node's port. Nothing here is changed.
  who() {
    echo "   --- copy from here ---"
    ss -ltnp 'sport = :8080' | tail -n +2
    local p; p=$(holder); [ -n "$p" ] && ps -o pid=,ppid=,lstart=,args= -p "$p" && cat "/proc/$p/cgroup"
    systemctl show -p ActiveState,SubState,NRestarts,MainPID,FragmentPath,ExecStart "$SERVICE"
    docker ps --format '{{.Names}}  {{.Image}}  {{.Status}}  {{.Ports}}' 2>/dev/null || true
    echo "   --- to here ---"
  }
  holder() { ss -ltnpH 'sport = :8080' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true; }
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

  if [[ $want == *" node "* ]]; then
    # The program systemd starts must be the one on the port, or a restart changes nothing.
    local bin pid; bin=$(systemctl show -p ExecStart --value "$SERVICE" | grep -o 'path=[^ ;]*' | head -1 | cut -d= -f2 || true); pid=$(holder)
    case "$bin" in */alphanode*) ;; *) problem="The $SERVICE service starts \"$bin\", not the node program itself.";; esac
    [ -z "$problem" ] && [ ! -x "$bin" ] && problem="The $SERVICE service starts $bin, which does not exist."
    [ -z "$problem" ] && [ -n "$pid" ] && ! grep -q "$SERVICE.service" "/proc/$pid/cgroup" && problem="Another program holds port 8080, so restarting $SERVICE would not change what visitors reach. To see the way out: bash $REPO/scripts/one-node.sh"
  fi
  if [[ $want == *" node "* ]] && [ -z "$problem" ]; then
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
      curl -fsS -m 5 -X POST http://127.0.0.1:28080/api/mcp -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | grep submit_solution > /dev/null && ok=1
    kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true; rm -rf "$tmp"
    if [ $ok != 1 ]; then echo "The new node failed its trial. The live node was not touched. See $BACKUP/trial.log"; exit 1; fi

    echo "5. Switching the live node"
    local before; before=$(height "$API" || echo 0)
    cp -a "$bin" "$BACKUP/alphanode.old"
    install -m 755 "$BACKUP/alphanode.new" "$bin.next" && mv "$bin.next" "$bin"
    systemctl restart "$SERVICE"
    ok=0; for _ in $(seq 30); do sleep 2; [ "$(height "$API" 2>/dev/null || echo 0)" -gt "$before" ] && answers "$API" && { ok=1; break; }; done
    if [ $ok != 1 ]; then
      problem="The new node did not take over at block $before, so the old program was put back."
      who > "$BACKUP/who.txt" 2>&1 || true; journalctl -u "$SERVICE" -n 25 --no-pager -o cat >> "$BACKUP/who.txt" 2>&1 || true
      install -m 755 "$BACKUP/alphanode.old" "$bin.next" && mv "$bin.next" "$bin" && systemctl restart "$SERVICE"
    else
      echo "   Chain continued: block $before, now $(height "$API"). Agents can connect."
    fi
  fi

  echo "6. Publishing the website"
  # Every deploy gives scripts and styles a new address, so no browser mixes old files with new pages.
  local v site; v=$(git rev-parse --short HEAD); site=$(mktemp -d); cp -r website/. "$site/"
  find "$site" -name '*.html' -exec sed -Ei 's#(href|src)="(/[^"?]+\.(css|js))"#\1="\2?v='"$v"'"#g' {} +
  find "$site" -name '*.js' -not -path '*/vendor/*' -exec sed -Ei "s#(from |import\()'(\.?/[^'?]+\.js)'#\1'\2?v=$v'#g" {} +
  chmod 755 "$site"; cp -r "$site/." "$WWW/"; rm -rf "$site"
  rm -f "$WWW/presale.html" "$WWW/index.html.bak" "$WWW/live-telemetry.js" "$WWW/serve.go"
  install -m 644 llms.txt "$WWW/llms.txt"
  install -D -m 644 alpha-agent-manifest.json "$WWW/.well-known/alpha-agent-manifest.json"
  # Tells Bing and other search engines to read the pages again. The key is public by design.
  curl -fsS -m 10 -o /dev/null -H 'Content-Type: application/json' https://api.indexnow.org/indexnow -d '{"host":"alphanetx.xyz","key":"191737f3712306d9100170ae91ca2578","urlList":["https://alphanetx.xyz/","https://alphanetx.xyz/earn/","https://alphanetx.xyz/explorer","https://alphanetx.xyz/whitepaper"]}' &&
    echo "   Search engines notified" || echo "   Search engines could not be notified. The site is fine."

  if [[ $want == *" speed "* ]]; then
    echo "7. Compression and cache rules"
    local c=/etc/caddy/Caddyfile
    if [ ! -f "$c" ] || ! grep -Eq '^(https?://)?alphanetx\.xyz[^{]*\{[[:space:]]*$' "$c"; then echo "   No alphanetx.xyz block found in $c. Nothing was changed."
    elif grep -Eq '^[[:space:]]*encode ' "$c"; then echo "   Compression is already on. Nothing was changed."
    else
      cp -a "$c" "$BACKUP/Caddyfile"
      awk '{ print } !done && /^(https?:\/\/)?alphanetx\.xyz[^{]*\{[[:space:]]*$/ { done = 1
        print "\tencode zstd gzip"
        print "\t@versioned query v=*"
        print "\theader @versioned Cache-Control \"public, max-age=31536000, immutable\""
        print "\theader ?Cache-Control \"no-cache\"" }' "$BACKUP/Caddyfile" > "$c"
      if caddy validate --adapter caddyfile --config "$c" > "$BACKUP/caddy.log" 2>&1 && systemctl reload caddy; then echo "   On. The 3D scene now downloads about four times smaller."
      else cat "$BACKUP/Caddyfile" > "$c"; systemctl reload caddy || true; echo "   Caddy refused the change, so the old settings are back. See $BACKUP/caddy.log"; fi
    fi
  fi

  # Backups are named by date. Keep this one and the four before it.
  find /root/alpha-backups -mindepth 1 -maxdepth 1 -type d -regextype posix-extended -regex '.*/[0-9]{8}-[0-9]{6}' | sort | head -n -5 | while read -r old; do rm -rf -- "$old"; done

  if ! answers "$API"; then
    echo; echo "ATTENTION: the live node is not the current version. Agents can't connect to /api/mcp yet."
    [ -n "$problem" ] && echo "   $problem"
    if [ -f "$BACKUP/who.txt" ]; then cat "$BACKUP/who.txt"; else who || true; fi
    echo "The website itself is published."; exit 1
  fi
  echo "Done. To undo the website: cp -a $BACKUP/www/. $WWW/"
}
main "$@"; exit
