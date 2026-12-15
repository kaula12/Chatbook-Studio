# One-command render script for ChatBook Studio launch video
# Copies bundled music & SFX from the brag skill, validates with Hyperframes, renders brag.mp4, and bakes poster frame 0.

$ErrorActionPreference = "Stop"

# Refresh PATH from Machine + User environment so newly installed ffmpeg/ffprobe are picked up immediately
$env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")

$skillAssets = Join-Path $env:USERPROFILE ".agents\skills\brag\assets"
$outDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$compDir = Join-Path $outDir "composition"
$assetsDir = Join-Path $compDir "assets"

# 1. Copy required music & SFX into composition/assets/
$copies = @(
  @{ src = "music\happy-beats-business-moves-vol-12-by-ende-dot-app.mp3"; dst = "music\happy-beats-business-moves-vol-12-by-ende-dot-app.mp3" },
  @{ src = "sfx\interface\click_003.ogg"; dst = "sfx\interface\click_003.ogg" },
  @{ src = "sfx\impact\impactSoft_medium_001.ogg"; dst = "sfx\impact\impactSoft_medium_001.ogg" },
  @{ src = "sfx\casino\card-slide-1.ogg"; dst = "sfx\casino\card-slide-1.ogg" },
  @{ src = "sfx\impact\impactBell_heavy_000.ogg"; dst = "sfx\impact\impactBell_heavy_000.ogg" }
)

Write-Host "Copying bundled audio assets into composition/assets/..." -ForegroundColor Cyan
foreach ($item in $copies) {
  $srcPath = Join-Path $skillAssets $item.src
  $dstPath = Join-Path $assetsDir $item.dst
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dstPath) | Out-Null
  if (Test-Path $srcPath) {
    Copy-Item -Force $srcPath $dstPath
  } else {
    Write-Warning "Missing asset: $srcPath"
  }
}

Push-Location $compDir
try {
  # 2. Validate composition with Hyperframes check
  Write-Host "`nRunning npx hyperframes check..." -ForegroundColor Cyan
  npx hyperframes check
  if ($LASTEXITCODE -ne 0) {
    throw "hyperframes check failed (exit code $LASTEXITCODE). Fix errors above before rendering."
  }

  # 3. Render MP4 to brag-output/brag.mp4
  Write-Host "`nRendering 1920x1080 30fps video to brag-output/brag.mp4..." -ForegroundColor Cyan
  npx hyperframes render --quality delivery --output ..\brag.mp4
  if ($LASTEXITCODE -ne 0) {
    throw "hyperframes render failed (exit code $LASTEXITCODE)."
  }
} finally {
  Pop-Location
}

# 4. Extract best settled poster frame (14.60s — full 3-page keepsake showcase) & bake as frame 0
$mp4 = Join-Path $outDir "brag.mp4"
$jpg = Join-Path $outDir "brag.jpg"
$tmpMp4 = Join-Path $outDir "brag.poster.mp4"

if (Get-Command ffmpeg -ErrorAction SilentlyContinue) {
  Write-Host "`nExtracting poster frame at 14.60s -> brag.jpg..." -ForegroundColor Cyan
  ffmpeg -y -ss 14.60 -i $mp4 -frames:v 1 -q:v 2 $jpg

  Write-Host "Baking brag.jpg as frame 0 of brag.mp4..." -ForegroundColor Cyan
  ffmpeg -y -i $mp4 -i $jpg `
    -filter_complex "[0:v][1:v]overlay=0:0:enable='eq(n,0)'[v]" `
    -map "[v]" -map "0:a?" -c:v libx264 -crf 18 -preset slow -pix_fmt yuv420p `
    -c:a copy -movflags +faststart $tmpMp4
  Move-Item -Force $tmpMp4 $mp4
  Write-Host "`nDone! Ready to share:" -ForegroundColor Green
  Write-Host "  Video:      $mp4"
  Write-Host "  Poster:     $jpg"
  Write-Host "  Share copy: $(Join-Path $outDir 'share-copy.txt')"
} else {
  Write-Warning "ffmpeg not found in PATH — skipped brag.jpg poster extraction. Video is ready at: $mp4"
}
