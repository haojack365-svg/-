# 本地一键编译 Android Debug APK 脚本
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$java = Get-Command java -ErrorAction SilentlyContinue
$sdk = $env:ANDROID_HOME
if (-not $sdk) { $sdk = $env:ANDROID_SDK_ROOT }
if (-not $sdk -and (Test-Path "$env:LOCALAPPDATA\Android\Sdk")) {
    $sdk = "$env:LOCALAPPDATA\Android\Sdk"
}

if (-not $java -or -not $sdk) {
    Write-Host "[提示] 当前电脑缺少原生 Android 编译环境：" -ForegroundColor Yellow
    if (-not $java) { Write-Host "  - 未检测到 Java (JDK 21)" -ForegroundColor Yellow }
    if (-not $sdk)  { Write-Host "  - 未检测到 Android SDK (ANDROID_HOME)" -ForegroundColor Yellow }
    Write-Host ""
    Write-Host "您可以选择以下任意方式获取 APK 或立即在手机使用：" -ForegroundColor Cyan
    Write-Host "1. 云端零配置打包：将本项目上传至 GitHub，打开 Actions -> Build Android APK -> Run workflow 即可直接下载 app-debug.apk。"
    Write-Host "2. 本地安装环境后重新运行本脚本："
    Write-Host "   winget install EclipseAdoptium.Temurin.21.JDK Google.AndroidStudio"
    Write-Host "3. 免打包直接局域网在手机浏览器使用：npm run serve:phone"
    exit 1
}

$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk

Write-Host "[1/3] 构建前端并同步至 Capacitor Android..." -ForegroundColor Cyan
npm run cap:sync

Write-Host "[2/3] 调用 Gradle 编译 Debug APK..." -ForegroundColor Cyan
Set-Location "$PSScriptRoot\android"
.\gradlew.bat assembleDebug

$apkPath = "$PSScriptRoot\android\app\build\outputs\apk\debug\app-debug.apk"
if (Test-Path $apkPath) {
    Write-Host "[3/3] 编译成功！APK 位于：" -ForegroundColor Green
    Write-Host "  $apkPath"
} else {
    Write-Error "未找到输出 APK：$apkPath"
}
