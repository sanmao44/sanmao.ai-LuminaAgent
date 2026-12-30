param([switch]$Quiet)
$ErrorActionPreference = 'Stop'
$base = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')
$server = Join-Path $base 'serve.ps1'
# Match the complete launch arguments, never a cached PID or the owner of the TCP port (HTTP.sys).
$expected = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$server+'" -BaseDir "'+$base+'" -Port 41731'
$stopped = $false
foreach ($process in Get-CimInstance Win32_Process -Filter "Name='powershell.exe'") {
    if (!$process.CommandLine -or !$process.CommandLine.TrimEnd().EndsWith(' ' + $expected, [StringComparison]::OrdinalIgnoreCase)) { continue }
    $worker = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
    if ($worker -and $worker.ProcessName -eq 'powershell' -and [Math]::Abs(($worker.StartTime - $process.CreationDate).TotalMilliseconds) -lt 1) {
        $worker.Kill()
        $null = $worker.WaitForExit(3000)
        $stopped = $true
    }
}
if (!$Quiet) {
    if ($stopped) { Write-Host '已停止本文件夹的画板下载服务。' }
    else { Write-Host '没有找到本文件夹启动的服务。' }
}
