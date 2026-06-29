param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("setup", "start-proxy", "start-direct", "check-auth", "open-config", "package-share")]
  [string]$Action
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$ConfigPath = Join-Path $ProjectRoot "pi-web-proxy.config.json"
$ConfigExamplePath = Join-Path $ProjectRoot "pi-web-proxy.config.example.json"
$OutputDir = Join-Path (Split-Path -Parent $ProjectRoot) "outputs"
$ZipPath = Join-Path $OutputDir "pi-web-proxy-launcher-portable.zip"
$StageDir = Join-Path $ProjectRoot "work\share-package"

function Wait-ForEnter {
  Read-Host "Press Enter to close" | Out-Null
}

function Ensure-Config {
  if (-not (Test-Path -LiteralPath $ConfigPath) -and (Test-Path -LiteralPath $ConfigExamplePath)) {
    Copy-Item -LiteralPath $ConfigExamplePath -Destination $ConfigPath -Force
    Write-Host "[OK] Created pi-web-proxy.config.json"
  }
}

function Ensure-Node {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    Write-Host "[ERROR] Node.js was not found." -ForegroundColor Red
    Write-Host "Please install Node.js 18 or newer, then run this again."
    Write-Host "https://nodejs.org/"
    Wait-ForEnter
    exit 1
  }
}

function Ensure-Dependencies {
  if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot "node_modules"))) {
    Write-Host "[INFO] Dependencies are missing. Running npm install..."
    Push-Location $ProjectRoot
    try {
      & npm install
      if ($LASTEXITCODE -ne 0) {
        throw "npm install failed"
      }
    } finally {
      Pop-Location
    }
  }
}

function Run-NpmScript([string]$ScriptName) {
  Push-Location $ProjectRoot
  try {
    & npm run $ScriptName
    return $LASTEXITCODE
  } finally {
    Pop-Location
  }
}

switch ($Action) {
  "setup" {
    Write-Host ""
    Write-Host "===== pi-web proxy launcher: setup ====="
    Write-Host ""
    Ensure-Node
    Ensure-Config
    Push-Location $ProjectRoot
    try {
      Write-Host "[INFO] Installing dependencies..."
      & npm install
      if ($LASTEXITCODE -ne 0) {
        throw "npm install failed"
      }
    } finally {
      Pop-Location
    }
    Write-Host ""
    Write-Host "[OK] Setup completed."
    Write-Host "Next:"
    Write-Host "1. Open pi-web-proxy.config.json"
    Write-Host "2. Set your proxy URL"
    Write-Host "3. Run 2-启动代理版.bat"
    Wait-ForEnter
  }
  "start-proxy" {
    Write-Host ""
    Write-Host "===== pi-web proxy launcher: proxy mode ====="
    Write-Host ""
    Ensure-Node
    Ensure-Config
    Ensure-Dependencies
    $exitCode = Run-NpmScript "start:proxy"
    exit $exitCode
  }
  "start-direct" {
    Write-Host ""
    Write-Host "===== pi-web proxy launcher: direct mode ====="
    Write-Host ""
    Ensure-Node
    Ensure-Dependencies
    $exitCode = Run-NpmScript "start:direct"
    exit $exitCode
  }
  "check-auth" {
    Write-Host ""
    Write-Host "===== pi-web proxy launcher: check auth ====="
    Write-Host ""
    Ensure-Node
    Ensure-Dependencies
    Write-Host "[STEP 1/2] Checking proxy and Codex auth..."
    Push-Location $ProjectRoot
    try {
      & npm run test:codex-auth
      $exitCode = $LASTEXITCODE
    } finally {
      Pop-Location
    }
    if ($exitCode -ne 0) {
      Write-Host ""
      Write-Host "[ERROR] Proxy or auth check failed." -ForegroundColor Red
      Write-Host "Please verify:"
      Write-Host "- Your proxy URL is correct, for example http://127.0.0.1:10809"
      Write-Host "- You already signed in with OpenAI / Codex in Pi CLI"
      Wait-ForEnter
      exit $exitCode
    }
    Write-Host ""
    Write-Host "[STEP 2/2] Optional local endpoint check:"
    Write-Host "Start 2-启动代理版.bat first, then run:"
    Write-Host "npm run test:endpoint -- --url http://127.0.0.1:30141/api/models"
    Write-Host ""
    Write-Host "[OK] Proxy and auth look good."
    Wait-ForEnter
  }
  "open-config" {
    Ensure-Config
    Start-Process notepad.exe $ConfigPath
  }
  "package-share" {
    Write-Host ""
    Write-Host "===== pi-web proxy launcher: package share ====="
    Write-Host ""
    if (-not (Test-Path -LiteralPath $OutputDir)) {
      New-Item -ItemType Directory -Path $OutputDir | Out-Null
    }
    if (Test-Path -LiteralPath $StageDir) {
      Remove-Item -LiteralPath $StageDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path $StageDir | Out-Null
    if (Test-Path -LiteralPath $ZipPath) {
      Remove-Item -LiteralPath $ZipPath -Force
    }
    $itemsToCopy = @(
      "src",
      "package.json",
      "package-lock.json",
      "README.md",
      "launcher.ps1",
      "1-首次安装.bat",
      "2-启动代理版.bat",
      "3-启动直连版.bat",
      "4-检测代理和登录.bat",
      "5-打开配置文件.bat",
      "6-打包分享.bat",
      "pi-web-proxy.config.example.json"
    )
    if (Test-Path -LiteralPath $ConfigPath) {
      $itemsToCopy += "pi-web-proxy.config.json"
    }
    foreach ($item in $itemsToCopy) {
      $source = Join-Path $ProjectRoot $item
      if (Test-Path -LiteralPath $source) {
        Copy-Item -LiteralPath $source -Destination $StageDir -Recurse -Force
      }
    }
    Write-Host "[INFO] Creating zip package..."
    Compress-Archive -Path (Join-Path $StageDir "*") -DestinationPath $ZipPath -Force
    Remove-Item -LiteralPath $StageDir -Recurse -Force
    Write-Host ""
    Write-Host "[OK] Package created:"
    Write-Host $ZipPath
    Write-Host ""
    Write-Host "Reminder:"
    Write-Host "- Install Node.js on the new computer first"
    Write-Host "- Run 1-首次安装.bat on the new computer"
    Write-Host "- Sign in again there instead of sharing your auth files"
    Wait-ForEnter
  }
}
