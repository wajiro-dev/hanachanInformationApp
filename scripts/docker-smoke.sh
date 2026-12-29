#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="hanachan-app:smoke"
NAME="hanachan-smoke-$$"
PORT="${SMOKE_PORT:-18090}"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fail() { echo "FAIL: $1" >&2; exit 1; }
pass() { echo "PASS: $1"; }

docker build -q -f "$ROOT/app/Dockerfile" -t "$IMAGE" "$ROOT" >/dev/null
pass "image builds"

docker run -d --name "$NAME" -p "$PORT:8080" -e APP_STAGE=dev -e CONNECTION_MODE=local -e CHAT_ENABLED=true "$IMAGE" >/dev/null
for _ in $(seq 1 30); do
  curl -fs "http://localhost:$PORT/healthz" >/dev/null 2>&1 && break
  sleep 1
done

[ "$(curl -s "http://localhost:$PORT/healthz")" = '{"status":"ok"}' ] || fail "/healthz did not return ok"
pass "/healthz responds"

BASE="http://localhost:$PORT"

out="$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H 'accept: text/html' "$BASE/")"
[ "$out" = "302 $BASE/login" ] || fail "/ without a session did not redirect to /login ($out)"
pass "/ redirects guests to the login page"

[ "$(curl -s -o /dev/null -w '%{http_code}' -H 'accept: application/json' "$BASE/")" = "401" ] || fail "/ without a session did not return 401 for non-page requests"
pass "protected routes answer 401 to non-page requests"

code="$(curl -s -o /tmp/hanachan-smoke-login.html -w '%{http_code}' "$BASE/login")"
[ "$code" = "200" ] || fail "/login returned $code"
grep -q "非公式" /tmp/hanachan-smoke-login.html || fail "/login does not contain the unofficial notice"
pass "/login responds with the unofficial notice"

post() { curl -s -X POST -H 'content-type: application/json' -H "origin: $BASE" "${@:2}" "$BASE$1"; }
JAR="$(mktemp)"
post /auth/signup --data '{"email":"smoke@example.com","password":"Abcdefgh12"}' | grep -q '"ok":true' || fail "sign up failed"
post /auth/confirm -c "$JAR" --data '{"email":"smoke@example.com","code":"000000","password":"Abcdefgh12"}' | grep -q '"next":"/"' || fail "confirm did not sign in"
# 初回ログイン直後は通知設定へ誘導されるため、先に通知設定の画面を一度開く
curl -s -o /dev/null -b "$JAR" -H 'accept: text/html' "$BASE/notifications?welcome=1"
code="$(curl -s -o /tmp/hanachan-smoke-top.html -w '%{http_code}' -b "$JAR" -H 'accept: text/html' "$BASE/news")"
[ "$code" = "200" ] || fail "/news with a session returned $code"
grep -q "非公式" /tmp/hanachan-smoke-top.html || fail "/news does not contain the unofficial notice"
grep -q "smoke@example.com" /tmp/hanachan-smoke-top.html || fail "/news does not show the signed-in email"
pass "sign up, confirm and first page (/ redirects to /news) with a session"

code="$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H 'accept: text/html' "$BASE/chat")"
[ "$code" = "302 $BASE/login" ] || fail "/chat without a session did not redirect to /login ($code)"
pass "/chat redirects guests to the login page"

code="$(curl -s -o /tmp/hanachan-smoke-chat.html -w '%{http_code}' -b "$JAR" -H 'accept: text/html' "$BASE/chat")"
[ "$code" = "200" ] || fail "/chat with a session returned $code"
grep -q "非公式" /tmp/hanachan-smoke-chat.html || fail "/chat does not contain the unofficial notice"
grep -q "<form" /tmp/hanachan-smoke-chat.html || fail "/chat does not show the question form while enabled"
pass "/chat responds with the form while enabled"

CHAT_BODY='{"question":"最新のニュースを教えて"}'
CHAT_SHA="$(printf '%s' "$CHAT_BODY" | openssl dgst -sha256 | awk '{print $NF}')"
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H "origin: $BASE" -H "x-amz-content-sha256: $CHAT_SHA" --data "$CHAT_BODY" "$BASE/chat/messages")"
[ "$code" = "401" ] || fail "/chat/messages without a session did not return 401 ($code)"
pass "/chat/messages answers 401 to guests"

curl -s -N -X POST -b "$JAR" -H 'content-type: application/json' -H "origin: $BASE" -H "x-amz-content-sha256: $CHAT_SHA" --data "$CHAT_BODY" -D /tmp/hanachan-smoke-chat.headers -o /tmp/hanachan-smoke-chat.ndjson "$BASE/chat/messages"
head -n 1 /tmp/hanachan-smoke-chat.headers | grep -q " 200" || fail "/chat/messages did not return 200"
grep -qi '^content-type: application/x-ndjson' /tmp/hanachan-smoke-chat.headers || fail "/chat/messages is not NDJSON"
[ "$(grep -c '"type":"delta"' /tmp/hanachan-smoke-chat.ndjson)" -ge 2 ] || fail "/chat/messages did not stream several delta events"
[ "$(grep -c '"type":"done"' /tmp/hanachan-smoke-chat.ndjson)" = "1" ] || fail "/chat/messages did not end with exactly one done event"
tail -n 1 /tmp/hanachan-smoke-chat.ndjson | grep -q '"type":"done".*"sources":\[{' || fail "the done event has no sources"
tail -n 1 /tmp/hanachan-smoke-chat.ndjson | grep -q '"dataAsOf":{"' || fail "the done event has no data-as-of"
pass "/chat/messages streams deltas and a done event with sources and data-as-of"
rm -f "$JAR"

docker logs "$NAME" 2>&1 | grep -q '"mode":"local"' || fail "logs do not show the connection mode"
pass "logs show the connection mode"
if docker logs "$NAME" 2>&1 | grep -q "最新のニュースを教えて"; then
  fail "the chat question appears in the logs"
fi
pass "chat questions are not logged"
cleanup

if out="$(docker run --rm "$IMAGE" 2>&1)"; then
  fail "container started without required settings"
fi
echo "$out" | grep -q "APP_STAGE" || fail "failure output does not name the missing settings"
pass "startup fails without required settings"

if docker run --rm --entrypoint sh "$IMAGE" -c 'find / -xdev \( -name ".env" -o -name ".env.*" \) -not -path "*/node_modules/*" 2>/dev/null | grep -q .'; then
  fail "an env file is present in the image"
fi
pass "no env file in the image"

echo "All docker smoke checks passed."
