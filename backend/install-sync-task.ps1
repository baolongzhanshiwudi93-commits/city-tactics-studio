# 每天北京时间 08:00 同步；已有任务只更新触发时间。
$ErrorActionPreference = 'Stop'
$name = 'City Tactics Studio - Football Data Sync'
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$worker = Join-Path $PSScriptRoot 'run-sync.ps1'
if (!(Test-Path $python) -or !(Test-Path $worker)) { throw 'Complete local setup first.' }
$powershell = (Get-Command powershell.exe).Source
$action = New-ScheduledTaskAction -Execute $powershell `
    -Argument "-WindowStyle Hidden -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$worker`"" `
    -WorkingDirectory $PSScriptRoot
$beijing = [TimeZoneInfo]::FindSystemTimeZoneById('China Standard Time')
$morning = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $beijing).Date.AddHours(8)
$first = [TimeZoneInfo]::ConvertTimeToUtc($morning, $beijing).ToLocalTime()
if ($first -le (Get-Date)) { $first = $first.AddDays(1) }
$trigger = New-ScheduledTaskTrigger -Daily -At $first
$description = 'City Tactics Studio: daily football data sync at 08:00 Beijing time.'
$existing = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
if ($existing) {
    if ($existing.Actions.WorkingDirectory -ne $PSScriptRoot) { throw 'Different task working directory.' }
    $existing.Triggers = @($trigger)
    $existing.Description = $description
    Set-ScheduledTask -InputObject $existing | Out-Null
    Write-Host "Updated: $name. Next scheduled run: $first"
    return
}
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) `
    -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 12) `
    -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger `
    -Principal $principal -Settings $settings -Description `
    $description | Out-Null
Start-ScheduledTask -TaskName $name
Write-Host "Started: $name. First scheduled run: $first"
