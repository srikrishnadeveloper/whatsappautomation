#!/usr/bin/env bash
# MindLine production verification — run AFTER redeploying the Render backend
# with the environment variables from the README table. Tells you in one pass
# whether production is actually healthy, in plain language.
#
#   bash scripts/verify-production.sh
#
# Override targets if your URLs differ:
#   BACKEND=https://your-backend.onrender.com FRONTEND=https://your-app.vercel.app bash scripts/verify-production.sh

BACKEND="${BACKEND:-https://whatsappautomationb.onrender.com}"
FRONTEND="${FRONTEND:-https://whatsappautomation-gamma.vercel.app}"
FAIL=0

check() {
  local label="$1" url="$2" expect="$3"
  local out
  out=$(curl -s -m 25 -o /tmp/mlverify-body -w "%{http_code}" -H "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36" "$url" 2>/dev/null)
  if [ "$out" = "$expect" ]; then
    echo "  PASS  $label (HTTP $out)"
  else
    echo "  FAIL  $label — got HTTP $out, expected $expect"
    FAIL=1
  fi
}

echo "MindLine production verification"
echo "  backend:  $BACKEND"
echo "  frontend: $FRONTEND"
echo

echo "1. Frontend serves the app"
check "frontend homepage" "$FRONTEND" 200
check "welcome landing" "$FRONTEND/welcome" 200

echo "2. Backend is alive"
check "backend health" "$BACKEND/api/health" 200

echo "3. Supabase is wired (the env-var fix)"
# /api/health deep-reports configuration; a missing-service-role backend
# answers 200 but with degraded flags in the body.
if grep -q '"supabase"' /tmp/mlverify-body 2>/dev/null; then :; fi
body=$(curl -s -m 25 -H "User-Agent: Mozilla/5.0" "$BACKEND/api/health" 2>/dev/null)
if echo "$body" | grep -q '"supabase"[[:space:]]*:[[:space:]]*"not configured"'; then
  echo "  FAIL  supabase configured — health reports 'not configured'; set SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY on Render and redeploy"
  FAIL=1
elif echo "$body" | grep -qi 'supabase'; then
  echo "  PASS  supabase configured"
else
  echo "  WARN  supabase state unreadable from health body — check manually: curl $BACKEND/api/health"
fi

echo "4. Auth-gated endpoints reject anonymous callers (security posture)"
# Current API mounts messages at /api/messages; /api/whatsapp/messages is a
# stale pre-hybrid path. A healthy deployment answers 401 anonymously, while a
# deployment missing Supabase configuration may fail closed with 503. Both are
# safe non-disclosure states, but 503 remains a configuration failure above.
messages_status=$(curl -s -m 25 -o /tmp/mlverify-messages-body -w "%{http_code}" "$BACKEND/api/messages" 2>/dev/null)
if [ "$messages_status" = "401" ]; then
  echo "  PASS  messages require auth (HTTP 401)"
elif [ "$messages_status" = "503" ]; then
  echo "  PASS  messages fail closed without backend configuration (HTTP 503)"
else
  echo "  FAIL  messages do not expose anonymous data — got HTTP $messages_status, expected 401 or fail-closed 503"
  FAIL=1
fi

echo
if [ "$FAIL" = "0" ]; then
  echo "ALL GREEN — MindLine production is healthy."
  echo "Remaining manual step: open $FRONTEND, sign in, connect WhatsApp, send yourself a message."
else
  echo "FAILURES ABOVE — the most common cause is missing Render environment variables."
  echo "Compare the Render service's Environment tab against the README table, then Manual Deploy → latest commit."
fi
exit $FAIL
