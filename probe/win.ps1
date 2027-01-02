$ErrorActionPreference = "Continue"
$w = "$env:RUNNER_TEMP\w"; mkdir $w | Out-Null; cd $w
$r = "https://github.com/tarik02-org/loft/releases/download"

function Secs($b) { [math]::Round((Measure-Command $b).TotalSeconds,1) }
auditpol /set /subcategory:"Process Creation" /success:enable | Out-Null
reg add HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System\Audit /v ProcessCreationIncludeCmdLine_Enabled /t REG_DWORD /d 1 /f | Out-Null
function Decoys { foreach ($d in "$env:LOCALAPPDATA\Loft Server\bin","$env:USERPROFILE\.loft\bin") { mkdir $d -Force | Out-Null; if (!(Test-Path "$d\loft.exe")) { Copy-Item "$env:SystemRoot\System32\PING.EXE" "$d\loft.exe" }; if (!(Get-CimInstance Win32_Process | ? ExecutablePath -eq "$d\loft.exe")) { Start-Process "$d\loft.exe" -ArgumentList "-t","127.0.0.1" -WindowStyle Hidden } } }
function Show($t) { "-- $t"; Get-CimInstance Win32_Process | ? { $_.Name -ieq "loft.exe" } | % { "   $($_.ProcessId) $($_.ExecutablePath) $(if ($_.CommandLine -match '--type=(\S+)') { $Matches[1] })" } }
function Commands($from) { Get-WinEvent -FilterHashtable @{LogName='Security';Id=4688;StartTime=$from} -EA SilentlyContinue | Sort TimeCreated | % { $x=[xml]$_.ToXml(); $c=($x.Event.EventData.Data | ? Name -eq CommandLine).'#text'; $p=($x.Event.EventData.Data | ? Name -eq ParentProcessName).'#text'; if ($c -match 'taskkill|tasklist|powershell|uninstall|Un_') { "   $($_.TimeCreated.ToString('ss.fff')) [$(Split-Path $p -Leaf)] $c" } } }
foreach ($v in "77ce6f0","b705b3d") { node -e "fetch('$r/v0.1.0-nightly.20270102.$v/loft-desktop-windows-x64-setup.exe').then(r=>r.arrayBuffer()).then(b=>require('fs').writeFileSync('$v.exe',Buffer.from(b)))" }
Copy-Item "$env:GITHUB_WORKSPACE\release\loft-desktop-windows-x64-setup.exe" new.exe
Get-Content "$env:GITHUB_WORKSPACE\release\*.json"
$loft = "$env:LOCALAPPDATA\Programs\@loftdesktop\Loft.exe"
function Version { (Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" | ? DisplayName -like "Loft*").DisplayVersion }
function Go($name, $exe, $arguments, $runs) {
  "== $name"; Decoys; if ($runs) { Start-Process $loft; Start-Sleep 10 } else { Get-Process | ? Path -eq $loft | Stop-Process -Force; Start-Sleep 3 }
  Show "before"; $t = Get-Date
  $p = Start-Process ".\$exe.exe" -ArgumentList $arguments -PassThru; $s = Measure-Command { $p.WaitForExit() }
  "took $([math]::Round($s.TotalSeconds,1)) s, exit $($p.ExitCode), version $(Version)"; Start-Sleep 4; Show "after"; Commands $t
}
"PSModulePath of pwsh: $env:PSModulePath"
Go "first install" "77ce6f0" "/S" $false
$env:PSModulePath = [Environment]::GetEnvironmentVariable("PSModulePath","Machine")
"PSModulePath of everybody: $env:PSModulePath"
Go "old to old, as from the Explorer, app runs" "b705b3d" "--updated","/S" $true
Go "old to new" "new" "--updated","/S","--force-run" $false
Go "new to new" "new" "--updated","/S" $false
Go "new to new, by hand, app runs" "new" "/S" $true
"-- an update that the app does not make room for"
Go "new to new, updated, app stays open" "new" "--updated","/S" $true
"-- and one that it does, after 5 s"
Get-Process | ? Path -eq $loft | Stop-Process -Force; Start-Sleep 2; Start-Process $loft; Start-Sleep 8
Start-Job { param($l) Start-Sleep 5; Get-Process | ? Path -eq $l | Stop-Process -Force } -ArgumentList $loft | Out-Null
$t = Get-Date; $p = Start-Process ".\new.exe" -ArgumentList "--updated","/S","--force-run" -PassThru; $p.WaitForExit(); "took $(((Get-Date)-$t).TotalSeconds) s, exit $($p.ExitCode)"; Start-Sleep 4; Show "after"
"== uninstall, app runs"
Start-Process "$env:LOCALAPPDATA\Programs\@loftdesktop\Uninstall Loft.exe" -ArgumentList "/S"; Start-Sleep 20; Show "after"; Test-Path $loft
