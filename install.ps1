# Installs the github-butler skill into an agent's personal skills folder.
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 [-Target <name>] [-Destination <skills folder>]
#
#   claude       ~\.claude\skills          Claude Code (terminal, or the Code tab of the Claude desktop app)
#   agents       ~\.agents\skills          Codex and other agents that read ~\.agents\skills
#   gemini       ~\.gemini\skills          Gemini CLI
#   antigravity  ~\.gemini\config\skills   Google Antigravity
#   copilot      ~\.copilot\skills         GitHub Copilot
#   all          every folder above
#
# -Target picks one of those names (default: claude). -Destination overrides it with any skills folder,
# given as a full path. Unknown options are refused.
[CmdletBinding()]
param(
  [ValidateSet('claude', 'agents', 'gemini', 'antigravity', 'copilot', 'all')][string]$Target = 'claude',
  [string]$Destination,
  [switch]$Help
)
$ErrorActionPreference = 'Stop'
if ($Help) { Get-Content -LiteralPath $PSCommandPath -TotalCount 12 | ForEach-Object { $_ -replace '^# ?', '' }; return }
$name = 'github-butler'

$userHome = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
$known = [ordered]@{
  claude      = [IO.Path]::Combine($userHome, '.claude', 'skills')
  agents      = [IO.Path]::Combine($userHome, '.agents', 'skills')
  gemini      = [IO.Path]::Combine($userHome, '.gemini', 'skills')
  antigravity = [IO.Path]::Combine($userHome, '.gemini', 'config', 'skills')
  copilot     = [IO.Path]::Combine($userHome, '.copilot', 'skills')
}
if ($Destination) {
  if ($Destination.StartsWith('~') -or -not [IO.Path]::IsPathRooted($Destination)) { throw "-Destination must be a full path (got '$Destination')." }
  $folders = @($Destination)
}
elseif ($Target -eq 'all') { $folders = @($known.Values) }
else { $folders = @($known[$Target]) }

# The full path with every link or junction along it replaced by its target.
function Get-RealPath([string]$Path) {
  $p = [IO.Path]::GetFullPath($Path)
  for ($n = 0; $n -lt 40; $n++) {
    $root = [IO.Path]::GetPathRoot($p)
    $parts = $p.Substring($root.Length).Split([char[]]'\/', [StringSplitOptions]::RemoveEmptyEntries)
    $cur = $root
    $next = $null
    for ($i = 0; $i -lt $parts.Count; $i++) {
      $cur = [IO.Path]::Combine($cur, $parts[$i])
      $item = Get-Item -LiteralPath $cur -Force -ErrorAction SilentlyContinue
      if (-not $item) { break }
      if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -and $item.Target) {
        $to = @($item.Target)[0]
        # .NET path functions: Split-Path on macOS/Linux turns a top-level link such as /var -> private/var into an empty parent.
        if (-not [IO.Path]::IsPathRooted($to)) { $to = [IO.Path]::Combine([IO.Path]::GetDirectoryName($cur), $to) }
        foreach ($rest in $parts[($i + 1)..($parts.Count)]) { if ($rest) { $to = [IO.Path]::Combine($to, $rest) } }
        $next = [IO.Path]::GetFullPath($to)
        break
      }
    }
    if (-not $next) { return $p.TrimEnd('\', '/') }
    $p = $next
  }
  return $p.TrimEnd('\', '/')
}

# True when $Inner is $Outer or inside it. Compares real paths, ignoring case.
function Test-Within([string]$Inner, [string]$Outer) {
  $sep = [IO.Path]::DirectorySeparatorChar
  return ((Get-RealPath $Inner) + $sep).StartsWith((Get-RealPath $Outer) + $sep, [StringComparison]::OrdinalIgnoreCase)
}

$src = Get-RealPath ([IO.Path]::Combine($PSScriptRoot, 'skills', $name))
if (-not (Test-Path -LiteralPath (Join-Path $src 'SKILL.md'))) { throw "Skill source not found at $src" }

foreach ($folder in $folders) {
  # Refuse a destination inside the skill before anything is created there.
  $near = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($folder)
  while ($near -and -not (Test-Path -LiteralPath $near -PathType Container)) { $near = [IO.Path]::GetDirectoryName($near) }
  if ($near -and (Test-Within $near $src)) { throw "$folder is inside the skill being installed; choose another folder." }
  $folder = (New-Item -ItemType Directory -Force -Path $folder).FullName
  $dst = Join-Path $folder $name
  $old = Get-Item -LiteralPath $dst -Force -ErrorAction SilentlyContinue
  if ($old) {
    $isLink = [bool]($old.Attributes -band [IO.FileAttributes]::ReparsePoint)
    # Never remove the copy being installed from, or a folder that holds it (this repo cloned as <skills folder>\github-butler).
    if (-not $isLink -and (Test-Within $src $dst)) { throw "$dst contains the copy being installed from (this repo); move the repo somewhere else, or install to another folder." }
    # A link is removed as a link, never followed into the folder it points to.
    if ($isLink) { $old.Delete() } else { Remove-Item -LiteralPath $dst -Recurse -Force }
  }
  Copy-Item -LiteralPath $src -Destination $dst -Recurse
  Write-Host "Installed to $dst"
}
$version = $null
try { $version = (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'package.json') | ConvertFrom-Json).version } catch { }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host 'Note: Node.js 18+ was not found; the skill''s scripts need it (https://nodejs.org).' -ForegroundColor Yellow }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Write-Host 'Note: the GitHub CLI (gh) was not found; the preview and publish steps need it (https://cli.github.com).' -ForegroundColor Yellow }
Write-Host 'Start a new session to use it.'
if ($version) { Write-Host "$name $version. Created by Brett Yandell" } else { Write-Host "$name. Created by Brett Yandell" }
