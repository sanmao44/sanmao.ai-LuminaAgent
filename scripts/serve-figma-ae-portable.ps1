param([Parameter(Mandatory=$true)][string]$BaseDir,[int]$Port=41731)
$ErrorActionPreference = 'Stop'
$base = [IO.Path]::GetFullPath($BaseDir).TrimEnd('\')
$index = Join-Path $base 'index.html'
if (-not (Test-Path -LiteralPath $index -PathType Leaf)) { throw '独立工具缺少 index.html。' }
$origin = "http://127.0.0.1:$Port"
$maxBytes = 48 * 1024 * 1024
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Test-AssetUrl([string]$Value) {
    if (!$Value -or $Value.Length -gt 8192 -or $Value -match '[\s\\#]' -or $Value -notmatch '^https://[a-z0-9.-]+(:443)?/') { return $false }
    $url = $null
    if (![Uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$url)) { return $false }
    if ($url.Scheme -ne 'https' -or $url.UserInfo -or !$url.IsDefaultPort -or $url.Fragment) { return $false }
    $domain = $url.DnsSafeHost
    if ($domain -match '^([a-z0-9-]+\.)+(figma|figmausercontent)\.com$') { return $true }
    $s3 = 's3([.-][a-z0-9-]+)?\.amazonaws\.com$'
    $bucket = 'figma-(alpha-api|beta-api|api)'
    if ($domain -match ('^' + $bucket + '\.' + $s3)) { return $true }
    return ($domain -match ('^' + $s3) -and $url.AbsolutePath -cmatch ('^/' + $bucket + '/'))
}

function Send-Asset($Context) {
    $req = $Context.Request
    $res = $Context.Response
    if ($req.Headers['Origin'] -cne $origin -or $req.Headers['X-Sanmao-Figma-Asset'] -cne 'svg' -or
        $req.Headers['X-Figma-Token'] -or $req.Headers['Authorization']) { $res.StatusCode = 403; return }
    if ($req.ContentLength64 -lt 1 -or $req.ContentLength64 -gt 8192) { $res.StatusCode = 400; return }
    $inputReader = [IO.StreamReader]::new($req.InputStream, [Text.Encoding]::UTF8)
    try { $value = $inputReader.ReadToEnd() } finally { $inputReader.Dispose() }
    if (!(Test-AssetUrl $value)) { $res.StatusCode = 400; return }
    # Use the user's Windows proxy, but never transfer browser cookies, headers or credentials.
    $reply = $null
    $sent = 0
    try {
        $current = [Uri]$value
        for ($hop = 0; $hop -lt 4; $hop++) {
            if (!(Test-AssetUrl $current.AbsoluteUri)) { throw 'Redirect target rejected' }
            $upstream = [Net.HttpWebRequest]::Create($current)
            $upstream.Method = 'GET'
            $upstream.AllowAutoRedirect = $false
            $upstream.Proxy = [Net.WebRequest]::GetSystemWebProxy()
            $upstream.Timeout = 45000
            $upstream.ReadWriteTimeout = 45000
            $upstream.AutomaticDecompression = [Net.DecompressionMethods]::GZip -bor [Net.DecompressionMethods]::Deflate
            try { $reply = $upstream.GetResponse() } catch [Net.WebException] {
                if ($_.Exception.Response) { $reply = $_.Exception.Response } else { throw }
            }
            $code = [int]$reply.StatusCode
            if ($code -ge 300 -and $code -lt 400) {
                $location = $reply.Headers['Location']
                $reply.Close(); $reply = $null; $upstream.Abort()
                if (!$location) { throw 'Redirect missing location' }
                $current = [Uri]::new($current, $location)
                continue
            }
            if ($code -ne 200) { $res.StatusCode = 502; return }
            $length = $reply.ContentLength
            if ($length -gt $maxBytes) { $res.StatusCode = 413; return }
            $res.ContentType = 'text/plain; charset=utf-8'
            if ($length -gt 0) { $res.ContentLength64 = $length } else { $res.SendChunked = $true }
            $stream = $reply.GetResponseStream()
            $buffer = New-Object byte[] 65536
            while (($count = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
                if (($sent + $count) -gt $maxBytes) { throw 'Size limit' }
                $res.OutputStream.Write($buffer, 0, $count)
                $sent += $count
            }
            if (!$sent -or ($length -gt 0 -and $sent -ne $length)) { throw 'Incomplete response' }
            break
        }
        if (!$sent) { throw 'Too many redirects' }
    } catch {
        if ($sent) { $res.Abort() } else { $res.ContentLength64 = 0; $res.StatusCode = 502 }
    } finally {
        if ($reply) { $reply.Close() }
        if ($upstream) { $upstream.Abort() }
    }
}

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("$origin/")
$listener.Start()
try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $res = $context.Response
        try {
            $page = $context.Request.Url.AbsolutePath
            $res.Headers['X-Sanmao-Figma-Relay'] = 'svg-v1'
            $res.Headers['Cache-Control'] = 'no-store'
            $res.Headers['X-Content-Type-Options'] = 'nosniff'
            $pluginNames = @{ '/figma-ae-plugin/manifest.json' = 'manifest.json'; '/figma-ae-plugin/code.js' = 'code.js'; '/figma-ae-plugin/ui.html' = 'ui.html'; '/figma-ae-plugin/README.txt' = 'README.txt' }
            if ($context.Request.HttpMethod -eq 'GET' -and $pluginNames.ContainsKey($page)) {
                $asset = Join-Path (Join-Path $base 'figma-ae-plugin') $pluginNames[$page]
                if (!(Test-Path -LiteralPath $asset -PathType Leaf)) { $res.StatusCode = 404; continue }
                $bytes = [IO.File]::ReadAllBytes($asset)
                $res.ContentType = switch ([IO.Path]::GetExtension($asset)) { '.json' { 'application/json; charset=utf-8' } '.js' { 'text/javascript; charset=utf-8' } '.html' { 'text/html; charset=utf-8' } default { 'text/plain; charset=utf-8' } }
                $res.ContentLength64 = $bytes.Length
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
            } elseif ($context.Request.HttpMethod -eq 'POST' -and $page -eq '/api/figma-psd/asset') {
                Send-Asset $context
            } elseif ($context.Request.HttpMethod -eq 'GET' -and $page -in @('/', '/index.html')) {
                $bytes = [IO.File]::ReadAllBytes($index)
                $res.ContentType = 'text/html; charset=utf-8'
                $res.ContentLength64 = $bytes.Length
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
            } else { $res.StatusCode = 404 }
        } catch { try { $res.StatusCode = 500 } catch {} }
        finally { try { $res.Close() } catch {} }
    }
} finally { if ($listener.IsListening) { $listener.Stop() }; $listener.Close() }
