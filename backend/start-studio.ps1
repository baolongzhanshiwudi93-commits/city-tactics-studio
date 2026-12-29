# 本机开发使用回环地址，允许自己创建账号。
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$env:CITY_ALLOW_SIGNUP = 'true'
& "$PSScriptRoot\.venv\Scripts\python.exe" manage.py runserver 127.0.0.1:8002 --noreload
