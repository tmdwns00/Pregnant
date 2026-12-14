#!/usr/bin/env bash
# macOS / Linux: 30분마다 usage_widget.py run 을 실행하도록 crontab 에 등록한다.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PY="$(command -v python3)"
LINE="*/30 * * * * cd \"$DIR\" && PATH=\"$PATH\" \"$PY\" usage_widget.py run >> \"$DIR/out/cron.log\" 2>&1"
mkdir -p "$DIR/out"
( crontab -l 2>/dev/null | grep -v 'usage_widget.py run' ; echo "$LINE" ) | crontab -
echo "등록됨:"; crontab -l | grep usage_widget
