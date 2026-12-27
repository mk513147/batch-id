# Makes Windows run scripts/backup.mjs every day at 13:00, or soon after the computer is next on. Safe to run again.
$ErrorActionPreference = 'Stop'
# The backups hold email addresses and protected passwords: only for this user, administrators and Windows itself.
$folder = Join-Path $HOME 'Documents\Batch ID backups'
New-Item -ItemType Directory -Force $folder | Out-Null
icacls $folder /inheritance:r /grant:r "$($env:USERDOMAIN)\$($env:USERNAME):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'The backup folder could not be protected.' }

$node = (Get-Command node).Source
$script = Join-Path $PSScriptRoot 'backup.mjs'
# conhost --headless keeps a black window from opening every day.
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless `"$node`" `"$script`" --scheduled"
$trigger = New-ScheduledTaskTrigger -Daily -At '13:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2)
$task = @{
  TaskName    = 'Batch ID backup'
  Description = 'Copies the live Batch ID database to the Documents folder.'
  Action      = $action
  Trigger     = $trigger
  Settings    = $settings
  Force       = $true
}
Register-ScheduledTask @task | Out-Null
Write-Output 'A backup is now made every day at 13:00.'
