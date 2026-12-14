#!/usr/bin/env bash
# Claude 사용량 조회 권한(user:profile)이 있는 로그인으로 바꾼다.
# 1) 기존 토큰을 먼저 백업하고  2) setup-token 환경 변수를 빼고  3) claude auth login 을 실행한다.
set -euo pipefail
CFG="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
BK="$HOME/.claude-token-backup/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BK"; chmod 700 "$HOME/.claude-token-backup" "$BK"

[ -f "$CFG/.credentials.json" ] && cp -p "$CFG/.credentials.json" "$BK/credentials.json" && echo "백업: $BK/credentials.json"
if [ "$(uname)" = "Darwin" ]; then
  security find-generic-password -s "Claude Code-credentials" -w > "$BK/keychain.json" 2>/dev/null \
    && echo "백업: $BK/keychain.json (키체인)" || rm -f "$BK/keychain.json"
fi
if [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
  printf '%s\n' "$CLAUDE_CODE_OAUTH_TOKEN" > "$BK/CLAUDE_CODE_OAUTH_TOKEN.txt"
  echo "백업: $BK/CLAUDE_CODE_OAUTH_TOKEN.txt (setup-token)"
  echo "※ 셸 설정(~/.zshrc, ~/.bashrc 등)에서 CLAUDE_CODE_OAUTH_TOKEN 줄을 지워야 새 로그인이 쓰입니다."
fi
chmod 600 "$BK"/* 2>/dev/null || true

unset CLAUDE_CODE_OAUTH_TOKEN
claude auth login
echo "완료. 확인: python3 \"$(dirname "$0")/usage_widget.py\" debug"
