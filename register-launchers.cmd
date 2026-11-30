@echo off
setlocal DisableDelayedExpansion
set "TERMINAL2077_CHECKOUT=%~dp0"

"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$directory = Join-Path $env:LOCALAPPDATA 'Terminal2077\bin';" ^
  "$names = @('terminal2077.exe', 'cmd2077.exe');" ^
  "$sources = foreach ($name in $names) { if ($env:TERMINAL2077_BUILD_EXE) { $env:TERMINAL2077_BUILD_EXE } else { Join-Path $env:TERMINAL2077_CHECKOUT $name } };" ^
  "foreach ($source in $sources) { if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw ('Launcher file is missing: ' + $source) } };" ^
  "[IO.Directory]::CreateDirectory($directory) | Out-Null;" ^
  "for ($i = 0; $i -lt $names.Count; $i++) { Copy-Item -LiteralPath $sources[$i] -Destination (Join-Path $directory $names[$i]) -Force };" ^
  "$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment');" ^
  "try {" ^
  "    $path = $key.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames);" ^
  "    $entries = ($path -split ';') | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_.Trim().Trim([char]34)).TrimEnd('\') };" ^
  "    if ($entries -inotcontains $directory) {" ^
  "        $kind = if ($null -eq $path) { [Microsoft.Win32.RegistryValueKind]::ExpandString } else { $key.GetValueKind('Path') };" ^
  "        $updated = if ($path) { $path.TrimEnd(';') + ';' + $directory } else { $directory };" ^
  "        $key.SetValue('Path', $updated, $kind);" ^
  "    }" ^
  "} finally { $key.Dispose() };" ^
  "try {" ^
  "    $signature = '[System.Runtime.InteropServices.DllImport({0}user32.dll{0}, CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern System.IntPtr SendMessageTimeout(System.IntPtr window, uint message, System.UIntPtr wParam, string lParam, uint flags, uint timeout, out System.UIntPtr result);' -f [char]34;" ^
  "    Add-Type -Name EnvironmentNotification -Namespace Terminal2077 -MemberDefinition $signature;" ^
  "    $result = [UIntPtr]::Zero;" ^
  "    [Terminal2077.EnvironmentNotification]::SendMessageTimeout([IntPtr]0xffff, 0x001a, [UIntPtr]::Zero, 'Environment', 2, 1000, [ref]$result) | Out-Null;" ^
  "} catch { Write-Warning 'Sign out and back in if new terminals cannot find the launchers' };" ^
  "Write-Output ('Registered terminal2077 and cmd2077 in ' + $directory);" ^
  "Write-Output 'Open a fresh CMD or PowerShell window to use either command from any folder.';"

exit /b %errorlevel%
