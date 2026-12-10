# Standalone Studio. Do not rebuild or ship the retired frontend.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:PYTHONUTF8 = '1'

function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    # Windows PowerShell can wrap a native process's stderr as non-terminating
    # errors (npm warnings included). Preserve the output and use its exit code.
    # Keep terminating error handling for the surrounding PowerShell commands.
    if (-not (Get-Command -Name $Program -CommandType Application -ErrorAction SilentlyContinue)) { throw "External command not found: $Program" }
    $previous = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $LASTEXITCODE = 0
        & $Program @Arguments
        $exitCode = $LASTEXITCODE
    } catch { throw }
    finally { $ErrorActionPreference = $previous }
    if ($exitCode -ne 0) { throw "External command failed: $Program (exit $exitCode)." }
}

function Require-ApprovedPublicBuild {
    if ($env:APPVEYOR_REPO_NAME -ne 'luohui1/cablesimpro-new' -or
        $env:APPVEYOR_ACCOUNT_NAME -ne 'luohui1' -or
        $env:APPVEYOR_PROJECT_SLUG -ne 'cablesimpro-new') {
        throw 'This build is restricted to the intended AppVeyor project.'
    }
    $repo = Invoke-RestMethod -UseBasicParsing -TimeoutSec 20 -Uri 'https://api.github.com/repos/luohui1/cablesimpro-new'
    if ($repo.full_name -ine 'luohui1/cablesimpro-new' -or $repo.private -ne $false) {
        throw 'Public CI is allowed only while this source repository is public.'
    }
}

Require-ApprovedPublicBuild
if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
    throw 'A Windows x64 worker is required.'
}
if ($env:APPVEYOR_PULL_REQUEST_NUMBER -or $env:APPVEYOR_REPO_BRANCH -ne 'ci/appveyor-windows') {
    throw 'Build only from the controlled Windows CI branch, not a PR.'
}
$commit = (& git.exe rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $commit -notmatch '^[a-f0-9]{40}$' -or $commit -ne $env:APPVEYOR_REPO_COMMIT) {
    throw 'Checkout identity does not match the AppVeyor job.'
}

function Find-BuildPython312 {
    $candidates = @('C:\Python312-x64\python.exe', 'C:\Python312\python.exe')
    if (Get-Command py.exe -ErrorAction SilentlyContinue) {
        try { $launcher = & py.exe -3.12-64 -c 'import sys; print(sys.executable)' 2>$null }
        catch { $launcher = $null }
        if ($LASTEXITCODE -eq 0 -and $launcher) { $candidates = @($launcher.Trim()) + $candidates }
    }
    foreach ($path in $candidates) {
        if (Test-Path -LiteralPath $path) {
            & $path -c "import struct,sys; sys.exit(0 if sys.version_info[:2] == (3,12) and struct.calcsize('P') == 8 else 1)"
            if ($LASTEXITCODE -eq 0) { return $path }
        }
    }
    throw 'Windows x64 Python 3.12 is missing from this worker.'
}

$python = Find-BuildPython312
$nodeLock = Get-Content scripts/node_runtime.lock.json -Raw | ConvertFrom-Json
$pin = $nodeLock.targets.win32
if ($nodeLock.version -notmatch '^24\.[0-9]+\.[0-9]+$' -or
    $pin.architecture -ne 'x86_64' -or
    $pin.url -cne "https://nodejs.org/dist/v$($nodeLock.version)/node-v$($nodeLock.version)-win-x64.zip" -or
    $pin.sha256 -notmatch '^[a-f0-9]{64}$') { throw 'Invalid official Windows Node runtime lock.' }

New-Item -ItemType Directory -Force -Path '.data/build-node', '.data/studio-wheels', 'artifacts' | Out-Null
$nodeRoot = (Resolve-Path '.data/build-node').Path
$nodeZip = Join-Path $nodeRoot 'node.zip'
Invoke-WebRequest -UseBasicParsing -Uri $pin.url -OutFile $nodeZip -TimeoutSec 120
if ((Get-FileHash -LiteralPath $nodeZip -Algorithm SHA256).Hash -ine $pin.sha256) { throw 'Node runtime checksum mismatch.' }
Expand-Archive -LiteralPath $nodeZip -DestinationPath $nodeRoot -Force
$nodeBin = Join-Path $nodeRoot $pin.root
$node = Join-Path $nodeBin 'node.exe'
$npm = Join-Path $nodeBin 'npm.cmd'
$env:Path = "$nodeBin;$(Split-Path -Parent $python);$env:Path"

Invoke-Checked $python @('--version')
Invoke-Checked $node @('--version')
Invoke-Checked $npm @('--prefix', 'studio', 'ci', '--ignore-scripts', '--no-audit', '--no-fund')
Invoke-Checked $npm @('--prefix', 'studio', 'run', 'build')
Invoke-Checked $python @('-m', 'pip', 'download', '--index-url', 'https://pypi.org/simple', '--only-binary=:all:',
    '--dest', '.data/studio-wheels', '-r', 'backend/requirements.txt',
    '-r', 'plugins/cablesim.cable-geometry/src/requirements.txt')

# The builder's plugin verification imports backend packages. Install them
# from the same resolved wheelhouse, not from the worker's global Python.
Invoke-Checked $python @('-m', 'venv', '.data/build-python')
$python = (Resolve-Path '.data/build-python/Scripts/python.exe').Path
Invoke-Checked $python @('-m', 'pip', 'install', '--disable-pip-version-check', '--no-index', '--find-links',
    '.data/studio-wheels', '-r', 'backend/requirements.txt')

$archive = 'artifacts/CableStudio-Windows-x86_64.zip'
Invoke-Checked $python @('scripts/build_studio_release.py', '--studio-dist', 'studio/dist',
    '--wheelhouse', '.data/studio-wheels', '--output', $archive)
Invoke-Checked $python @('scripts/verify_studio_installation.py', '--archive', $archive,
    '--expected-commit', $commit, '--output', 'artifacts/studio-installation')

$proof = Get-Content -LiteralPath 'artifacts/studio-installation/result.json' -Raw | ConvertFrom-Json
if ($proof.status -ne 'passed' -or $proof.git_commit -ne $commit) {
    throw 'Windows installation evidence not tied to the checked-out version.'
}

Require-ApprovedPublicBuild
New-Item -ItemType Directory -Path 'windows-verification-staging' | Out-Null
Copy-Item -LiteralPath $archive, "${archive}.json" -Destination 'windows-verification-staging'
Copy-Item -LiteralPath 'artifacts/studio-installation/result.json' -Destination 'windows-verification-staging/windows-verification.json'
Get-ChildItem -File 'windows-verification-staging' | Sort-Object Name | ForEach-Object {
    '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(), $_.Name
} | Set-Content -Encoding Ascii 'windows-verification-staging/SHA256SUMS.txt'
Move-Item -LiteralPath 'windows-verification-staging' -Destination 'verified-windows'
