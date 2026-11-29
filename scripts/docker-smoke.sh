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

code="$(curl -s -o /tmp/hanachan-smoke-top.html -w '%{http_code}' "http://localhost:$PORT/")"
[ "$code" = "200" ] || fail "/ returned $code"
grep -q "非公式" /tmp/hanachan-smoke-top.html || fail "/ does not contain the unofficial notice"
pass "/ responds with the top page"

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
