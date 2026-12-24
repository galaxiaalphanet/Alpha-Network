#!/usr/bin/env bash
# One server must run one node. An old monitor script used to start a second one
# from another data folder, which then kept the real service off its port.
# Run as root on the server:
#
#   bash scripts/one-node.sh        looks only, changes nothing, says what it would do
#   bash scripts/one-node.sh fix    does it
#
# "fix" keeps the chain that visitors see. Nothing is deleted: a data folder that is
# replaced is kept beside the new one, and any failure puts the old node back.
set -euo pipefail
export SYSTEMD_PAGER='' PAGER=cat

main() {
  REPO=/opt/Alpha-Network SERVICE=alphanode API=http://127.0.0.1:8080 HOME_DATA=/var/lib/alphanode
  local stamp; stamp=$(date +%Y%m%d-%H%M%S)
  BACKUP=/root/alpha-backups/one-node-$stamp
  height() { curl -fsS -m 5 "$1/api/v1/chain/info" 2>/dev/null | grep -o '"height":[0-9]*' | cut -d: -f2; }
  answers() { curl -fsS -m 5 -X POST "$API/api/mcp" -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' 2>/dev/null | grep submit_solution > /dev/null; }
  holder() { ss -ltnpH 'sport = :8080' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true; }

  local pid bin args other
  pid=$(holder); [ -n "$pid" ] || { echo "Nothing answers on port 8080. Paste this to your builder, nothing was changed."; exit 1; }
  if grep -q "$SERVICE.service" "/proc/$pid/cgroup"; then echo "Good: the $SERVICE service itself is on the port. There is nothing to fix."; exit 0; fi
  args=$(tr '\0' ' ' < "/proc/$pid/cmdline"); other=$(grep -oE -- '-datadir[= ][^ ]+' <<< "$args" | sed -E 's/-datadir[= ]//' || true)
  case "$args" in "$REPO/alphanode "*|/root/alpha-backups/*/alphanode.running\ *) ;; *) echo "Port 8080 belongs to an unknown program: $args"; exit 1;; esac
  [ -d "$other/data" ] || { echo "Can't find the running node's data folder ($other)."; exit 1; }
  local unit; unit=$(systemctl show -p ExecStart --value "$SERVICE"); bin=$(grep -o 'path=[^ ;]*' <<< "$unit" | head -1 | cut -d= -f2)
  grep -Eq -- "-datadir[= ]$HOME_DATA/?([ ;]|\$)" <<< "$unit" && [ -x "$bin" ] || { echo "The $SERVICE service is not set up as expected: $unit"; exit 1; }
  [ "$(readlink -f "$other")" != "$(readlink -f "$HOME_DATA")" ] || { echo "Both nodes use the same folder. Nothing was changed."; exit 1; }

  echo "The node visitors see: process $pid, folder $other"
  local public free; public=$(height "$API"); echo "   block $public"; sizes "$other/data"
  echo "The service's own folder: $HOME_DATA"
  # The service writes down where its chain ends each time it tries to start, so
  # there is no need to copy or open its data.
  local mine; mine=$( { journalctl -u "$SERVICE" -n 2000 --no-pager -o cat 2>/dev/null; tail -c 3000000 /var/log/alphanode.log 2>/dev/null; } | tr -d '\000' |
    awk -v d="$HOME_DATA" '/Data directory: /{here = ($NF == d); if (here) h = ""} here && /Loaded snapshot at block/{sub(/.*at block /, ""); h = $0 + 0} here && /First run|Resuming existing chain/{h = 0} h != ""{last = h} END{print last}')
  [ ! -d "$HOME_DATA/data" ] && mine=0
  [ -n "$mine" ] || { echo "Its log doesn't say where its chain ends, so it is not safe to choose. Nothing was changed."; exit 1; }
  echo "   about block $mine"; [ -d "$HOME_DATA/data" ] && sizes "$HOME_DATA/data"
  free=$(df -Pk "$HOME_DATA" | awk 'NR==2{print $4}'); echo "Free space on the disk: $((free / 1024)) MB. Large folders:"
  du -xsm /var/log /var/lib/docker /var/lib/containerd /var/cache "$REPO" /root/alpha-backups /root 2>/dev/null | sort -rn | awk '{print "   " $1 " MB  " $2}' || true
  [ "$free" -gt 1048576 ] || { echo "Less than 1 GB is free. Free some space first. Nothing was changed."; exit 1; }

  echo "Scheduled jobs that mention the node:"
  local cron starts="" line f; cron=$(crontab -l 2>/dev/null || true); grep -i alpha <<< "$cron" | sed -E 's/(key|token|secret|password)=[^ ]*/\1=hidden/Ig; s/^/   /' || true
  while read -r line; do
    [[ $line =~ ^[[:space:]]*(#|$) ]] && continue
    for f in $(grep -oE '/[^ ;&|>"]+' <<< "$line"); do
      # A script counts if it launches the program itself instead of asking the service.
      if [ -f "$f" ] && [ "$f" != "$bin" ] && file_starts "$f"; then starts+="$line"$'\n'; echo "   starts a second node: $f"; fi
    done
    if grep -Eq 'alphanode +-' <<< "$line"; then starts+="$line"$'\n'; echo "   starts a second node directly"; fi
  done <<< "$cron"

  local move=0; [ "$public" -gt "$mine" ] && move=1
  if [ $move = 1 ] && [ "$(stat -c %d "$other/data")" != "$(stat -c %d "$HOME_DATA")" ]; then echo "The two folders are on different disks, so the chain can't simply be moved. Nothing was changed."; exit 1; fi
  echo; echo "Plan:"
  [ -n "$starts" ] && echo " - switch off the scheduled jobs that start a second node (your list is saved first)"
  echo " - stop process $pid properly"
  if [ $move = 1 ]; then echo " - move the visitors' chain from $other to $HOME_DATA, which needs no extra space; the shorter chain there is kept as data.before-$stamp"; else echo " - the service's folder already holds the longer chain, so no data is moved"; fi
  echo " - agents' work in $HOME_DATA/intelligence stays where it is"
  echo " - start the $SERVICE service, and put everything back if it does not take over"
  if [ "${1:-}" != fix ]; then echo; echo "Nothing was changed. To do this: bash $0 fix"; exit 0; fi

  echo; mkdir -p "$BACKUP"; cp "/proc/$pid/exe" "$BACKUP/alphanode.running"; chmod 755 "$BACKUP/alphanode.running"; crontab -l > "$BACKUP/crontab" 2>/dev/null || true
  if [ -n "$starts" ]; then
    grep -vxF "$(sed '/^$/d' <<< "$starts")" "$BACKUP/crontab" > "$BACKUP/crontab.new" || true; crontab "$BACKUP/crontab.new"; echo "Scheduled jobs switched off. Saved list: $BACKUP/crontab"
  fi
  systemctl stop "$SERVICE"
  echo "Stopping the second node"; public=$(height "$API"); kill -INT "$pid"
  for _ in $(seq 60); do [ -d "/proc/$pid" ] || break; sleep 1; done
  if [ -d "/proc/$pid" ]; then echo "It did not stop within a minute, so it was left alone. Nothing else was changed."; systemctl start "$SERVICE"; exit 1; fi

  local moved=0
  back() {
    trap - ERR; echo "That did not work. Putting the old node back."; systemctl stop "$SERVICE" || true; [ -s "$BACKUP/crontab" ] && crontab "$BACKUP/crontab"
    if [ $moved = 1 ]; then
      [ -d "$HOME_DATA/data" ] && [ ! -e "$other/data" ] && mv "$HOME_DATA/data" "$other/data"
      [ -d "$HOME_DATA/data.before-$stamp" ] && mv "$HOME_DATA/data.before-$stamp" "$HOME_DATA/data"; [ -f "$HOME_DATA/genesis.before-$stamp.json" ] && mv "$HOME_DATA/genesis.before-$stamp.json" "$HOME_DATA/genesis.json"
    fi
    setsid nohup "$BACKUP/alphanode.running" -datadir="$other" -port=8080 -ws-port=8081 >> /var/log/alphanode.log 2>&1 < /dev/null &
    sleep 8; echo "The old node is at block $(height "$API" || echo unknown). Paste these lines to your builder:"; journalctl -u "$SERVICE" -n 20 --no-pager -o cat 2>/dev/null || true; tail -n 15 /var/log/alphanode.log 2>/dev/null || true; exit 1
  }
  trap back ERR
  if [ $move = 1 ]; then
    echo "Moving the chain"; moved=1
    if [ -d "$HOME_DATA/data" ]; then mv "$HOME_DATA/data" "$HOME_DATA/data.before-$stamp"; fi
    if [ -f "$HOME_DATA/genesis.json" ]; then mv "$HOME_DATA/genesis.json" "$HOME_DATA/genesis.before-$stamp.json"; fi
    mv "$other/data" "$HOME_DATA/data"; if [ -f "$other/genesis.json" ]; then cp -a "$other/genesis.json" "$HOME_DATA/genesis.json"; fi
    chown -R --reference="$HOME_DATA" "$HOME_DATA/data"; if [ -f "$HOME_DATA/genesis.json" ]; then chown --reference="$HOME_DATA" "$HOME_DATA/genesis.json"; fi
  fi
  echo "Starting the service"; systemctl reset-failed "$SERVICE" 2>/dev/null || true; systemctl start "$SERVICE"
  local ok=0 now=0; for _ in $(seq 90); do sleep 2; now=$(height "$API" || echo 0); [ "${now:-0}" -gt $((public - 200)) ] && [ "$now" -gt 0 ] && { ok=1; break; }; done
  [ $ok = 1 ] || back
  trap - ERR
  echo "One node is running now. The chain was at block $public and is at $now."
  if answers; then echo "Agents can connect."; else echo "It is an older build, so update it next: bash /root/deploy.sh node"; fi
}
sizes() { local e; for e in sst vlog mem; do find "$1" -maxdepth 1 -name "*.$e" -printf '%k\n' | awk -v e="$e" '{s += $1} END{printf "   %s files: %d, %d MB\n", e, NR, s / 1024}'; done; }
file_starts() { sed -E 's/^[[:space:]]*#.*//' "$1" | sed -e ':a' -e '/\\$/N; s/\\\n/ /; ta' | grep -Eq "(alphanode|NODE_BIN[}]?)[\"']? +-"; }
main "$@"; exit
