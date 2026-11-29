#!/usr/bin/env bash
# Usage: scripts/deploy-smoke.sh https://<distribution>.cloudfront.net
set -euo pipefail

BASE="${1:?Usage: $0 <https://site-url>}"
BASE="${BASE%/}"
HOST="${BASE#https://}"
LIMIT_MS="${SMOKE_LIMIT_MS:-3000}"

fail() { echo "FAIL: $1" >&2; exit 1; }
pass() { echo "PASS: $1"; }

case "$BASE" in https://*) ;; *) fail "URL must start with https://" ;; esac

out="$(curl -s -o /tmp/hanachan-deploy-top.html -w '%{http_code} %{time_total}' --max-time 35 "$BASE/")"
code="${out%% *}"
first_ms="$(awk -v t="${out##* }" 'BEGIN { printf "%d", t * 1000 }')"
[ "$code" = "200" ] || fail "GET / returned $code (first request ${first_ms}ms)"
grep -q "非公式" /tmp/hanachan-deploy-top.html || fail "top page lacks the unofficial notice"
pass "GET / over HTTPS (first request ${first_ms}ms; includes cold start if the function was idle)"

[ "$(curl -s --max-time 10 "$BASE/healthz")" = '{"status":"ok"}' ] || fail "/healthz did not return ok"
pass "GET /healthz"

loc="$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 10 "http://$HOST/")"
case "$loc" in "301 https://$HOST/"*|"308 https://$HOST/"*) pass "HTTP redirects to HTTPS" ;; *) fail "HTTP did not redirect to HTTPS ($loc)" ;; esac

body='{"ping":true}'
sha="$(printf '%s' "$body" | openssl dgst -sha256 -hex | awk '{print $NF}')"
res="$(curl -s -w '\n%{http_code}' --max-time 10 -X POST -H 'content-type: application/json' -H "x-amz-content-sha256: $sha" --data "$body" "$BASE/")"
status="${res##*$'\n'}"
[ "$status" = "404" ] || fail "POST with x-amz-content-sha256 returned $status (expected 404 from the app; 403 means OAC rejected it)"
pass "POST with x-amz-content-sha256 reaches the app"

total=0
for _ in 1 2 3 4 5; do
  t="$(curl -s -o /dev/null -w '%{time_total}' --max-time 10 "$BASE/")"
  total=$(awk -v a="$total" -v b="$t" 'BEGIN { print a + b }')
done
avg_ms=$(awk -v t="$total" 'BEGIN { printf "%d", t / 5 * 1000 }')
[ "$avg_ms" -le "$LIMIT_MS" ] || fail "average warm response ${avg_ms}ms exceeds ${LIMIT_MS}ms"
pass "warm response time average ${avg_ms}ms (limit ${LIMIT_MS}ms)"

echo "All deploy smoke checks passed."
