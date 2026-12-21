# 注册工作日 16:00 的资金流自动更新计划任务（当前用户即可，无需管理员）
$root = Split-Path -Parent $PSScriptRoot
$ps1 = Join-Path $PSScriptRoot 'run-publish-fundflow.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $ps1 + '"')
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At '16:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -Hidden
Register-ScheduledTask -TaskName 'CCStockFundflow' -Action $action -Trigger $trigger -Settings $settings -Description '每个交易日16:00拉取概念/行业资金流并发布到 stock-app' -Force | Out-Null
$t = Get-ScheduledTask -TaskName 'CCStockFundflow'
$i = Get-ScheduledTaskInfo -TaskName 'CCStockFundflow'
Write-Host "计划任务已注册: $($t.TaskName) 状态=$($t.State) 下次运行=$($i.NextRunTime)"
