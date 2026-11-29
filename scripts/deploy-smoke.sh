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

out="$(curl -s -o /tmp/hanachan-deploy-login.html -w '%{http_code} %{time_total}' --max-time 35 "$BASE/login")"
code="${out%% *}"
first_ms="$(awk -v t="${out##* }" 'BEGIN { printf "%d", t * 1000 }')"
[ "$code" = "200" ] || fail "GET /login returned $code (first request ${first_ms}ms)"
grep -q "非公式" /tmp/hanachan-deploy-login.html || fail "login page lacks the unofficial notice"
pass "GET /login over HTTPS (first request ${first_ms}ms; includes cold start if the function was idle)"

[ "$(curl -s --max-time 10 "$BASE/healthz")" = '{"status":"ok"}' ] || fail "/healthz did not return ok"
pass "GET /healthz"

loc="$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 10 "http://$HOST/")"
case "$loc" in "301 https://$HOST/"*|"308 https://$HOST/"*) pass "HTTP redirects to HTTPS" ;; *) fail "HTTP did not redirect to HTTPS ($loc)" ;; esac

loc="$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 10 -H 'accept: text/html' "$BASE/")"
[ "$loc" = "302 $BASE/login" ] || fail "GET / without a session did not redirect to /login ($loc)"
pass "guests are redirected from / to /login"

[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -H 'accept: application/json' "$BASE/")" = "401" ] || fail "GET / without a session did not return 401 for non-page requests"
pass "protected routes answer 401 to non-page requests"

[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$BASE/privacy")" = "200" ] || fail "/privacy is not public"
js="$(curl -s -o /dev/null -w '%{http_code} %{content_type}' --max-time 10 "$BASE/auth/assets/client.js")"
case "$js" in "200 application/javascript"*) pass "public pages and the client script are reachable" ;; *) fail "client script not served ($js)" ;; esac

body='{"email":"nobody@example.com","password":"Wrongpass123"}'
sha="$(printf '%s' "$body" | openssl dgst -sha256 -hex | awk '{print $NF}')"
res="$(curl -s -w '\n%{http_code}' --max-time 10 -X POST -H 'content-type: application/json' -H "origin: $BASE" -H "x-amz-content-sha256: $sha" --data "$body" "$BASE/auth/login")"
status="${res##*$'\n'}"
case "$status" in
  401) echo "$res" | grep -q invalid_credentials || fail "POST /auth/login returned 401 without invalid_credentials" ;;
  403) fail "POST with x-amz-content-sha256 returned 403 (OAC rejected it, or the Origin check failed)" ;;
  503) fail "POST /auth/login returned 503 (auth settings or Cognito unavailable; check the SSM parameter auth/config)" ;;
  *) fail "POST /auth/login returned $status (expected 401 from the app)" ;;
esac
pass "POST with x-amz-content-sha256 reaches the auth API"

total=0
for _ in 1 2 3 4 5; do
  t="$(curl -s -o /dev/null -w '%{time_total}' --max-time 10 "$BASE/login")"
  total=$(awk -v a="$total" -v b="$t" 'BEGIN { print a + b }')
done
avg_ms=$(awk -v t="$total" 'BEGIN { printf "%d", t / 5 * 1000 }')
[ "$avg_ms" -le "$LIMIT_MS" ] || fail "average warm response ${avg_ms}ms exceeds ${LIMIT_MS}ms"
pass "warm response time average ${avg_ms}ms (limit ${LIMIT_MS}ms)"

echo "All deploy smoke checks passed."
