$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'launcher-common.ps1')
$dataDir = Resolve-SanmaoDataDir -Root $root
$networkModePath = Join-Path $dataDir 'network-mode.json'
$script:NetworkMode = 'local'
try {
  $savedNetworkMode = Get-Content -LiteralPath $networkModePath -Raw -ErrorAction Stop | ConvertFrom-Json
  if ($savedNetworkMode.mode -eq 'lan') { $script:NetworkMode = 'lan' }
} catch {}
$passwordPath = Join-Path $dataDir 'lan-password'
$startScript = Join-Path $PSScriptRoot 'start.ps1'
$launcherLogPath = Join-Path $dataDir 'logs\launcher.log'
$startStdoutPath = Join-Path $env:TEMP 'sanmao-ai-studio-launcher-start.out.log'
$startStderrPath = Join-Path $env:TEMP 'sanmao-ai-studio-launcher-start.err.log'
$script:FormsReady = $false
$script:StartingForm = $null
$script:StartingStatus = $null
$script:DesktopLauncherMutex = New-Object System.Threading.Mutex($false, 'SanmaoAIDesktopLauncher')
$script:DesktopLauncherMutexAcquired = $false
try {
  $script:DesktopLauncherMutexAcquired = $script:DesktopLauncherMutex.WaitOne(0)
} catch [System.Threading.AbandonedMutexException] {
  $script:DesktopLauncherMutexAcquired = $true
}
if (-not $script:DesktopLauncherMutexAcquired) { exit 0 }

function Get-SanmaoText([string]$base64) {
  return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($base64))
}

$ui = @{
  WindowTitle = Get-SanmaoText 'U0FOTUFPLkFJIOWQr+WKqA=='
  PasswordTitle = Get-SanmaoText '6K6+572u5bGA5Z+f572R566h55CG5ZGY5a+G56CB'
  PasswordDescription = Get-SanmaoText '5YW25LuW55S16ISR5bCG6YCa6L+H5bGA5Z+f572R6K6/6Zeu5ZCM5LiA5Liq5bel5L2c5Yy644CC6K+36K6+572u6Iez5bCRIDgg5L2N5a+G56CB77yM5a+G56CB5Y+q5L+d5a2Y5Zyo5pys5py65bm25LulIFdpbmRvd3Mg5Yqg5a+G5a+G5paH5L+d5a2Y44CC'
  PasswordLabel = Get-SanmaoText '566h55CG5ZGY5a+G56CB77ya'
  ConfirmLabel = Get-SanmaoText '56Gu6K6k5a+G56CB77ya'
  StartButton = Get-SanmaoText '5ZCv5Yqo5YWx5Lqr'
  CancelButton = Get-SanmaoText '5Y+W5raI'
  ShortPassword = Get-SanmaoText '566h55CG5ZGY5a+G56CB6Iez5bCR6ZyA6KaBIDgg5L2N44CC'
  InvalidPasswordTitle = Get-SanmaoText '5a+G56CB5LiN56ym5ZCI6KaB5rGC'
  PasswordMismatch = Get-SanmaoText '5Lik5qyh6L6T5YWl55qE5a+G56CB5LiN5LiA6Ie077yM6K+36YeN5paw56Gu6K6k44CC'
  PasswordMismatchTitle = Get-SanmaoText '5a+G56CB5LiN5LiA6Ie0'
  NoAddress = Get-SanmaoText '5pyq5qOA5rWL5Yiw56eB5pyJ5bGA5Z+f572RIElQdjQg5Zyw5Z2A77yM6K+356Gu6K6k5Li75py65bey6L+e5o6lIFdpRmkg5oiW572R57q/44CC'
  ReadyTitle = Get-SanmaoText '5bGA5Z+f572R5YWx5Lqr5bey5ZCv5Yqo'
  ReadyDescription = Get-SanmaoText '5YW25LuW55S16ISR6L+e5o6l5ZCM5LiAIFdpRmkg5oiW572R57q/572R57uc5ZCO77yM5omT5byA5LiL6Z2i55qE5Zyw5Z2A5Y2z5Y+v6K6/6Zeu44CC5Li75py66ZyA6KaB5L+d5oyBIFNBTk1BTy5BSSDov5DooYzvvIzov5vlhaXnlLvluIPlkI7ovpPlhaXnrqHnkIblkZjlr4bnoIHjgII='
  AddressLabel = Get-SanmaoText '5bGA5Z+f572R55S75biD5Zyw5Z2A77ya'
  CopyButton = Get-SanmaoText '5aSN5Yi25Zyw5Z2A'
  OpenButton = Get-SanmaoText '5omT5byA5pys5py655S75biD'
  CloseButton = Get-SanmaoText '5YWz6Zet5o+Q56S6'
  CopiedMessage = Get-SanmaoText '5bGA5Z+f572R5Zyw5Z2A5bey5aSN5Yi244CC'
  CopiedTitle = Get-SanmaoText '5aSN5Yi25oiQ5Yqf'
  ErrorTitle = Get-SanmaoText 'U0FOTUFPLkFJIOWQr+WKqOWksei0pQ=='
  LogStarted = Get-SanmaoText '5Zu+5b2i5ZCv5Yqo5YWl5Y+j5byA5aeL6L+Q6KGM44CC'
  LogPasswordSaved = Get-SanmaoText '5bey6YCa6L+H5Zu+5b2i5o+Q56S65L+d5a2Y5bGA5Z+f572R566h55CG5ZGY5a+G56CB5a+G5paH44CC'
  LogStarting = Get-SanmaoText '5q2j5Zyo5ZCv5YqoIFNBTk1BTy5BSSDmnI3liqHohJrmnKzjgII='
  StartFailed = Get-SanmaoText '5pyN5Yqh5ZCv5Yqo5aSx6LSl77yI6YCA5Ye65Luj56CBIHswfe+8ie+8jOivt+afpeeciyAuZGF0YVxcbG9nc1xcbGF1bmNoZXIubG9n44CC'
  ServerNotFound = Get-SanmaoText '5pyN5Yqh5bey6YCA5Ye677yM5L2G5rKh5pyJ5qOA5rWL5Yiw5bGA5Z+f572R5pyN5Yqh56uv5Y+j77yM6K+35p+l55yLIC5kYXRhXFxsb2dzXFxsYXVuY2hlci5sb2fjgII='
  LogReady = Get-SanmaoText 'U0FOTUFPLkFJIOacjeWKoeW3suWwsee7qu+8jOerr+WPo++8mnswfeOAgg=='
  LogFailed = Get-SanmaoText '5Zu+5b2i5ZCv5Yqo5YWl5Y+j5aSx6LSl77yaezB9'
  StartingTitle = Get-SanmaoText 'U0FOTUFPLkFJIOato+WcqOWQr+WKqA=='
  StartingPasswordDone = Get-SanmaoText '5a+G56CB5bey6K6+572u5oiQ5Yqf77yM5q2j5Zyo5ZCv5Yqo5bGA5Z+f572R5pyN5Yqh4oCm4oCm'
  StartingService = Get-SanmaoText '5q2j5Zyo5ZCv5YqoIFNBTk1BTy5BSSDmnI3liqHvvIzor7fnqI3lgJnigKbigKY='
  StartingReady = Get-SanmaoText '5pyN5Yqh5bey5bCx57uq77yM5q2j5Zyo5omT5byAIFNBTk1BTy5BSeKApuKApg=='
  StartingNote = Get-SanmaoText '6aaW5qyh5p6E5bu65Y+v6IO96ZyA6KaB5Yeg5YiG6ZKf77yM56qX5Y+j5Lya5pi+56S65b2T5YmN6Zi25q6177yM6K+35LiN6KaB6YeN5aSN54K55Ye75ZCv5Yqo5Zmo44CC'
}

function Write-SanmaoDesktopLauncherLog([string]$message) {
  try {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $launcherLogPath) | Out-Null
    Add-Content -LiteralPath $launcherLogPath -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff')] [DESKTOP-LAUNCHER] $message" -Encoding UTF8
  } catch {}
}

function Use-SanmaoWindowsPowerShellModules {
  $modulePaths = @(
    (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\Modules'),
    (Join-Path $env:ProgramFiles 'WindowsPowerShell\Modules'),
    (Join-Path $env:USERPROFILE 'Documents\WindowsPowerShell\Modules')
  ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
  if ($modulePaths.Count -gt 0) { $env:PSModulePath = $modulePaths -join ';' }
}

# Windows PowerShell 5.1 does not auto-load these assemblies. They must be
# loaded before the typed controls and color palette below are defined.
Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
Add-Type -AssemblyName System.Drawing -ErrorAction Stop

function Initialize-SanmaoLanForms {
  if ($script:FormsReady) { return }
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $script:FormsReady = $true
}

$script:LanColors = @{
  Window = [System.Drawing.Color]::FromArgb(246, 249, 252)
  Header = [System.Drawing.Color]::FromArgb(11, 28, 50)
  HeaderMuted = [System.Drawing.Color]::FromArgb(164, 190, 211)
  Accent = [System.Drawing.Color]::FromArgb(14, 165, 183)
  AccentHover = [System.Drawing.Color]::FromArgb(9, 133, 151)
  Success = [System.Drawing.Color]::FromArgb(24, 166, 105)
  SuccessHover = [System.Drawing.Color]::FromArgb(18, 135, 84)
  Ink = [System.Drawing.Color]::FromArgb(19, 37, 61)
  Muted = [System.Drawing.Color]::FromArgb(91, 111, 133)
  Border = [System.Drawing.Color]::FromArgb(210, 221, 232)
  Track = [System.Drawing.Color]::FromArgb(225, 235, 242)
}

function Set-SanmaoLanFormStyle([System.Windows.Forms.Form]$form, [int]$width, [int]$height) {
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.ShowIcon = $false
  $form.ShowInTaskbar = $true
  $form.BackColor = $script:LanColors.Window
  $form.Font = New-Object System.Drawing.Font('Segoe UI', 9)
  $form.ClientSize = New-Object System.Drawing.Size($width, $height)
}

function New-SanmaoLanHeader([int]$width, [string]$section, [string]$state, [System.Drawing.Color]$stateColor) {
  $header = New-Object System.Windows.Forms.Panel
  $header.Size = New-Object System.Drawing.Size($width, 76)
  $header.Dock = 'Top'
  $header.BackColor = $script:LanColors.Header

  $accentLine = New-Object System.Windows.Forms.Panel
  $accentLine.Dock = 'Bottom'
  $accentLine.Height = 3
  $accentLine.BackColor = $script:LanColors.Accent

  $brand = New-Object System.Windows.Forms.Label
  $brand.Text = 'SANMAO.AI'
  $brand.ForeColor = [System.Drawing.Color]::White
  $brand.Font = New-Object System.Drawing.Font('Segoe UI', 17, [System.Drawing.FontStyle]::Bold)
  $brand.AutoSize = $true
  $brand.Location = New-Object System.Drawing.Point(28, 12)

  $subtitle = New-Object System.Windows.Forms.Label
  $subtitle.Text = "LOCAL AI CREATIVE STUDIO  /  $section"
  $subtitle.ForeColor = $script:LanColors.HeaderMuted
  $subtitle.Font = New-Object System.Drawing.Font('Segoe UI', 8.5)
  $subtitle.AutoSize = $true
  $subtitle.Location = New-Object System.Drawing.Point(30, 48)

  $badge = New-Object System.Windows.Forms.Label
  $badge.Text = $state
  $badge.TextAlign = [System.Drawing.ContentAlignment]::MiddleCenter
  $badge.ForeColor = [System.Drawing.Color]::White
  $badge.BackColor = $stateColor
  $badge.Font = New-Object System.Drawing.Font('Segoe UI', 8, [System.Drawing.FontStyle]::Bold)
  $badge.Size = New-Object System.Drawing.Size(88, 25)
  $badge.Location = New-Object System.Drawing.Point(($width - 116), 25)

  $header.Controls.AddRange(@($accentLine, $brand, $subtitle, $badge))
  return $header
}

function Set-SanmaoLanButton([System.Windows.Forms.Button]$button, [bool]$primary) {
  $button.FlatStyle = 'Flat'
  $button.FlatAppearance.BorderSize = 0
  $button.UseVisualStyleBackColor = $false
  $button.Font = New-Object System.Drawing.Font('Segoe UI', 9, [System.Drawing.FontStyle]::Bold)
  $button.Cursor = [System.Windows.Forms.Cursors]::Hand
  if ($primary) {
    $button.BackColor = $script:LanColors.Accent
    $button.ForeColor = [System.Drawing.Color]::White
    $button.FlatAppearance.MouseOverBackColor = $script:LanColors.AccentHover
    $button.FlatAppearance.MouseDownBackColor = $script:LanColors.AccentHover
  } else {
    $button.BackColor = [System.Drawing.Color]::White
    $button.ForeColor = $script:LanColors.Ink
    $button.FlatAppearance.BorderSize = 1
    $button.FlatAppearance.BorderColor = $script:LanColors.Border
    $button.FlatAppearance.MouseOverBackColor = $script:LanColors.Track
    $button.FlatAppearance.MouseDownBackColor = $script:LanColors.Border
  }
}

function Set-SanmaoLanTextBox([System.Windows.Forms.TextBox]$box) {
  $box.BackColor = [System.Drawing.Color]::White
  $box.ForeColor = $script:LanColors.Ink
  $box.BorderStyle = 'FixedSingle'
  $box.Font = New-Object System.Drawing.Font('Segoe UI', 10)
}

function Test-SanmaoLanPasswordFile {
  if (-not (Test-Path -LiteralPath $passwordPath)) { return $false }

  try {
    Use-SanmaoWindowsPowerShellModules
    Import-Module Microsoft.PowerShell.Security -ErrorAction Stop
    $encrypted = (Get-Content -LiteralPath $passwordPath -Raw -ErrorAction Stop).Trim()
    if (-not $encrypted) { return $false }
    $secure = ConvertTo-SecureString -String $encrypted -ErrorAction Stop
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
      $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
      return -not [string]::IsNullOrWhiteSpace($password) -and $password.Length -ge 8
    } finally {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
  } catch {
    return $false
  }
}

function Save-SanmaoLanPassword([string]$password) {
  Use-SanmaoWindowsPowerShellModules
  Import-Module Microsoft.PowerShell.Security -ErrorAction Stop
  $secure = ConvertTo-SecureString -String $password -AsPlainText -Force
  $encrypted = ConvertFrom-SecureString -SecureString $secure
  $directory = Split-Path -Parent $passwordPath
  $temporaryPath = "$passwordPath.$PID.tmp"

  New-Item -ItemType Directory -Force -Path $directory | Out-Null
  try {
    Set-Content -LiteralPath $temporaryPath -Value $encrypted -Encoding ASCII
    Move-Item -LiteralPath $temporaryPath -Destination $passwordPath -Force
  } catch {
    Remove-Item -LiteralPath $temporaryPath -Force -ErrorAction SilentlyContinue
    throw
  }
}

function Show-SanmaoLanPasswordDialog {
  Initialize-SanmaoLanForms

  $form = New-Object System.Windows.Forms.Form
  $form.Text = $ui.WindowTitle
  Set-SanmaoLanFormStyle $form 560 360

  $header = New-SanmaoLanHeader 560 'SECURE ACCESS' 'SETUP' $script:LanColors.Accent

  $eyebrow = New-Object System.Windows.Forms.Label
  $eyebrow.Text = 'PRIVATE NETWORK ACCESS'
  $eyebrow.ForeColor = $script:LanColors.Accent
  $eyebrow.Font = New-Object System.Drawing.Font('Segoe UI', 8, [System.Drawing.FontStyle]::Bold)
  $eyebrow.AutoSize = $true
  $eyebrow.Location = New-Object System.Drawing.Point(30, 96)

  $title = New-Object System.Windows.Forms.Label
  $title.Text = $ui.PasswordTitle
  $title.ForeColor = $script:LanColors.Ink
  $title.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 15, [System.Drawing.FontStyle]::Bold)
  $title.AutoSize = $true
  $title.Location = New-Object System.Drawing.Point(30, 113)

  $description = New-Object System.Windows.Forms.Label
  $description.Text = $ui.PasswordDescription
  $description.ForeColor = $script:LanColors.Muted
  $description.AutoSize = $false
  $description.Size = New-Object System.Drawing.Size(500, 48)
  $description.Location = New-Object System.Drawing.Point(30, 145)

  $passwordLabel = New-Object System.Windows.Forms.Label
  $passwordLabel.Text = $ui.PasswordLabel
  $passwordLabel.ForeColor = $script:LanColors.Ink
  $passwordLabel.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9)
  $passwordLabel.AutoSize = $true
  $passwordLabel.Location = New-Object System.Drawing.Point(30, 214)

  $passwordBox = New-Object System.Windows.Forms.TextBox
  $passwordBox.UseSystemPasswordChar = $true
  $passwordBox.Size = New-Object System.Drawing.Size(390, 26)
  $passwordBox.Location = New-Object System.Drawing.Point(140, 208)
  Set-SanmaoLanTextBox $passwordBox

  $confirmLabel = New-Object System.Windows.Forms.Label
  $confirmLabel.Text = $ui.ConfirmLabel
  $confirmLabel.ForeColor = $script:LanColors.Ink
  $confirmLabel.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9)
  $confirmLabel.AutoSize = $true
  $confirmLabel.Location = New-Object System.Drawing.Point(30, 253)

  $confirmBox = New-Object System.Windows.Forms.TextBox
  $confirmBox.UseSystemPasswordChar = $true
  $confirmBox.Size = New-Object System.Drawing.Size(390, 26)
  $confirmBox.Location = New-Object System.Drawing.Point(140, 247)
  Set-SanmaoLanTextBox $confirmBox

  $startButton = New-Object System.Windows.Forms.Button
  $startButton.Text = $ui.StartButton
  $startButton.Size = New-Object System.Drawing.Size(120, 34)
  $startButton.Location = New-Object System.Drawing.Point(290, 304)
  $startButton.DialogResult = [System.Windows.Forms.DialogResult]::None
  Set-SanmaoLanButton $startButton $true

  $cancelButton = New-Object System.Windows.Forms.Button
  $cancelButton.Text = $ui.CancelButton
  $cancelButton.Size = New-Object System.Drawing.Size(100, 34)
  $cancelButton.Location = New-Object System.Drawing.Point(420, 304)
  $cancelButton.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
  Set-SanmaoLanButton $cancelButton $false

  $form.AcceptButton = $startButton
  $form.CancelButton = $cancelButton
  $form.Controls.AddRange(@(
    $header, $eyebrow, $title, $description, $passwordLabel, $passwordBox,
    $confirmLabel, $confirmBox, $startButton, $cancelButton
  ))

  $startButton.Add_Click({
    $first = $passwordBox.Text
    $second = $confirmBox.Text
    if ([string]::IsNullOrWhiteSpace($first) -or $first.Length -lt 8) {
      [System.Windows.Forms.MessageBox]::Show(
        $form,
        $ui.ShortPassword,
        $ui.InvalidPasswordTitle,
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Warning
      ) | Out-Null
      $passwordBox.Focus()
      return
    }
    if ($first -ne $second) {
      [System.Windows.Forms.MessageBox]::Show(
        $form,
        $ui.PasswordMismatch,
        $ui.PasswordMismatchTitle,
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Warning
      ) | Out-Null
      $confirmBox.Focus()
      return
    }

    $form.Tag = $first
    $form.DialogResult = [System.Windows.Forms.DialogResult]::OK
    $form.Close()
  })

  $passwordBox.Focus() | Out-Null
  $form.ShowDialog() | Out-Null
  $result = [string]$form.Tag
  $form.Dispose()
  return $result
}

function Get-SanmaoServerInfo([string]$Mode) {
  $ports = @()
  if ($env:SANMAO_PORT -match '^\d+$') {
    $configuredPort = [int]$env:SANMAO_PORT
    if ($configuredPort -ge 3210 -and $configuredPort -le 3220) { $configuredPort = 3210 }
    $ports += $configuredPort
  }
  try {
    $ports += @(Get-NetTCPConnection -State Listen -ErrorAction Stop |
      Where-Object { $_.LocalPort -eq 3210 } |
      Select-Object -ExpandProperty LocalPort)
  } catch {
    $ports += 3210
  }

  foreach ($port in @($ports | Sort-Object -Unique)) {
    $request = $null
    $response = $null
    $reader = $null
    try {
      $request = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$port/api/health")
      $request.Proxy = $null
      $request.Timeout = 2000
      $request.ReadWriteTimeout = 2000
      $response = $request.GetResponse()
      if ([int]$response.StatusCode -lt 200 -or [int]$response.StatusCode -ge 300) { continue }
      $reader = New-Object System.IO.StreamReader($response.GetResponseStream(), [System.Text.Encoding]::UTF8)
      $data = $reader.ReadToEnd() | ConvertFrom-Json
      $expectedVersion = ''
      $expectedBuildId = ''
      try {
        $package = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -ErrorAction Stop | ConvertFrom-Json
        $expectedVersion = [string]$package.version
        $expectedBuildId = (Get-Content -LiteralPath (Join-Path $root '.next\BUILD_ID') -Raw -ErrorAction Stop).Trim()
      } catch {}
      if ($data.service -eq 'sanmao-ai-studio' -and $data.networkMode -eq $Mode -and
          [string]$data.version -eq $expectedVersion -and [string]$data.buildId -eq $expectedBuildId) {
        return [pscustomobject]@{ Port = $port }
      }
    } catch {} finally {
      if ($reader) { $reader.Dispose() }
      if ($response) { $response.Close() }
    }
  }
  return $null
}

function Get-SanmaoLanAddresses {
  $values = @()
  try {
    if (Get-Command Get-NetIPAddress -ErrorAction SilentlyContinue) {
      $values = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | Select-Object -ExpandProperty IPAddress)
    }
  } catch {}
  if ($values.Count -eq 0) {
    try {
      $values = @([System.Net.Dns]::GetHostEntry([System.Net.Dns]::GetHostName()).AddressList |
        Where-Object { $_.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork } |
        ForEach-Object { $_.IPAddressToString })
    } catch {}
  }
  return @($values |
    Where-Object { $_ -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)' } |
    Sort-Object -Unique)
}

function Show-SanmaoLanAccessDialog([int]$port) {
  Initialize-SanmaoLanForms
  $addresses = @(Get-SanmaoLanAddresses)
  $urls = @($addresses | ForEach-Object { "http://$_`:$port/canvas" })
  $urlText = if ($urls.Count -gt 0) {
    $urls -join [Environment]::NewLine
  } else {
    $ui.NoAddress
  }

  $form = New-Object System.Windows.Forms.Form
  $form.Text = $ui.WindowTitle
  Set-SanmaoLanFormStyle $form 600 380

  $header = New-SanmaoLanHeader 600 'SECURE ACCESS' 'READY' $script:LanColors.Success

  $eyebrow = New-Object System.Windows.Forms.Label
  $eyebrow.Text = 'SHARE WITH YOUR LOCAL NETWORK'
  $eyebrow.ForeColor = $script:LanColors.Success
  $eyebrow.Font = New-Object System.Drawing.Font('Segoe UI', 8, [System.Drawing.FontStyle]::Bold)
  $eyebrow.AutoSize = $true
  $eyebrow.Location = New-Object System.Drawing.Point(30, 96)

  $title = New-Object System.Windows.Forms.Label
  $title.Text = $ui.ReadyTitle
  $title.ForeColor = $script:LanColors.Ink
  $title.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 15, [System.Drawing.FontStyle]::Bold)
  $title.AutoSize = $true
  $title.Location = New-Object System.Drawing.Point(30, 113)

  $description = New-Object System.Windows.Forms.Label
  $description.Text = $ui.ReadyDescription
  $description.ForeColor = $script:LanColors.Muted
  $description.AutoSize = $false
  $description.Size = New-Object System.Drawing.Size(540, 60)
  $description.Location = New-Object System.Drawing.Point(30, 145)

  $addressLabel = New-Object System.Windows.Forms.Label
  $addressLabel.Text = $ui.AddressLabel
  $addressLabel.ForeColor = $script:LanColors.Ink
  $addressLabel.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9, [System.Drawing.FontStyle]::Bold)
  $addressLabel.AutoSize = $true
  $addressLabel.Location = New-Object System.Drawing.Point(30, 216)

  $addressBox = New-Object System.Windows.Forms.TextBox
  $addressBox.Multiline = $true
  $addressBox.ReadOnly = $true
  $addressBox.ScrollBars = [System.Windows.Forms.ScrollBars]::Vertical
  $addressBox.Text = $urlText
  $addressBox.Size = New-Object System.Drawing.Size(540, 62)
  $addressBox.Location = New-Object System.Drawing.Point(30, 239)
  Set-SanmaoLanTextBox $addressBox

  $copyButton = New-Object System.Windows.Forms.Button
  $copyButton.Text = $ui.CopyButton
  $copyButton.Size = New-Object System.Drawing.Size(110, 34)
  $copyButton.Location = New-Object System.Drawing.Point(240, 326)
  $copyButton.Enabled = $urls.Count -gt 0
  Set-SanmaoLanButton $copyButton $false

  $openButton = New-Object System.Windows.Forms.Button
  $openButton.Text = $ui.OpenButton
  $openButton.Size = New-Object System.Drawing.Size(130, 34)
  $openButton.Location = New-Object System.Drawing.Point(360, 326)
  Set-SanmaoLanButton $openButton $true

  $closeButton = New-Object System.Windows.Forms.Button
  $closeButton.Text = $ui.CloseButton
  $closeButton.Size = New-Object System.Drawing.Size(100, 34)
  $closeButton.Location = New-Object System.Drawing.Point(500, 326)
  $closeButton.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
  Set-SanmaoLanButton $closeButton $false

  $form.CancelButton = $closeButton
  $form.Controls.AddRange(@(
    $header, $eyebrow, $title, $description, $addressLabel, $addressBox,
    $copyButton, $openButton, $closeButton
  ))

  $copyButton.Add_Click({
    [System.Windows.Forms.Clipboard]::SetText($urls -join [Environment]::NewLine)
    [System.Windows.Forms.MessageBox]::Show(
      $form,
      $ui.CopiedMessage,
      $ui.CopiedTitle,
      [System.Windows.Forms.MessageBoxButtons]::OK,
      [System.Windows.Forms.MessageBoxIcon]::Information
    ) | Out-Null
  })

  $openButton.Add_Click({ Start-Process "http://127.0.0.1:$port/canvas" })
  $form.ShowDialog() | Out-Null
  $form.Dispose()
}

function Show-SanmaoStartupForm([string]$message) {
  Initialize-SanmaoLanForms

  $form = New-Object System.Windows.Forms.Form
  $form.Text = $ui.WindowTitle
  Set-SanmaoLanFormStyle $form 560 260
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.ControlBox = $false

  $section = if ($script:NetworkMode -eq 'lan') { 'NETWORK SHARING' } else { 'LOCAL SERVICE' }
  $header = New-SanmaoLanHeader 560 $section 'STARTING' $script:LanColors.Accent

  $eyebrow = New-Object System.Windows.Forms.Label
  $eyebrow.Text = if ($script:NetworkMode -eq 'lan') { 'PRIVATE NETWORK ACCESS' } else { 'LOCAL AI WORKSPACE' }
  $eyebrow.ForeColor = $script:LanColors.Accent
  $eyebrow.Font = New-Object System.Drawing.Font('Segoe UI', 8, [System.Drawing.FontStyle]::Bold)
  $eyebrow.AutoSize = $true
  $eyebrow.Location = New-Object System.Drawing.Point(30, 96)

  $title = New-Object System.Windows.Forms.Label
  $title.Text = if ($script:NetworkMode -eq 'lan') { $ui.StartingTitle } else { '正在启动 SANMAO.AI' }
  $title.ForeColor = $script:LanColors.Ink
  $title.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 16, [System.Drawing.FontStyle]::Bold)
  $title.AutoSize = $true
  $title.Location = New-Object System.Drawing.Point(30, 113)

  $status = New-Object System.Windows.Forms.Label
  $status.Text = $message
  $status.ForeColor = $script:LanColors.Muted
  $status.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 10)
  $status.AutoSize = $false
  $status.Size = New-Object System.Drawing.Size(500, 28)
  $status.Location = New-Object System.Drawing.Point(30, 148)

  $progressTrack = New-Object System.Windows.Forms.Panel
  $progressTrack.BackColor = $script:LanColors.Track
  $progressTrack.Size = New-Object System.Drawing.Size(500, 10)
  $progressTrack.Location = New-Object System.Drawing.Point(30, 185)

  $progressFill = New-Object System.Windows.Forms.Panel
  $progressFill.BackColor = $script:LanColors.Accent
  $progressFill.Size = New-Object System.Drawing.Size(150, 10)
  $progressFill.Location = New-Object System.Drawing.Point(-150, 0)
  $progressTrack.Controls.Add($progressFill)

  $note = New-Object System.Windows.Forms.Label
  $note.Text = $ui.StartingNote
  $note.ForeColor = $script:LanColors.Muted
  $note.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 8.5)
  $note.AutoSize = $false
  $note.Size = New-Object System.Drawing.Size(500, 24)
  $note.Location = New-Object System.Drawing.Point(30, 211)

  $form.Controls.AddRange(@($header, $eyebrow, $title, $status, $progressTrack, $note))
  $script:StartingProgressTrack = $progressTrack
  $script:StartingProgressFill = $progressFill
  $script:StartingProgressOffset = -150
  $script:StartingProgressTimer = New-Object System.Windows.Forms.Timer
  $script:StartingProgressTimer.Interval = 18
  $script:StartingProgressTimer.Add_Tick({
    if (-not $script:StartingProgressFill -or -not $script:StartingProgressTrack) { return }
    $script:StartingProgressOffset += 7
    if ($script:StartingProgressOffset -gt $script:StartingProgressTrack.Width) {
      $script:StartingProgressOffset = -$script:StartingProgressFill.Width
    }
    $script:StartingProgressFill.Left = $script:StartingProgressOffset
  })
  $script:StartingProgressTimer.Start()
  $script:StartingForm = $form
  $script:StartingStatus = $status
  $form.Show()
  [System.Windows.Forms.Application]::DoEvents()
}

function Get-SanmaoStartupProgress([string]$fallback) {
  try {
    $lines = @(Get-Content -LiteralPath $startStdoutPath -Tail 60 -Encoding UTF8 -ErrorAction Stop |
      Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    for ($index = $lines.Count - 1; $index -ge 0; $index--) {
      $line = ([string]$lines[$index]).Trim()
      if ($line -match '^\s*==>\s*(.+)$') {
        $stage = $matches[1].Trim()
        switch -Regex ($stage) {
          '^检查并安装程序依赖$' { return '正在检查程序依赖……' }
          '^检查构建产物是否最新$' { return '正在检查构建状态……' }
          '^快速检查 TypeScript$' { return '正在检查 TypeScript……' }
          '^启动 SANMAO\.AI$' { return '正在启动服务进程……' }
          default { return $stage }
        }
      }
      if ($line -match 'Creating an optimized production build') { return '正在编译生产版本……' }
      if ($line -match 'Compiled successfully') { return '代码编译完成，正在检查类型……' }
      if ($line -match 'Running TypeScript') { return '正在进行生产类型检查……' }
      if ($line -match 'Finished TypeScript') { return '类型检查完成，正在准备页面数据……' }
      if ($line -match 'Collecting page data') { return '正在收集页面数据……' }
      if ($line -match 'Generating static pages using .+ \((\d+)/(\d+)\)') {
        return ('正在生成页面（{0}/{1}）……' -f $matches[1], $matches[2])
      }
      if ($line -match 'Finalizing page optimization') { return '正在整理页面产物……' }
      if ($line -match '正在等待 http://127\.0\.0\.1') { return '正在等待服务就绪……' }
      if ($line -match '构建完成') { return '构建完成，正在启动服务……' }
      if ($line -match '构建产物已是最新') { return '构建产物已就绪，正在启动服务……' }
    }
  } catch {}
  return $fallback
}

function Update-SanmaoStartupForm([string]$message) {
  if ($script:StartingStatus) { $script:StartingStatus.Text = $message }
  if ($message -eq $ui.StartingReady -and $script:StartingProgressTimer) {
    $script:StartingProgressTimer.Stop()
    if ($script:StartingProgressFill -and $script:StartingProgressTrack) {
      $script:StartingProgressFill.Left = 0
      $script:StartingProgressFill.Width = $script:StartingProgressTrack.Width
      $script:StartingProgressFill.BackColor = $script:LanColors.Success
    }
  }
  if ($script:StartingForm) { [System.Windows.Forms.Application]::DoEvents() }
}

function Close-SanmaoStartupForm {
  if ($script:StartingProgressTimer) {
    try { $script:StartingProgressTimer.Stop() } catch {}
    try { $script:StartingProgressTimer.Dispose() } catch {}
    $script:StartingProgressTimer = $null
  }
  if ($script:StartingForm) {
    try { $script:StartingForm.Close() } catch {}
    try { $script:StartingForm.Dispose() } catch {}
    $script:StartingForm = $null
    $script:StartingStatus = $null
  }
  $script:StartingProgressTrack = $null
  $script:StartingProgressFill = $null
}

function Show-SanmaoLanError([string]$message) {
  try {
    Initialize-SanmaoLanForms
    [System.Windows.Forms.MessageBox]::Show(
      $message,
      $ui.ErrorTitle,
      [System.Windows.Forms.MessageBoxButtons]::OK,
      [System.Windows.Forms.MessageBoxIcon]::Error
    ) | Out-Null
  } catch {
    Write-Error $message
  }
}

function Get-SanmaoStartFailureMessage([int]$exitCode) {
  $message = $ui.StartFailed -f $exitCode
  $details = @()
  foreach ($path in @($startStderrPath, $startStdoutPath)) {
    if (-not (Test-Path -LiteralPath $path)) { continue }
    try {
      $lines = @(Get-Content -LiteralPath $path -Tail 12 -ErrorAction Stop |
        Where-Object { -not [string]::IsNullOrWhiteSpace($_) } |
        ForEach-Object {
          $line = [string]$_
          $line = [regex]::Replace($line, '(?i)\b(Bearer\s+)[^\s,;]+', '$1[已隐藏]')
          $line = [regex]::Replace($line, '(?i)\b(api[_-]?key|token|password|secret|authorization|cookie)(\s*[:=]\s*)[^\s,;]+', '$1$2[已隐藏]')
          if ($line.Length -gt 500) { $line = $line.Substring(0, 500) + '…' }
          $line
        } | Select-Object -Last 8)
      if ($lines.Count -gt 0) {
        $details += ("{0}:{1}" -f (Split-Path -Leaf $path), ([Environment]::NewLine + ($lines -join [Environment]::NewLine)))
      }
    } catch {}
  }
  if ($details.Count -gt 0) {
    return $message + [Environment]::NewLine + [Environment]::NewLine + ($details -join ([Environment]::NewLine + [Environment]::NewLine))
  }
  return $message
}

try {
  Write-SanmaoDesktopLauncherLog $ui.LogStarted
  Use-SanmaoWindowsPowerShellModules
  $passwordResetRequested = $false
  if ($script:NetworkMode -eq 'lan') {
    $configured = $env:SANMAO_ADMIN_PASSWORD
    $hasConfiguredPassword = $configured -and $configured.Trim().Length -ge 8
    $passwordFileValid = Test-SanmaoLanPasswordFile
    Write-SanmaoDesktopLauncherLog "Password ciphertext file available: $passwordFileValid."
    if (-not $hasConfiguredPassword -and -not $passwordFileValid) {
      $password = Show-SanmaoLanPasswordDialog
      if ([string]::IsNullOrWhiteSpace($password)) { exit 0 }
      Save-SanmaoLanPassword $password
      $env:SANMAO_ADMIN_PASSWORD = $password
      $passwordResetRequested = $true
      Write-SanmaoDesktopLauncherLog $ui.LogPasswordSaved
    }
  }

  $startingMessage = if ($passwordResetRequested) { $ui.StartingPasswordDone } else { $ui.StartingService }
  Show-SanmaoStartupForm $startingMessage
  $modeArgument = if ($script:NetworkMode -eq 'lan') { '-Lan' } else { '-LocalMode' }
  $quotedStartScript = '"' + $startScript + '"'
  $startArguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $quotedStartScript, $modeArgument, '-FreeRelay', '-NonInteractive')
  if ($script:NetworkMode -eq 'lan') { $startArguments += '-PersistLanPassword' }
  if ($passwordResetRequested) { $startArguments += '-ForceRestart' }
  Write-SanmaoDesktopLauncherLog $ui.LogStarting
  Remove-Item -LiteralPath $startStdoutPath, $startStderrPath -Force -ErrorAction SilentlyContinue
  $startProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList $startArguments -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $startStdoutPath -RedirectStandardError $startStderrPath -PassThru

  # start.ps1 launches the long-running Next process and may stay alive briefly.
  # Poll health independently so the progress window closes as soon as the app is usable.
  $startDeadline = [DateTime]::UtcNow.AddMinutes(45)
  $server = $null
  while (-not $server -and [DateTime]::UtcNow -lt $startDeadline) {
    Start-Sleep -Milliseconds 250
    $server = Get-SanmaoServerInfo $script:NetworkMode
    if ($server) { break }
    $startProcess.Refresh()
    if ($startProcess.HasExited) {
      if ($startProcess.ExitCode -ne 0) {
        throw (Get-SanmaoStartFailureMessage $startProcess.ExitCode)
      }
      break
    }
    Update-SanmaoStartupForm (Get-SanmaoStartupProgress $ui.StartingService)
  }

  if (-not $server) {
    $startProcess.Refresh()
    if ($startProcess.HasExited -and $startProcess.ExitCode -ne 0) {
      throw (Get-SanmaoStartFailureMessage $startProcess.ExitCode)
    }
    throw $ui.ServerNotFound
  }

  Update-SanmaoStartupForm $ui.StartingReady
  if ($script:NetworkMode -eq 'lan') {
    $openUrl = "http://127.0.0.1:$($server.Port)/canvas"
    Write-SanmaoDesktopLauncherLog "Opened LAN canvas: $openUrl."
  } else {
    $openUrl = "http://127.0.0.1:$($server.Port)"
    Write-SanmaoDesktopLauncherLog "Opened local app: $openUrl."
  }
  Start-Process $openUrl | Out-Null
  Write-SanmaoDesktopLauncherLog ($ui.LogReady -f $server.Port)
  Close-SanmaoStartupForm
  if ($script:NetworkMode -eq 'lan') { Show-SanmaoLanAccessDialog $server.Port }
  exit 0
} catch {
  Close-SanmaoStartupForm
  $message = $_.Exception.Message
  Write-SanmaoDesktopLauncherLog ($ui.LogFailed -f $message)
  Show-SanmaoLanError $message
  exit 1
} finally {
  if ($script:DesktopLauncherMutexAcquired -and $script:DesktopLauncherMutex) {
    try { $script:DesktopLauncherMutex.ReleaseMutex() } catch {}
    try { $script:DesktopLauncherMutex.Dispose() } catch {}
  }
}
