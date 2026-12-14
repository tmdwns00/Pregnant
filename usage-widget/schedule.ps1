# Windows: 30분마다 usage_widget.py run 을 실행하는 작업 스케줄러 작업을 만든다.
$dir = $PSScriptRoot
$py = (Get-Command pythonw -ErrorAction SilentlyContinue).Source
if (-not $py) { $py = (Get-Command python).Source }
$action = New-ScheduledTaskAction -Execute $py -Argument "`"$dir\usage_widget.py`" run" -WorkingDirectory $dir
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 30)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries
Register-ScheduledTask -TaskName "AI Usage Widget" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "작업 스케줄러에 'AI Usage Widget' 을 30분 간격으로 등록했습니다."
