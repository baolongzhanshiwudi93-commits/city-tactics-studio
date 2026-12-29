# 计划任务入口：启动独立本机 MySQL，按到期状态同步，输出写入忽略的本地日志。
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$logDir = Join-Path $env:LOCALAPPDATA 'CityTacticsStudio'
$log = Join-Path $logDir 'football-sync.log'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
if (!(Test-Path -LiteralPath "$root\.env")) { throw 'Missing project .env' }
if ((Test-Path $log) -and (Get-Item $log).Length -gt 2MB) {
    Move-Item -LiteralPath $log -Destination "$log.1" -Force
}
try {
    Add-Content $log -Value (Get-Date -Format s) -Encoding UTF8
    & "$root\start-db.ps1" | Out-Null
    $env:PYTHONUTF8 = '1'
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $ErrorActionPreference = 'Continue'
    & "$root\.venv\Scripts\python.exe" "$root\manage.py" sync_football --due 2>&1 |
        Out-File $log -Encoding UTF8 -Append
    exit $LASTEXITCODE
} catch {
    Add-Content $log -Value "Worker failed: $($_.Exception.GetType().Name)" -Encoding UTF8
    exit 1
}
