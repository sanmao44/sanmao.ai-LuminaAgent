$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$script:LanBrandMarkPath = Join-Path $root 'public\brand-mark.png'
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
$operationLockPath = Join-Path $dataDir 'update-staging\update.lock'
$runtimeRestartStatusPath = Join-Path $dataDir 'runtime-restart\status.json'
$script:StartingProgressStartedAt = $null
$script:StartingBuildStartedAt = $null
$script:StartingBuildStartPercent = 0
$script:StartingPercentLabel = $null
$script:StartingTimeLabel = $null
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
  StartingNote = '进度条按启动阶段更新，构建阶段进度为估算；预计剩余时间仅供参考。首次构建可能需要几分钟，请勿重复点击启动器。'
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
  Window = [System.Drawing.Color]::FromArgb(244, 245, 248)
  Header = [System.Drawing.Color]::FromArgb(255, 255, 255)
  HeaderMuted = [System.Drawing.Color]::FromArgb(85, 91, 105)
  Accent = [System.Drawing.Color]::FromArgb(99, 87, 232)
  AccentHover = [System.Drawing.Color]::FromArgb(78, 67, 199)
  Success = [System.Drawing.Color]::FromArgb(28, 122, 88)
  SuccessHover = [System.Drawing.Color]::FromArgb(23, 106, 77)
  Ink = [System.Drawing.Color]::FromArgb(23, 24, 33)
  Muted = [System.Drawing.Color]::FromArgb(139, 146, 162)
  Border = [System.Drawing.Color]::FromArgb(227, 229, 236)
  Track = [System.Drawing.Color]::FromArgb(238, 239, 245)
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

function New-SanmaoLanRoundedPath([single]$x, [single]$y, [single]$width, [single]$height, [single]$radius) {
  if ($width -le 0 -or $height -le 0 -or $radius -le 0) { return $null }
  $diameter = [Math]::Min($radius * 2, [Math]::Min($width, $height))
  if ($diameter -le 1) { return $null }

  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc($x, $y, $diameter, $diameter, 180, 90)
  $path.AddArc(($x + $width - $diameter), $y, $diameter, $diameter, 270, 90)
  $path.AddArc(($x + $width - $diameter), ($y + $height - $diameter), $diameter, $diameter, 0, 90)
  $path.AddArc($x, ($y + $height - $diameter), $diameter, $diameter, 90, 90)
  $path.CloseFigure()
  return $path
}

function Draw-SanmaoLanRoundedFill(
  [System.Drawing.Graphics]$graphics,
  [single]$x,
  [single]$y,
  [single]$width,
  [single]$height,
  [single]$radius,
  [System.Drawing.Color]$color
) {
  $path = New-SanmaoLanRoundedPath $x $y $width $height $radius
  if (-not $path) { return }
  $brush = New-Object System.Drawing.SolidBrush($color)
  try {
    $graphics.FillPath($brush, $path)
  } finally {
    $brush.Dispose()
    $path.Dispose()
  }
}

function Add-SanmaoLanRoundedPaint(
  [System.Windows.Forms.Panel]$control,
  [System.Drawing.Color]$paintColor,
  [int]$radius,
  [System.Drawing.Color]$borderColor = [System.Drawing.Color]::Transparent
) {
  $handler = {
    param($sender, $eventArgs)
    $graphics = $eventArgs.Graphics
    $previousSmoothingMode = $graphics.SmoothingMode
    $previousPixelOffsetMode = $graphics.PixelOffsetMode
    try {
      $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
      $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $currentColor = $paintColor
      if ($sender.Tag -and $sender.Tag.PSObject.Properties['IsDisabled']) {
        if ($sender.Tag.IsDisabled) {
          $currentColor = $sender.Tag.DisabledColor
        } elseif ($sender.Tag.IsPressed) {
          $currentColor = $sender.Tag.PressedColor
        } elseif ($sender.Tag.IsHovered) {
          $currentColor = $sender.Tag.HoverColor
        }
      }
      Draw-SanmaoLanRoundedFill $graphics 0 0 $sender.ClientSize.Width $sender.ClientSize.Height $radius $currentColor
      if ($borderColor.A -gt 0) {
        $outline = New-SanmaoLanRoundedPath 0.5 0.5 ($sender.ClientSize.Width - 1) ($sender.ClientSize.Height - 1) $radius
        if ($outline) {
          $pen = New-Object System.Drawing.Pen($borderColor, 1)
          try {
            $graphics.DrawPath($pen, $outline)
          } finally {
            $pen.Dispose()
            $outline.Dispose()
          }
        }
      }
    } finally {
      $graphics.SmoothingMode = $previousSmoothingMode
      $graphics.PixelOffsetMode = $previousPixelOffsetMode
    }
  }.GetNewClosure()
  $control.Add_Paint($handler)
}

function New-SanmaoLanRoundedImage([string]$path, [int]$width, [int]$height, [int]$radius) {
  $sourceImage = $null
  $bitmap = $null
  $mask = $null
  $sourceGraphics = $null
  $maskGraphics = $null
  $maskPath = $null
  $maskBrush = $null
  try {
    $sourceImage = [System.Drawing.Image]::FromFile($path)
    $bitmap = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $sourceGraphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $sourceGraphics.Clear([System.Drawing.Color]::Transparent)
    $sourceGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $sourceGraphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $sourceGraphics.DrawImage($sourceImage, (New-Object System.Drawing.Rectangle(0, 0, $width, $height)))

    $mask = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $maskGraphics = [System.Drawing.Graphics]::FromImage($mask)
    $maskGraphics.Clear([System.Drawing.Color]::Transparent)
    $maskGraphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $maskGraphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $maskPath = New-SanmaoLanRoundedPath 0 0 $width $height $radius
    $maskBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $maskGraphics.FillPath($maskBrush, $maskPath)

    for ($pixelY = 0; $pixelY -lt $height; $pixelY++) {
      for ($pixelX = 0; $pixelX -lt $width; $pixelX++) {
        $pixel = $bitmap.GetPixel($pixelX, $pixelY)
        $maskAlpha = $mask.GetPixel($pixelX, $pixelY).A
        $alpha = [int][Math]::Round($pixel.A * $maskAlpha / 255.0)
        $bitmap.SetPixel($pixelX, $pixelY, [System.Drawing.Color]::FromArgb($alpha, $pixel.R, $pixel.G, $pixel.B))
      }
    }

    $roundedBitmap = $bitmap
    $bitmap = $null
    return $roundedBitmap
  } finally {
    if ($maskBrush) { $maskBrush.Dispose() }
    if ($maskPath) { $maskPath.Dispose() }
    if ($maskGraphics) { $maskGraphics.Dispose() }
    if ($mask) { $mask.Dispose() }
    if ($sourceGraphics) { $sourceGraphics.Dispose() }
    if ($sourceImage) { $sourceImage.Dispose() }
    if ($bitmap) { $bitmap.Dispose() }
  }
}

function New-SanmaoLanHeader([int]$width, [string]$section, [string]$state, [System.Drawing.Color]$stateColor) {
  $header = New-Object System.Windows.Forms.Panel
  $header.Size = New-Object System.Drawing.Size($width, 76)
  $header.Dock = 'Top'
  $header.BackColor = $script:LanColors.Header

  $accentLine = New-Object System.Windows.Forms.Panel
  $accentLine.Dock = 'Bottom'
  $accentLine.Height = 3
  $accentLine.BackColor = $script:LanColors.Header

  $brandMark = New-Object System.Windows.Forms.PictureBox
  $brandMark.BackColor = $script:LanColors.Header
  $brandMark.SizeMode = [System.Windows.Forms.PictureBoxSizeMode]::Zoom
  $brandMark.Size = New-Object System.Drawing.Size(34, 34)
  $brandMark.Location = New-Object System.Drawing.Point(28, 21)
  $brandX = 28
  $subtitleX = 30
  if (Test-Path -LiteralPath $script:LanBrandMarkPath -PathType Leaf) {
    try {
      $brandMark.Image = New-SanmaoLanRoundedImage $script:LanBrandMarkPath 34 34 8
      $brandX = 74
      $subtitleX = 76
      $brandMark.Add_Disposed({
        param($sender, $eventArgs)
        if ($sender.Image) {
          $sender.Image.Dispose()
          $sender.Image = $null
        }
      })
    } catch {
      $brandMark.Visible = $false
    }
  } else {
    $brandMark.Visible = $false
  }

  $brand = New-Object System.Windows.Forms.Label
  $brand.Text = 'SANMAO.AI'
  $brand.ForeColor = $script:LanColors.Ink
  $brand.Font = New-Object System.Drawing.Font('Segoe UI', 17, [System.Drawing.FontStyle]::Bold)
  $brand.AutoSize = $true
  $brand.Location = New-Object System.Drawing.Point($brandX, 9)

  $subtitle = New-Object System.Windows.Forms.Label
  $subtitle.Text = "LOCAL AI CREATIVE STUDIO  /  $section"
  $subtitle.ForeColor = $script:LanColors.HeaderMuted
  $subtitle.Font = New-Object System.Drawing.Font('Segoe UI', 8.5)
  $subtitle.AutoSize = $true
  $subtitle.Location = New-Object System.Drawing.Point($subtitleX, 48)

  $badge = New-Object System.Windows.Forms.Panel
  $badge.BackColor = $script:LanColors.Header
  $badge.Size = New-Object System.Drawing.Size(88, 25)
  $badge.Location = New-Object System.Drawing.Point(($width - 116), 25)
  $badge.AccessibleName = $state

  $badgeText = New-Object System.Windows.Forms.Label
  $badgeText.Text = $state
  $badgeText.TextAlign = [System.Drawing.ContentAlignment]::MiddleCenter
  $badgeText.ForeColor = [System.Drawing.Color]::White
  $badgeText.BackColor = [System.Drawing.Color]::Transparent
  $badgeText.Font = New-Object System.Drawing.Font('Segoe UI', 8, [System.Drawing.FontStyle]::Bold)
  $badgeText.Dock = 'Fill'
  $badge.Controls.Add($badgeText)

  $header.Controls.AddRange(@($accentLine, $brandMark, $brand, $subtitle, $badge))
  Add-SanmaoLanRoundedPaint $accentLine $script:LanColors.Accent 1
  Add-SanmaoLanRoundedPaint $badge $stateColor 12
  return $header
}

function Set-SanmaoLanButton([System.Windows.Forms.Button]$button, [bool]$primary) {
  $button.FlatStyle = 'Flat'
  $button.FlatAppearance.BorderSize = 0
  $button.UseVisualStyleBackColor = $false
  $button.FlatAppearance.MouseOverBackColor = [System.Drawing.Color]::Transparent
  $button.FlatAppearance.MouseDownBackColor = [System.Drawing.Color]::Transparent
  $button.BackColor = [System.Drawing.Color]::Transparent
  $button.Font = New-Object System.Drawing.Font('Segoe UI', 9, [System.Drawing.FontStyle]::Bold)
  $button.Cursor = [System.Windows.Forms.Cursors]::Hand

  if ($primary) {
    $normalColor = $script:LanColors.Accent
    $hoverColor = $script:LanColors.AccentHover
    $pressedColor = $script:LanColors.AccentHover
    $button.ForeColor = [System.Drawing.Color]::White
  } else {
    $normalColor = [System.Drawing.Color]::White
    $hoverColor = $script:LanColors.Track
    $pressedColor = $script:LanColors.Border
    $button.ForeColor = $script:LanColors.Ink
  }

  $buttonSurface = New-Object System.Windows.Forms.Panel
  $buttonSurface.Location = $button.Location
  $buttonSurface.Size = $button.Size
  $buttonSurface.BackColor = $script:LanColors.Window
  $buttonSurface.AccessibleName = $button.Text
  $buttonSurface.AccessibleRole = [System.Windows.Forms.AccessibleRole]::PushButton
  $buttonSurface.Tag = [pscustomobject]@{
    HoverColor = $hoverColor
    PressedColor = $pressedColor
    DisabledColor = $script:LanColors.Track
    IsHovered = $false
    IsPressed = $false
    IsDisabled = -not $button.Enabled
  }
  Add-SanmaoLanRoundedPaint $buttonSurface $normalColor 12

  $button.Location = New-Object System.Drawing.Point(0, 0)
  $button.Dock = 'Fill'
  $buttonSurface.Controls.Add($button)
  $button.Add_MouseEnter({
    $buttonSurface.Tag.IsHovered = $true
    $buttonSurface.Invalidate()
  }.GetNewClosure())
  $button.Add_MouseLeave({
    $buttonSurface.Tag.IsHovered = $false
    $buttonSurface.Tag.IsPressed = $false
    $buttonSurface.Invalidate()
  }.GetNewClosure())
  $button.Add_MouseDown({
    param($sender, $eventArgs)
    if ($eventArgs.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
      $buttonSurface.Tag.IsPressed = $true
      $buttonSurface.Invalidate()
    }
  }.GetNewClosure())
  $button.Add_MouseUp({
    $buttonSurface.Tag.IsPressed = $false
    $buttonSurface.Invalidate()
  }.GetNewClosure())
  $button.Add_EnabledChanged({
    $buttonSurface.Tag.IsDisabled = -not $button.Enabled
    $buttonSurface.Invalidate()
  }.GetNewClosure())
  return $buttonSurface
}

function Set-SanmaoLanTextBox([System.Windows.Forms.TextBox]$box) {
  $box.BackColor = [System.Drawing.Color]::White
  $box.ForeColor = $script:LanColors.Ink
  $box.BorderStyle = 'None'
  $box.Font = New-Object System.Drawing.Font('Segoe UI', 10)

  $boxSurface = New-Object System.Windows.Forms.Panel
  $boxSurface.Location = $box.Location
  $boxSurface.Size = $box.Size
  $boxSurface.BackColor = $script:LanColors.Window
  $box.Location = New-Object System.Drawing.Point(4, 3)
  $box.Size = New-Object System.Drawing.Size(
    [Math]::Max(1, $boxSurface.Width - 8),
    [Math]::Max(1, $boxSurface.Height - 6)
  )
  $boxSurface.Controls.Add($box)
  Add-SanmaoLanRoundedPaint $boxSurface ([System.Drawing.Color]::White) 12 $script:LanColors.Border
  return $boxSurface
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
  $passwordBoxSurface = Set-SanmaoLanTextBox $passwordBox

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
  $confirmBoxSurface = Set-SanmaoLanTextBox $confirmBox

  $startButton = New-Object System.Windows.Forms.Button
  $startButton.Text = $ui.StartButton
  $startButton.Size = New-Object System.Drawing.Size(120, 34)
  $startButton.Location = New-Object System.Drawing.Point(290, 304)
  $startButton.DialogResult = [System.Windows.Forms.DialogResult]::None
  $startButtonSurface = Set-SanmaoLanButton $startButton $true

  $cancelButton = New-Object System.Windows.Forms.Button
  $cancelButton.Text = $ui.CancelButton
  $cancelButton.Size = New-Object System.Drawing.Size(100, 34)
  $cancelButton.Location = New-Object System.Drawing.Point(420, 304)
  $cancelButton.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
  $cancelButtonSurface = Set-SanmaoLanButton $cancelButton $false

  $form.AcceptButton = $startButton
  $form.CancelButton = $cancelButton
  $form.Controls.AddRange(@(
    $header, $eyebrow, $title, $description, $passwordLabel, $passwordBoxSurface,
    $confirmLabel, $confirmBoxSurface, $startButtonSurface, $cancelButtonSurface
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
  $addressBoxSurface = Set-SanmaoLanTextBox $addressBox

  $copyButton = New-Object System.Windows.Forms.Button
  $copyButton.Text = $ui.CopyButton
  $copyButton.Size = New-Object System.Drawing.Size(110, 34)
  $copyButton.Location = New-Object System.Drawing.Point(210, 326)
  $copyButton.Enabled = $urls.Count -gt 0
  $copyButtonSurface = Set-SanmaoLanButton $copyButton $false

  $openButton = New-Object System.Windows.Forms.Button
  $openButton.Text = $ui.OpenButton
  $openButton.Size = New-Object System.Drawing.Size(130, 34)
  $openButton.Location = New-Object System.Drawing.Point(330, 326)
  $openButtonSurface = Set-SanmaoLanButton $openButton $true

  $closeButton = New-Object System.Windows.Forms.Button
  $closeButton.Text = $ui.CloseButton
  $closeButton.Size = New-Object System.Drawing.Size(100, 34)
  $closeButton.Location = New-Object System.Drawing.Point(470, 326)
  $closeButton.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
  $closeButtonSurface = Set-SanmaoLanButton $closeButton $false

  $form.CancelButton = $closeButton
  $form.Controls.AddRange(@(
    $header, $eyebrow, $title, $description, $addressLabel, $addressBoxSurface,
    $copyButtonSurface, $openButtonSurface, $closeButtonSurface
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
  $secondaryTextColor = [System.Drawing.Color]::FromArgb(101, 111, 128)

  $form = New-Object System.Windows.Forms.Form
  $form.Text = $ui.WindowTitle
  Set-SanmaoLanFormStyle $form 620 390
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.ControlBox = $false

  $section = if ($script:NetworkMode -eq 'lan') { 'NETWORK SHARING' } else { 'LOCAL SERVICE' }
  $header = New-SanmaoLanHeader 620 $section 'STARTING' $script:LanColors.Accent

  $eyebrow = New-Object System.Windows.Forms.Label
  $eyebrow.Text = if ($script:NetworkMode -eq 'lan') { 'PRIVATE NETWORK ACCESS' } else { 'LOCAL AI WORKSPACE' }
  $eyebrow.ForeColor = $script:LanColors.Accent
  $eyebrow.Font = New-Object System.Drawing.Font('Segoe UI', 8, [System.Drawing.FontStyle]::Bold)
  $eyebrow.AutoSize = $true
  $eyebrow.Location = New-Object System.Drawing.Point(30, 99)

  $title = New-Object System.Windows.Forms.Label
  $title.Text = if ($script:NetworkMode -eq 'lan') { $ui.StartingTitle } else { '正在启动 SANMAO.AI' }
  $title.ForeColor = $script:LanColors.Ink
  $title.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 17, [System.Drawing.FontStyle]::Bold)
  $title.AutoSize = $true
  $title.Location = New-Object System.Drawing.Point(30, 117)

  $status = New-Object System.Windows.Forms.Label
  $status.Text = $message
  $status.ForeColor = $secondaryTextColor
  $status.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9.5)
  $status.AutoSize = $false
  $status.Size = New-Object System.Drawing.Size(560, 26)
  $status.Location = New-Object System.Drawing.Point(30, 155)

  $progressCard = New-Object System.Windows.Forms.Panel
  $progressCard.Size = New-Object System.Drawing.Size(568, 124)
  $progressCard.Location = New-Object System.Drawing.Point(26, 193)
  $progressCard.BackColor = $script:LanColors.Header
  Add-SanmaoLanRoundedPaint $progressCard $script:LanColors.Header 13 $script:LanColors.Border

  $progressCaption = New-Object System.Windows.Forms.Label
  $progressCaption.Text = 'STARTUP PROGRESS'
  $progressCaption.ForeColor = $script:LanColors.Accent
  $progressCaption.Font = New-Object System.Drawing.Font('Segoe UI', 8, [System.Drawing.FontStyle]::Bold)
  $progressCaption.AutoSize = $true
  $progressCaption.Location = New-Object System.Drawing.Point(20, 13)

  $percent = New-Object System.Windows.Forms.Label
  $percent.Text = '0%'
  $percent.ForeColor = $script:LanColors.Ink
  $percent.Font = New-Object System.Drawing.Font('Segoe UI', 30, [System.Drawing.FontStyle]::Bold)
  $percent.AutoSize = $false
  $percent.Size = New-Object System.Drawing.Size(116, 48)
  $percent.Location = New-Object System.Drawing.Point(20, 29)
  $percent.TextAlign = [System.Drawing.ContentAlignment]::MiddleLeft

  $time = New-Object System.Windows.Forms.Label
  $time.Text = '已用 0 秒  ·  剩余时间估算中'
  $time.ForeColor = $secondaryTextColor
  $time.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 8.5)
  $time.AutoSize = $false
  $time.Size = New-Object System.Drawing.Size(405, 44)
  $time.Location = New-Object System.Drawing.Point(142, 31)
  $time.TextAlign = [System.Drawing.ContentAlignment]::MiddleLeft

  $progressTrack = New-Object System.Windows.Forms.Panel
  $progressTrack.BackColor = $script:LanColors.Header
  $progressTrack.Size = New-Object System.Drawing.Size(528, 12)
  $progressTrack.Location = New-Object System.Drawing.Point(20, 91)
  $progressTrack.Tag = [pscustomobject]@{
    Percent = 0
    FillColor = $script:LanColors.Accent
  }
  $trackColor = $script:LanColors.Track
  $progressTrack.Add_Paint({
    param($sender, $eventArgs)
    $graphics = $eventArgs.Graphics
    $previousSmoothingMode = $graphics.SmoothingMode
    $previousPixelOffsetMode = $graphics.PixelOffsetMode
    try {
      $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
      $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $width = $sender.ClientSize.Width
      $height = $sender.ClientSize.Height
      Draw-SanmaoLanRoundedFill $graphics 0 0 $width $height 7 $trackColor
      $state = $sender.Tag
      $percent = [Math]::Max(0, [Math]::Min(100, [int]$state.Percent))
      $fillWidth = [int][Math]::Round($width * $percent / 100)
      if ($fillWidth -gt 0) {
        Draw-SanmaoLanRoundedFill $graphics 0 0 $fillWidth $height 7 $state.FillColor
      }
    } finally {
      $graphics.SmoothingMode = $previousSmoothingMode
      $graphics.PixelOffsetMode = $previousPixelOffsetMode
    }
  }.GetNewClosure())

  $note = New-Object System.Windows.Forms.Label
  $note.Text = $ui.StartingNote
  $note.ForeColor = $secondaryTextColor
  $note.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 8.5)
  $note.AutoSize = $false
  $note.Size = New-Object System.Drawing.Size(560, 38)
  $note.Location = New-Object System.Drawing.Point(30, 335)

  $progressCard.Controls.AddRange(@($progressCaption, $percent, $time, $progressTrack))
  $form.Controls.AddRange(@($header, $eyebrow, $title, $status, $progressCard, $note))
  $script:StartingProgressTrack = $progressTrack

  $script:StartingPercentLabel = $percent
  $script:StartingTimeLabel = $time
  $script:StartingProgressStartedAt = [DateTime]::UtcNow
  $script:StartingBuildStartedAt = $null
  $script:StartingBuildStartPercent = 0
  $script:StartingForm = $form
  $script:StartingStatus = $status
  $form.Show()
  [System.Windows.Forms.Application]::DoEvents()
}

function Get-SanmaoStartupProgress([string]$fallback) {
  try {
    $text = Read-SanmaoLauncherTextFile -Path $startStdoutPath
    $lines = @($text -split '\r?\n' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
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

function Get-SanmaoStartupProgressPercent {
  try {
    $text = Read-SanmaoLauncherTextFile -Path $startStdoutPath
    $lines = @($text -split '\r?\n' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    for ($index = $lines.Count - 1; $index -ge 0; $index--) {
      if ([string]$lines[$index] -match '^\s*SANMAO_PROGRESS\|(\d{1,3})\|') {
        return [Math]::Max(0, [Math]::Min(100, [int]$matches[1]))
      }
    }
  } catch {}
  return 0
}

function Format-SanmaoStartupDuration([TimeSpan]$duration) {
  $seconds = [Math]::Max(0, [int][Math]::Ceiling($duration.TotalSeconds))
  $hours = [int][Math]::Floor($seconds / 3600)
  $minutes = [int][Math]::Floor(($seconds % 3600) / 60)
  $remainingSeconds = $seconds % 60
  if ($hours -gt 0) { return ('{0}小时{1:00}分' -f $hours, $minutes) }
  if ($minutes -gt 0) { return ('{0}分{1:00}秒' -f $minutes, $remainingSeconds) }
  return ('{0}秒' -f $remainingSeconds)
}

function Update-SanmaoStartupForm([string]$message, [int]$percent = 0) {
  $percent = [Math]::Max(0, [Math]::Min(100, $percent))
  if ($script:StartingStatus) { $script:StartingStatus.Text = $message }
  if ($script:StartingPercentLabel) { $script:StartingPercentLabel.Text = "$percent%" }
  if ($script:StartingProgressTrack) {
    $script:StartingProgressTrack.Tag.Percent = $percent
    if ($percent -ge 100) {
      $script:StartingProgressTrack.Tag.FillColor = $script:LanColors.Success
    } else {
      $script:StartingProgressTrack.Tag.FillColor = $script:LanColors.Accent
    }
    $script:StartingProgressTrack.Invalidate()
  }
  if ($script:StartingTimeLabel -and $script:StartingProgressStartedAt) {
    $now = [DateTime]::UtcNow
    $elapsed = $now - $script:StartingProgressStartedAt
    $elapsedText = Format-SanmaoStartupDuration $elapsed
    $remainingText = '剩余时间估算中'
    if ($percent -ge 56 -and $percent -lt 100) {
      if (-not $script:StartingBuildStartedAt) {
        $script:StartingBuildStartedAt = $now
        $script:StartingBuildStartPercent = $percent
      }
      $progressDelta = $percent - $script:StartingBuildStartPercent
      $buildElapsedSeconds = ($now - $script:StartingBuildStartedAt).TotalSeconds
      if ($progressDelta -gt 0 -and $buildElapsedSeconds -gt 0) {
        $percentPerSecond = $progressDelta / $buildElapsedSeconds
        $estimatedSeconds = [Math]::Min(7200, [Math]::Max(0, (100 - $percent) / $percentPerSecond))
        $remainingText = '预计剩余约 ' + (Format-SanmaoStartupDuration ([TimeSpan]::FromSeconds($estimatedSeconds))) + '（阶段估算）'
      } else {
        $remainingText = '构建阶段进行中，正在估算剩余时间'
      }
    } elseif ($percent -ge 92 -and $percent -lt 100) {
      $remainingText = '服务启动阶段，预计还需几十秒'
    }
    if ($percent -ge 100) { $remainingText = '启动完成' }
    $script:StartingTimeLabel.Text = "已用 $elapsedText  ·  $remainingText"
  }

  if ($script:StartingForm) { [System.Windows.Forms.Application]::DoEvents() }
}

function Close-SanmaoStartupForm {
  if ($script:StartingForm) {
    try { $script:StartingForm.Close() } catch {}
    try { $script:StartingForm.Dispose() } catch {}
    $script:StartingForm = $null
    $script:StartingStatus = $null
  }
  $script:StartingProgressTrack = $null

  $script:StartingPercentLabel = $null
  $script:StartingTimeLabel = $null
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

function Get-SanmaoStartProcessOutput {
  $parts = @()
  foreach ($logPath in @($startStderrPath, $startStdoutPath)) {
    try {
      $text = Read-SanmaoLauncherTextFile -Path $logPath
      if (-not [string]::IsNullOrWhiteSpace($text)) { $parts += $text }
    } catch {}
  }
  return ($parts -join [Environment]::NewLine)
}

function Protect-SanmaoStartLogLine([string]$line) {
  $line = [regex]::Replace($line, '(?i)\b(Bearer\s+)[^\s,;]+', '$1[已隐藏]')
  $line = [regex]::Replace($line, '(?i)\b(api[_-]?key|token|password|secret|authorization|cookie)(\s*[:=]\s*)[^\s,;]+', '$1$2[已隐藏]')
  if ($line.Length -gt 500) { $line = $line.Substring(0, 500) + '…' }
  return $line
}

function Get-SanmaoStartFailureMessage([int]$exitCode, [string]$processOutput = '') {
  if ([string]::IsNullOrWhiteSpace($processOutput)) { $processOutput = Get-SanmaoStartProcessOutput }
  $failureReason = Get-SanmaoLauncherFailureReason $processOutput
  if ($failureReason) { $failureReason = Protect-SanmaoStartLogLine $failureReason }

  if ($failureReason) {
    $message = '启动失败：' + $failureReason
  } elseif ($exitCode -eq 0) {
    $message = $ui.ServerNotFound
  } else {
    $message = $ui.StartFailed -f $exitCode
  }

  $details = @()
  foreach ($logPath in @($startStderrPath, $startStdoutPath)) {
    if (-not (Test-Path -LiteralPath $logPath)) { continue }
    try {
      $decoded = Read-SanmaoLauncherTextFile -Path $logPath
      $lines = @($decoded -split '\r?\n' |
        Where-Object { -not [string]::IsNullOrWhiteSpace($_) } |
        ForEach-Object { Protect-SanmaoStartLogLine ([string]$_) } |
        Select-Object -Last 8)
      if ($lines.Count -gt 0) {
        $details += ("{0}:{1}" -f (Split-Path -Leaf $logPath), ([Environment]::NewLine + ($lines -join [Environment]::NewLine)))
      }
    } catch {}
  }
  if ($details.Count -gt 0) {
    return $message + [Environment]::NewLine + [Environment]::NewLine + ($details -join ([Environment]::NewLine + [Environment]::NewLine))
  }
  return $message
}

function Sync-SanmaoNetworkModePreference {
  try {
    $saved = Get-Content -LiteralPath $networkModePath -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json
    if ([string]$saved.mode -in @('local', 'lan')) { $script:NetworkMode = [string]$saved.mode }
  } catch {}
}
function Wait-SanmaoRuntimeOperation([datetime]$deadline) {
  $inactivePolls = 0
  while ([DateTime]::UtcNow -lt $deadline) {
    $snapshot = Get-SanmaoRuntimeOperationSnapshot -LockPath $operationLockPath -RestartStatusPath $runtimeRestartStatusPath
    if ($snapshot -and [string]$snapshot.TargetMode -in @('local', 'lan')) {
      $script:NetworkMode = [string]$snapshot.TargetMode
    } else {
      Sync-SanmaoNetworkModePreference
    }
    $server = Get-SanmaoServerInfo $script:NetworkMode
    if ($server) { return [pscustomobject]@{ Server = $server; ShouldRetry = $false; TimedOut = $false } }

    if ($snapshot -and $snapshot.Active) {
      $inactivePolls = 0
      $message = [string]$snapshot.ProgressMessage
      if (-not [string]::IsNullOrWhiteSpace($message)) {
        $message = [regex]::Replace($message, '[\r\n\t]+', ' ').Trim()
        if ($message.Length -gt 180) { $message = $message.Substring(0, 180) + '…' }
      } else {
        switch ([string]$snapshot.State) {
          'starting' { $message = '正在接手已有的启动任务，请稍候……' }
          'stopping' { $message = '正在停止旧服务，随后会继续启动……' }
          'building' { $message = '已有构建任务正在运行，启动器正在等待……' }
          'rolling-back' { $message = '正在恢复上一版服务，启动器正在等待……' }
          default { $message = '已有更新或重启任务正在运行，启动器正在等待……' }
        }
      }
      $percent = [Math]::Min(99, [Math]::Max(0, [int]$snapshot.ProgressPercent))
      Update-SanmaoStartupForm -Message $message -Percent $percent
    } else {
      $inactivePolls++
      if ($inactivePolls -ge 3) {
        return [pscustomobject]@{ Server = $null; ShouldRetry = $true; TimedOut = $false }
      }
      Update-SanmaoStartupForm -Message '正在接续启动，检查服务状态……' -Percent (Get-SanmaoStartupProgressPercent)
    }
    Start-Sleep -Milliseconds 500
  }
  return [pscustomobject]@{ Server = $null; ShouldRetry = $false; TimedOut = $true }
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
  $startDeadline = [DateTime]::UtcNow.AddMinutes(45)
  $server = $null
  $startProcess = $null
  $startAttempt = 0
  while (-not $server -and [DateTime]::UtcNow -lt $startDeadline) {
    $server = Get-SanmaoServerInfo $script:NetworkMode
    if ($server) { break }

    if (-not $startProcess) {
      $operationSnapshot = Get-SanmaoRuntimeOperationSnapshot -LockPath $operationLockPath -RestartStatusPath $runtimeRestartStatusPath
      if ($operationSnapshot -and $operationSnapshot.Active) {
        Write-SanmaoDesktopLauncherLog '发现已有更新或重启任务，等待它完成后继续启动。'
        $waitResult = Wait-SanmaoRuntimeOperation -Deadline $startDeadline
        if ($waitResult.Server) { $server = $waitResult.Server; break }
        if ($waitResult.TimedOut) { throw '已有更新或重启任务运行超时，启动器仍在等待。' }
        continue
      }
      if ($startAttempt -ge 3) { throw $ui.ServerNotFound }
      $startAttempt++
      Remove-Item -LiteralPath $startStdoutPath, $startStderrPath -Force -ErrorAction SilentlyContinue
      $startProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList $startArguments -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $startStdoutPath -RedirectStandardError $startStderrPath -PassThru
    }

    Start-Sleep -Milliseconds 250
    $server = Get-SanmaoServerInfo $script:NetworkMode
    if ($server) { break }
    $startProcess.Refresh()
    if ($startProcess.HasExited) {
      try { $startProcess.WaitForExit() } catch {}
      $startProcess.Refresh()
      $exitCode = 0
      try { $exitCode = [int]$startProcess.ExitCode } catch {}
      $startOutput = Get-SanmaoStartProcessOutput
      $failureMessage = Get-SanmaoStartFailureMessage -ExitCode $exitCode -ProcessOutput $startOutput
      if ($startOutput -match '已有更新或重启任务正在进行') {
        Write-SanmaoDesktopLauncherLog '启动进程遇到已有操作锁，切换为等待并接续启动。'
        $waitResult = Wait-SanmaoRuntimeOperation -Deadline $startDeadline
        if ($waitResult.Server) { $server = $waitResult.Server; break }
        if ($waitResult.TimedOut) {
          throw ('已有更新或重启任务运行超时。' + [Environment]::NewLine + $failureMessage)
        }
        $startProcess = $null
        continue
      }
      throw $failureMessage
    }

    $startupMessage = Get-SanmaoStartupProgress $ui.StartingService
    $startupPercent = Get-SanmaoStartupProgressPercent
    Update-SanmaoStartupForm -Message $startupMessage -Percent $startupPercent
  }

  if (-not $server) {
    if ($startProcess) {
      $startProcess.Refresh()
      if ($startProcess.HasExited) {
        try { $startProcess.WaitForExit() } catch {}
        $startProcess.Refresh()
        $exitCode = 0
        try { $exitCode = [int]$startProcess.ExitCode } catch {}
        throw (Get-SanmaoStartFailureMessage -ExitCode $exitCode)
      }
    }
    throw $ui.ServerNotFound
  }
  Update-SanmaoStartupForm -Message $ui.StartingReady -Percent 100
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
