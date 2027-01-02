#!/usr/bin/env bash
# Starts the real server with a published map and an empty world, waits until it knows all
# roads, and tells how long that takes and what it needs. Started by hand, see mapdata.yml.
set -uo pipefail
image=ghcr.io/oldbear24/truck-dispatch-mapdata
for region in ${OLD_REGION:-} "$MAP_REGION"; do
  for part in map routes; do
    docker manifest inspect -v "$image:$region-$part" | jq -r --arg name "$region-$part" '
      (if type == "array" then . else [.] end) | map(select(.Descriptor.platform.architecture == "amd64"))[0] |
      ((.OCIManifest // .SchemaV2Manifest).layers | map(.size) | add) as $size | "download \($name): \($size / 1e9 * 100 | round / 100) GB"'
  done
done

docker compose up -d --quiet-pull
docker compose up -d --wait --wait-timeout 300 db valhalla game || { docker compose logs --tail 100; exit 1; }
docker image ls --format '{{.Repository}}:{{.Tag}} {{.Size}}'
began=$(date +%s)

query() { docker compose exec -T db psql -U game -d game -qAtc "$1" </dev/null; }
memory() { # MB of a service: its own, and files that the system can give away
  docker compose exec -T "$1" cat /sys/fs/cgroup/memory.stat </dev/null | awk '$1 == "anon" { a = $2 } $1 == "file" { f = $2 } END { printf "%d %d", a / 1e6, f / 1e6 }'
}
most_v=0 most_d=0 isDone=0
for ((i = 0; i < 1080; i++)); do # at most 4.5 hours
  sleep 15
  read -r v vf <<<"$(memory valhalla)"; read -r d df <<<"$(memory db)"
  if ((${v:-0} > most_v)); then most_v=$v; fi
  if ((${d:-0} > most_d)); then most_d=$d; fi
  ((i % 20 == 0)) && echo "$((($(date +%s) - began) / 60)) min: $(query 'SELECT count(*) FROM route_cache') roads, route planner $v MB and $vf MB of files, database $d and $df, $(docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.CPUPerc}}' | tr '\n' ';')"
  if docker compose logs game 2>/dev/null | grep -q "all roads are known"; then isDone=1; break; fi
done
echo "done: $isDone after $((($(date +%s) - began) / 60)) minutes; most memory: route planner $most_v MB, database $most_d MB without files"
docker compose logs game --no-log-prefix | grep -vi "offers\b" | cut -c1-300 | tail -40
query "SELECT vehicle_class, count(*), count(*) FILTER (WHERE a.is_new OR b.is_new) AS with_a_new_city FROM route_cache r
  JOIN (SELECT id, id = ANY (string_to_array('$NEW_CITIES', ' ')) AS is_new FROM city) a ON a.id = r.from_city
  JOIN (SELECT id, id = ANY (string_to_array('$NEW_CITIES', ' ')) AS is_new FROM city) b ON b.id = r.to_city GROUP BY 1 ORDER BY 1"
query "SELECT 'database ' || pg_size_pretty(pg_database_size('game')) || ', roads ' || pg_size_pretty(pg_total_relation_size('route_cache'))"
query "COPY (SELECT from_place, to_place, vehicle_class, meters, drive_ms FROM route_cache ORDER BY 1, 2, 3) TO STDOUT CSV HEADER" >learned.csv
[ "$isDone" = 1 ]
