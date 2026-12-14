# Claude 사용량 조회 권한(user:profile)이 있는 로그인으로 바꾼다 (Windows).
# 1) 기존 토큰을 먼저 백업하고  2) setup-token 환경 변수를 빼고  3) claude auth login 을 실행한다.
$ErrorActionPreference = "Stop"
$cfg = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME ".claude" }
$bk = Join-Path $HOME (".claude-token-backup\" + (Get-Date -Format "yyyyMMdd-HHmmss"))
New-Item -ItemType Directory -Force -Path $bk | Out-Null

$cred = Join-Path $cfg ".credentials.json"
if (Test-Path $cred) { Copy-Item $cred (Join-Path $bk "credentials.json"); Write-Host "백업: $bk\credentials.json" }

$tok = [Environment]::GetEnvironmentVariable("CLAUDE_CODE_OAUTH_TOKEN", "User")
if (-not $tok) { $tok = $env:CLAUDE_CODE_OAUTH_TOKEN }
if ($tok) {
  Set-Content -Path (Join-Path $bk "CLAUDE_CODE_OAUTH_TOKEN.txt") -Value $tok
  Write-Host "백업: $bk\CLAUDE_CODE_OAUTH_TOKEN.txt (setup-token)"
  [Environment]::SetEnvironmentVariable("CLAUDE_CODE_OAUTH_TOKEN", $null, "User")
  Write-Host "사용자 환경 변수 CLAUDE_CODE_OAUTH_TOKEN 을 지웠습니다 (백업에서 되돌릴 수 있음)."
}
Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue

# 백업 폴더는 본인만 읽게
icacls $bk /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null

claude auth login
Write-Host "완료. 확인: python $PSScriptRoot\usage_widget.py debug"
