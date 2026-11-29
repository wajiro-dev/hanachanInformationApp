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

docker run -d --name "$NAME" -p "$PORT:8080" -e APP_STAGE=dev -e CONNECTION_MODE=local "$IMAGE" >/dev/null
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
code="$(curl -s -o /tmp/hanachan-smoke-top.html -w '%{http_code}' -b "$JAR" -H 'accept: text/html' "$BASE/")"
[ "$code" = "200" ] || fail "/ with a session returned $code"
grep -q "非公式" /tmp/hanachan-smoke-top.html || fail "/ does not contain the unofficial notice"
grep -q "smoke@example.com" /tmp/hanachan-smoke-top.html || fail "/ does not show the signed-in email"
pass "sign up, confirm and top page with a session"
rm -f "$JAR"

docker logs "$NAME" 2>&1 | grep -q '"mode":"local"' || fail "logs do not show the connection mode"
pass "logs show the connection mode"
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
