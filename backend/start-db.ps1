# 仅用于 Windows 本地开发：隔离数据目录，不安装服务，不读取系统 my.ini。
$ErrorActionPreference = 'Stop'
$server = (Get-Command mysqld.exe).Source
$localDir = Join-Path $env:LOCALAPPDATA 'CityTacticsStudio'
$data = Join-Path $localDir 'mysql'
$envFile = Join-Path $PSScriptRoot '.env'
$init = Join-Path $localDir 'bootstrap.sql'
$baseArgs = @('--no-defaults', "--datadir=`"$data`"", '--bind-address=127.0.0.1',
              '--port=13306', '--mysqlx=OFF', '--secure-file-priv=NULL', '--skip-name-resolve')

function New-Secret {
    $bytes = New-Object byte[] 40
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '')
}

$existing = Get-NetTCPConnection -State Listen -LocalPort 13306 -ErrorAction SilentlyContinue
if ($existing) {
    $running = Get-CimInstance Win32_Process -Filter "ProcessId=$($existing.OwningProcess)"
    if ($running.Name -eq 'mysqld.exe' -and $running.CommandLine.Contains($data) -and (Test-Path $envFile)) {
        Write-Host 'MySQL: 127.0.0.1:13306 (already running)'
        return
    }
    throw 'Port 13306 is in use. Check whether the local database is already running.'
}
if (!(Test-Path $data)) {
    if (Test-Path $envFile) { throw 'Existing .env detected. Configure your own MySQL instance or move .env first.' }
    New-Item -ItemType Directory -Force -Path $localDir | Out-Null
    $setup = Start-Process $server -ArgumentList ($baseArgs + '--initialize') -WindowStyle Hidden -PassThru -Wait
    if ($setup.ExitCode -ne 0) { throw "MySQL initialization failed. Check $data\*.err." }
    $password = New-Secret
    $config = Get-Content (Join-Path $PSScriptRoot '.env.example') -Encoding UTF8
    $config -replace '^DJANGO_SECRET_KEY=$', "DJANGO_SECRET_KEY=$(New-Secret)" `
            -replace '^MYSQL_PASSWORD=$', "MYSQL_PASSWORD=$password" |
        Set-Content $envFile -Encoding UTF8
    @(
        'CREATE DATABASE IF NOT EXISTS city_tactics CHARACTER SET utf8mb4;'
        "CREATE USER IF NOT EXISTS 'city_app'@'127.0.0.1' IDENTIFIED BY '$password';"
        "GRANT ALL ON city_tactics.* TO 'city_app'@'127.0.0.1';"
    ) | Set-Content $init -Encoding ASCII
}
if (!(Test-Path $envFile)) { throw 'Missing .env for the existing database.' }
if (Test-Path $init) { $baseArgs += "--init-file=`"$init`"" }
$db = Start-Process $server -ArgumentList $baseArgs -WindowStyle Hidden -PassThru
for ($i = 0; $i -lt 60; $i++) {
    if ($db.HasExited) { throw "MySQL failed to start. Check $data\*.err." }
    # Windows 下 MySQL 的监听进程可能是启动进程的子进程。
    $listener = Get-NetTCPConnection -State Listen -LocalPort 13306 -ErrorAction SilentlyContinue
    if ($listener) {
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
        if ($owner.ProcessId -ne $db.Id -and $owner.ParentProcessId -ne $db.Id) {
            throw 'Unexpected process on port 13306.'
        }
        if (Test-Path $init) { Remove-Item -LiteralPath $init }
        Write-Host "MySQL: 127.0.0.1:13306 (PID $($owner.ProcessId))"
        return
    }
    Start-Sleep -Milliseconds 500
}
throw 'MySQL startup timed out.'
