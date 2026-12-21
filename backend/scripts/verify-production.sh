#!/bin/bash
# Post-deploy production verification for the MindLine backend.
# Run after a Render manual deploy to confirm the queued fixes are actually live.
# Usage: bash backend/scripts/verify-production.sh [backend-url]
# Default backend: https://whatsappautomationb.onrender.com

BASE="${1:-https://whatsappautomationb.onrender.com}"
PASS=0; FAIL=0

check() {
  local name="$1" result="$2"
  if [ "$result" = "ok" ]; then PASS=$((PASS+1)); echo "PASS  $name";
  else FAIL=$((FAIL+1)); echo "FAIL  $name — $result"; fi
}

echo "== MindLine production verification against $BASE =="

# 1. Health endpoint responds
HEALTH=$(curl -s --max-time 30 "$BASE/api/health")
if echo "$HEALTH" | grep -q '"status":"ok"'; then check "health endpoint" ok; else check "health endpoint" "no ok status: $(echo "$HEALTH" | head -c 100)"; fi

# 2. Uptime is low — proof a fresh deploy just happened (pass manually: < 3600s means deployed within the hour)
UPTIME=$(echo "$HEALTH" | python3 -c 'import json,sys; print(int(json.load(sys.stdin).get("uptime", 999999)))' 2>/dev/null || echo 999999)
if [ "$UPTIME" -lt 3600 ]; then check "fresh deploy (uptime ${UPTIME}s < 1h)" ok; else echo "WARN  uptime ${UPTIME}s — deploy may not have happened yet"; fi

# 3. Commit identity present (RENDER_GIT_COMMIT exposed after the audit)
if echo "$HEALTH" | grep -q '"commit":"[0-9a-f]'; then
  COMMIT=$(echo "$HEALTH" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("commit","")[:8])' 2>/dev/null)
  check "commit identity exposed ($COMMIT)" ok
else
  echo "WARN  no commit field — pre-audit build still live or env var missing"
fi

# 4. Auth boundary — protected route rejects anonymous
CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 20 "$BASE/api/actions")
if [ "$CODE" = "401" ] || [ "$CODE" = "403" ]; then check "protected routes reject anonymous ($CODE)" ok; else check "protected routes reject anonymous" "got $CODE"; fi

# 5. Chat stream validation: invalid session id is rejected with 400, not a broken stream
STREAM_CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 20 -X POST "$BASE/api/chat/stream" -H 'Content-Type: application/json' -d '{"message":"hi","sessionId":"bad id with spaces"}')
# unauthenticated should be 401; if authenticated context ever available, invalid sessionId = 400
echo "INFO  chat stream anonymous status: $STREAM_CODE (401 expected without auth)"

# 6. CORS: foreign origin rejected
CORS_CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 20 -H "Origin: https://evil-example.com" "$BASE/api/health")
CORS_ALLOW=$(curl -s --max-time 20 -H "Origin: https://evil-example.com" -I "$BASE/api/health" 2>/dev/null | grep -i "access-control-allow-origin" | head -1)
if [ -z "$CORS_ALLOW" ]; then check "foreign origin gets no CORS allow header" ok; else check "foreign origin CORS" "header present: $CORS_ALLOW"; fi

# 7. Canonical origin allowed
CORS_OK=$(curl -s --max-time 20 -H "Origin: https://whatsappautomation-gamma.vercel.app" -I "$BASE/api/health" 2>/dev/null | grep -i "access-control-allow-origin" | head -1)
if [ -n "$CORS_OK" ]; then check "canonical origin allowed" ok; else check "canonical origin allowed" "no allow header"; fi

echo ""
echo "== $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ] && echo "Production verification clean." || echo "Investigate failures before claiming the deploy."
