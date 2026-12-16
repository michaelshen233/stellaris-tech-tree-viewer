param([switch]$AssetsOnly, [string]$OutputDirectory, [string]$DependencyCache)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$dest = Join-Path $project 'dist\Stellaris Tech Tree Viewer'
if ($OutputDirectory) { $dest = [IO.Path]::GetFullPath($OutputDirectory) }
$cache = Join-Path $project '.build-cache\desktop-sdk'
New-Item -Path $dest, $cache -ItemType Directory -Force | Out-Null

foreach ($folder in @('public','src')) {
    $target = Join-Path $dest $folder
    New-Item -Path $target -ItemType Directory -Force | Out-Null
    Get-ChildItem -LiteralPath (Join-Path $project $folder) | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $target -Recurse -Force
    }
}
foreach ($file in @('server.mjs','package.json','paths.example.json','README.md')) {
    Copy-Item -LiteralPath (Join-Path $project $file) -Destination $dest -Force
}
if ($AssetsOnly) { Write-Output "Updated local assets and worker in $dest"; return }

$sdkVersion = '1.0.2903.40'
$package = Join-Path $cache "microsoft.web.webview2.$sdkVersion.nupkg"
if (-not (Test-Path -LiteralPath $package) -and $DependencyCache) {
    $candidate = Join-Path $DependencyCache ([IO.Path]::GetFileName($package))
    if (Test-Path -LiteralPath $candidate) { Copy-Item -LiteralPath $candidate -Destination $package }
}
if (-not (Test-Path -LiteralPath $package)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg" -OutFile $package
}
if ((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne 'EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74') {
    throw "The Microsoft WebView2 SDK package checksum does not match."
}
$licenses = Join-Path $dest 'licenses'
New-Item -Path $licenses -ItemType Directory -Force | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($package)
try {
    $members = @{
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
        'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
        'LICENSE.txt' = 'licenses\WebView2-LICENSE.txt'
        'NOTICE.txt' = 'licenses\WebView2-NOTICE.txt'
    }
    foreach ($entry in $members.Keys) {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($entry), (Join-Path $dest $members[$entry]), $true)
    }
} finally { $archive.Dispose() }

$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$nodeVersion = (& $node --version).Trim()
if ((& $node -p "process.arch") -ne 'x64' -or [version]$nodeVersion.TrimStart('v') -lt [version]'22.13.0') { throw 'Use an x64 Node.js 22+ runtime for the Windows package.' }
$nodeLicense = Join-Path $cache "node-$nodeVersion-LICENSE.txt"
if (-not (Test-Path -LiteralPath $nodeLicense) -and $DependencyCache) {
    $candidate = Join-Path $DependencyCache ([IO.Path]::GetFileName($nodeLicense))
    if (Test-Path -LiteralPath $candidate) { Copy-Item -LiteralPath $candidate -Destination $nodeLicense }
}
if (-not (Test-Path -LiteralPath $nodeLicense)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" -OutFile $nodeLicense
}
Copy-Item -LiteralPath $node -Destination (Join-Path $dest 'node.exe') -Force
Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $licenses 'Node-LICENSE.txt') -Force

# Original dependency-tree mark for Explorer and the title bar.
Add-Type -AssemblyName System.Drawing
$iconPath = Join-Path $cache 'stellaris-tech-tree-viewer.ico'
$bitmap = New-Object Drawing.Bitmap(64,64)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$gold = New-Object Drawing.Pen([Drawing.Color]::FromArgb(104,226,211),3)
$fill = New-Object Drawing.SolidBrush([Drawing.Color]::FromArgb(173,246,232))
$icon = $null
$stream = $null
try {
    $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.Clear([Drawing.Color]::FromArgb(14,31,48))
    $graphics.DrawLine($gold,32,22,32,34)
    $graphics.DrawLine($gold,15,34,49,34)
    $graphics.DrawLine($gold,15,34,15,45)
    $graphics.DrawLine($gold,49,34,49,45)
    $graphics.FillEllipse($fill,26,10,12,12)
    $graphics.FillEllipse($fill,9,44,12,12)
    $graphics.FillEllipse($fill,43,44,12,12)
    $icon = [Drawing.Icon]::FromHandle($bitmap.GetHicon())
    $stream = [IO.File]::Create($iconPath)
    $icon.Save($stream)
} finally {
    if ($stream) { $stream.Dispose() }
    if ($icon) { $icon.Dispose() }
    $graphics.Dispose(); $bitmap.Dispose(); $fill.Dispose(); $gold.Dispose()
}

$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$binary = Join-Path $dest 'Stellaris Tech Tree Viewer.exe'
$sources = @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs' -File | ForEach-Object { $_.FullName })
& $compiler '/nologo' '/target:winexe' '/platform:x64' '/optimize+' '/utf8output' '/codepage:65001' "/out:$binary" "/win32icon:$iconPath" "/win32manifest:$PSScriptRoot\app.manifest" '/reference:System.Windows.Forms.dll' '/reference:System.Drawing.dll' '/reference:System.Web.Extensions.dll' '/reference:System.Security.dll' "/reference:$dest\Microsoft.Web.WebView2.Core.dll" "/reference:$dest\Microsoft.Web.WebView2.WinForms.dll" @sources
if ($LASTEXITCODE -ne 0) { throw 'The desktop host did not compile.' }
Write-Output $binary
