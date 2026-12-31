param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$base = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')
$port = 41731
$url = "http://127.0.0.1:$port/index.html"
foreach ($file in @('index.html', 'serve.ps1', 'stop.ps1', 'figma-ae-plugin\manifest.json', 'figma-ae-plugin\code.js', 'figma-ae-plugin\ui.html', 'figma-ae-plugin\README.txt')) {
    if (!(Test-Path -LiteralPath (Join-Path $base $file) -PathType Leaf)) { throw '请先完整解压工具 ZIP，再运行 Start.bat。' }
}
# Run the same verified stop path on upgrade, including a previous copy whose temp file was lost.
& (Join-Path $base 'stop.ps1') -Quiet
$probe = [Net.Sockets.TcpClient]::new()
try {
    try { $probe.Connect('127.0.0.1', $port) } catch [Net.Sockets.SocketException] {}
    if ($probe.Connected) { throw "端口 $port 已被占用。请先停止其他文件夹启动的工作台或此端口上的程序。" }
} finally { $probe.Close() }
$serverFile = Join-Path $base 'serve.ps1'
$serverArgs = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$serverFile+'" -BaseDir "'+$base+'" -Port '+$port
$server = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList $serverArgs -PassThru -WindowStyle Hidden
try {
    $ready = $false
    for ($i=0; $i -lt 35; $i++) {
        Start-Sleep -Milliseconds 200
        if ($server.HasExited) { throw '本机工具服务器启动失败。' }
        try {
            $request = [Net.HttpWebRequest]::Create($url)
            $request.Proxy = $null
            $request.Timeout = 1200
            $response = $request.GetResponse()
            try {
                $ready = $response.StatusCode -eq 200 -and $response.Headers['X-Sanmao-Figma-Relay'] -ceq 'svg-v1'
            } finally { $response.Close() }
            if ($ready) { break }
        } catch {}
    }
    if (!$ready) { throw '未检测到新版画板下载服务。请完整解压后重新运行 Start.bat。' }
    if (!$NoBrowser) { Start-Process $url }
    Write-Host "Figma → AE 动画分层已就绪：$url"
    Write-Host '无需安装 Node 或 Python。仅在勾选记住时，令牌会加密保存在当前浏览器。'
    Write-Host '需要停止后台本机服务：双击 Stop.bat。'
} catch {
    if (!$server.HasExited) { $server.Kill() }
    throw
}
