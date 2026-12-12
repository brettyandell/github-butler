#requires -Version 7
# github-butler publish: one-approval pipeline for a repository's first public release on GitHub.
#
#   pwsh -File publish.ps1 -Config <publish.json> -Stage preflight
#   pwsh -File publish.ps1 -Config <publish.json> -Stage all -Approve <owner/name>
#
# Stages, in order: preflight (local checks, the config's check commands, read-only gh calls), private
# (create the repo PRIVATE and push the branch), ci (wait for the workflow run on that commit), public
# (check CI passed on HEAD, make it public, apply description, topics and settings), release (push the tag,
# publish the release), verify (read everything back). all = every stage in order. repush = the recovery
# path when CI fails while the repo is still private: after fixing and amending the commit, it moves the tag,
# runs preflight again and force-pushes the branch with a lease.
#
# Every stage except preflight, ci and verify changes GitHub, and runs only with -Approve set to the same
# owner/name as the config. Pass it only after the owner has approved publishing THAT repository in chat.
# Those stages also stop unless the remote "origin" is missing or is github.com/<owner/name>.
# The repo stays private when preflight or CI fails. -Help prints these lines.
# Status (2026-12-12): the project-specific script this one was generalised from ran every GitHub stage
# live once. This generalised version: preflight run, signed in, on test repositories and on github-butler
# itself; the approval and origin guards tested offline; GitHub stages not yet run live.
param(
  [string]$Config,
  [ValidateSet('preflight', 'all', 'private', 'ci', 'public', 'release', 'verify', 'repush')][string]$Stage,
  [string]$Approve = '',
  [switch]$Help
)
$ErrorActionPreference = 'Stop'
if ($Help -or -not $Config -or -not $Stage) {
  Get-Content -LiteralPath $PSCommandPath -TotalCount 21 | Select-Object -Skip 1 | ForEach-Object { $_ -replace '^# ?', '' }
  if ($Help) { exit 0 } else { Write-Host 'Give -Config and -Stage.' -ForegroundColor Red; exit 2 }
}
# Errors print as one plain line, not a PowerShell exception trace.
trap { Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
$here = $PSScriptRoot
$configPath = (Resolve-Path -LiteralPath $Config).Path
$configDir = Split-Path $configPath -Parent
$c = Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json
function Get-Setting($name, $default) { if ($null -ne $c.$name -and "$($c.$name)" -ne '') { $c.$name } else { $default } }
function Resolve-From($base, $p) { if (-not $p) { return $null }; if ([IO.Path]::IsPathRooted($p)) { $p } else { [IO.Path]::GetFullPath((Join-Path $base $p)) } }

$slug = "$(Get-Setting 'slug' '')"
if ($slug -cnotmatch '\A[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+\z') { throw "The config needs slug: owner/name (got '$slug')." }
$owner, $name = $slug.Split('/')
if ($owner -in '.', '..' -or $name -in '.', '..') { throw "The slug cannot use '.' or '..' as a part." }
$repo = Resolve-From $configDir (Get-Setting 'repo' '.')
$tag = "$(Get-Setting 'tag' '')"
$branch = "$(Get-Setting 'branch' 'main')"
$title = Get-Setting 'title' "$name $tag"
$notesFile = Resolve-From $configDir (Get-Setting 'notesFile' '')
$about = "$(Get-Setting 'about' '')"
$website = "$(Get-Setting 'website' '')"
$topics = @(Get-Setting 'topics' @())
$assets = @(Get-Setting 'assets' @())
$identity = Get-Setting 'identity' $null
$expectRaw = "$(Get-Setting 'expectCommits' 1)"
if ($expectRaw -notmatch '\A\d+\z') { throw "expectCommits must be a whole number (got '$expectRaw')." }
$expectCommits = [int]$expectRaw
$executables = @(Get-Setting 'executables' @())
$checks = @(Get-Setting 'checks' @())
$scanConfig = Resolve-From $configDir (Get-Setting 'scanConfig' '')
$labels = @(Get-Setting 'labels' @())
$s = Get-Setting 'settings' ([pscustomobject]@{})
$social = Get-Setting 'socialPreview' ''

if (-not (Test-Path -LiteralPath (Join-Path $repo '.git'))) { throw "$repo is not a git repository." }
Set-Location -LiteralPath $repo

# A tag or branch that starts with "-" would be read as an option by git push (a tag "--mirror" once
# deleted a branch on a test remote). Refuse anything git would not accept as a ref name.
if ($branch.StartsWith('-')) { throw "branch '$branch' cannot start with '-'." }
git check-ref-format --branch $branch *> $null; if ($LASTEXITCODE) { throw "branch '$branch' is not a valid branch name." }
if ($tag) {
  if ($tag.StartsWith('-')) { throw "tag '$tag' cannot start with '-'." }
  git check-ref-format "refs/tags/$tag" *> $null; if ($LASTEXITCODE) { throw "tag '$tag' is not a valid tag name." }
}

function Run { $cmd = $args[0]; $rest = @($args | Select-Object -Skip 1); & $cmd @rest; if ($LASTEXITCODE) { throw "failed ($LASTEXITCODE): $($args -join ' ')" } }
function Step($t) { Write-Host "`n== $t" -ForegroundColor Cyan }
# Preflight collects every failure and reports them together, so one run lists everything to fix.
$script:failures = [System.Collections.Generic.List[string]]::new()
function Fail($t) { $script:failures.Add($t); Write-Host "FAIL $t" -ForegroundColor Red }
function Need-Approval {
  if ($Approve -cne $slug) { throw "This stage changes GitHub. Run it only after the owner approved publishing $slug in chat, with -Approve $slug." }
}
# owner/name for a github.com URL, or "?<url>" for anything else.
function Get-UrlSlug([string]$Url) {
  $url = $Url.Trim().TrimEnd('/')
  if ($url.EndsWith('.git', [StringComparison]::OrdinalIgnoreCase)) { $url = $url.Substring(0, $url.Length - 4) }
  foreach ($prefix in 'https://github.com/', 'http://github.com/', 'git@github.com:', 'ssh://git@github.com/') {
    if ($url.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { return $url.Substring($prefix.Length) }
  }
  return "?$url"
}
# Every URL git would push origin to; none when there is no origin.
function Get-OriginPushUrls {
  git remote get-url origin *> $null
  if ($LASTEXITCODE) { $global:LASTEXITCODE = 0; return @() }
  return @(git remote get-url --push --all origin | Where-Object { $_ })
}
function Test-UrlRewrites { git config --get-regexp '^url\..*\.(push)?insteadof$' *> $null; $found = -not $LASTEXITCODE; $global:LASTEXITCODE = 0; return $found }
# The approval is for $slug: never push anywhere else. That covers an origin that is a cloned project's upstream,
# a separate push URL (pushurl) and url.<x>.pushInsteadOf / insteadOf rewrites, which all change where git pushes.
function Need-Origin([switch]$Optional) {
  $urls = Get-OriginPushUrls
  if (-not $urls.Count) {
    if ($Optional) { return }
    throw 'There is no origin remote. Run -Stage private first.'
  }
  foreach ($url in $urls) { if ((Get-UrlSlug $url) -ine $slug) { throw "origin pushes to '$url', not github.com/$slug. Nothing was pushed. Fix the remote (git remote set-url origin https://github.com/$slug.git; git remote set-url --push origin https://github.com/$slug.git) or the config." } }
  if (Test-UrlRewrites) { throw "git has url.<x>.insteadOf or pushInsteadOf rewrites configured (git config --get-regexp '^url'), which can send a push somewhere else. Nothing was pushed. Remove them for this repository first." }
}
# GitHub can answer "HTTP 403: Repository has been locked" for a few seconds after a visibility change
# (seen 2026-12-12: label creation failed, then worked on a retry up to about two minutes later). Calls made right after it retry.
function Retry([string]$What, [scriptblock]$Do) {
  foreach ($wait in 0, 10, 20, 30, 30, 30) {
    if ($wait) { Write-Host "  $What failed; retrying in $wait s (a repository can be locked briefly after a visibility change)"; Start-Sleep -Seconds $wait }
    $out = & $Do 2>&1
    if (-not $LASTEXITCODE) { return $true }
    Write-Host ("  " + ($out | Out-String).TrimEnd())
  }
  return $false
}
function RepoState { $v = gh repo view $slug --json visibility -q .visibility 2>$null; if ($LASTEXITCODE) { 'NONE' } else { $v } }

function Preflight {
  Step "Preflight for $slug (local checks, the config's check commands, read-only gh calls; nothing is changed on GitHub)"
  if ((git branch --show-current) -ne $branch) { Fail "the branch is not $branch" }
  $dirtyBefore = [bool](git status --porcelain)
  if ($dirtyBefore) { Fail 'the working tree is not clean (commit or ignore everything first)' }
  $count = [int](git rev-list --count HEAD)
  if ($expectCommits -gt 0 -and $count -ne $expectCommits) { Fail "expected $expectCommits commit(s), found $count" }
  if ($tag) {
    git rev-parse -q --verify "refs/tags/$tag" *> $null
    if ($LASTEXITCODE) { Fail "tag $tag is missing (git tag -a $tag -m ""..."")"; $global:LASTEXITCODE = 0 }
    elseif ((git rev-parse "refs/tags/$tag^{commit}") -ne (git rev-parse HEAD)) { Fail "tag $tag does not point at HEAD" }
    elseif ((git cat-file -t "refs/tags/$tag") -ne 'tag') { Write-Warning "tag $tag is a lightweight tag; an annotated tag (git tag -a) carries a date and message" }
  }
  if ($identity) {
    $want = "$($identity.name) <$($identity.email)>"
    foreach ($who in (git log --format='%an <%ae>%n%cn <%ce>' | Sort-Object -Unique)) { if ($who -cne $want) { Fail "a commit is authored or committed by $who, expected $want" } }
  }
  foreach ($url in (Get-OriginPushUrls)) { if ((Get-UrlSlug $url) -ine $slug) { Fail "origin pushes to '$url', not github.com/$slug" } }
  if (Test-UrlRewrites) { Fail 'git has url.<x>.insteadOf or pushInsteadOf rewrites configured, which can send a push somewhere else' }
  foreach ($file in $executables) { if (-not ((git ls-files -s -- $file) -match '^100755 ')) { Fail "$file is not executable in git (git add --chmod=+x $file)" } }
  # --strict: warnings (an email address, AI-credit wording) fail the gate too. Allow what is meant in the scan config.
  $scanArgs = @((Join-Path $here 'scan.mjs'), $repo, '--strict')
  if ($scanConfig) { $scanArgs += @('--config', $scanConfig) }
  if ($identity) { $scanArgs += @('--expect-author', "$($identity.name) <$($identity.email)>") }
  # The release notes and the About text are published too.
  if ($notesFile -and (Test-Path -LiteralPath $notesFile)) { $scanArgs += @('--text-file', $notesFile) }
  $metaDir = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N')))
  $meta = Get-Item -LiteralPath (New-Item -ItemType File -Path (Join-Path $metaDir 'about-title-topics.txt')).FullName
  [IO.File]::WriteAllText($meta.FullName, "$title`n$about`n$($topics -join ' ')`n")
  $scanArgs += @('--text-file', $meta.FullName)
  & node @scanArgs; if ($LASTEXITCODE) { Fail 'the privacy and credit scan found errors or warnings (see above)' }
  Remove-Item -LiteralPath $metaDir.FullName -Recurse -ErrorAction SilentlyContinue
  & node (Join-Path $here 'links.mjs') $repo; if ($LASTEXITCODE) { Fail 'broken links (see above)' }
  foreach ($command in $checks) { Write-Host "> $command"; & pwsh -NoProfile -Command $command; if ($LASTEXITCODE) { Fail "check failed: $command" } }
  if (-not $dirtyBefore -and (git status --porcelain)) { Fail 'the checks changed or created files (stale generated files in the commit, or a missing .gitignore entry)' }
  foreach ($a in $assets) { if (-not (Test-Path -LiteralPath (Join-Path $repo $a))) { Fail "release asset $a is missing" } }
  if ($notesFile -and -not (Test-Path -LiteralPath $notesFile)) { Fail "release notes $notesFile are missing" }
  if ($about.Length -gt 350) { Fail 'the About text is longer than 350 characters' }
  if ($topics.Count -gt 20) { Fail 'GitHub allows at most 20 topics' }
  foreach ($t in $topics) { if ($t -cnotmatch '\A[a-z0-9][a-z0-9-]{0,49}\z') { Fail "topic '$t' must be lowercase letters, numbers and hyphens, at most 50 characters" } }
  $auth = gh auth status 2>&1 | Out-String
  if ($LASTEXITCODE) { Fail 'gh is not signed in. The owner runs: gh auth login'; $global:LASTEXITCODE = 0 }
  else {
    $login = gh api user -q .login
    if ($login -ne $owner) { Write-Warning "gh is signed in as $login, not $owner; that is only right if $owner is an organisation $login can create repositories in" }
    if ((Test-Path .github/workflows) -and $auth -notmatch "'workflow'") { Fail "the gh login lacks the workflow scope, needed to push .github/workflows (the owner runs: gh auth refresh -s workflow)" }
    $state = RepoState
    if ($state -eq 'PUBLIC') { Fail "$slug already exists and is public" }
    Write-Host "Repository on GitHub: $(if ($state -eq 'NONE') { 'does not exist yet' } else { $state })"
  }
  if ($script:failures.Count) {
    Write-Host "`nPREFLIGHT FAILED ($($script:failures.Count)):" -ForegroundColor Red
    foreach ($f in $script:failures) { Write-Host "  - $f" -ForegroundColor Red }
    exit 1
  }
  Write-Host 'Preflight passed.' -ForegroundColor Green
}

function PushPrivate {
  Need-Approval
  Need-Origin -Optional
  Step "Create $slug as a PRIVATE repository and push $branch"
  $state = RepoState
  if ($state -eq 'NONE') {
    $create = @('repo', 'create', $slug, '--private')
    if (-not (Get-OriginPushUrls).Count) { $create += @('--source', '.', '--remote', 'origin') }
    if ($about) { $create += @('--description', $about) }
    Run gh @create
  }
  elseif ($state -ne 'PRIVATE') { throw "$slug already exists and is $state; stopping." }
  if (-not (Get-OriginPushUrls).Count) { Run git remote add origin "https://github.com/$slug.git" }
  Need-Origin
  Run git push -u origin "refs/heads/$($branch):refs/heads/$branch"
}

function WaitCi {
  Step 'Wait for CI on the pushed commit'
  if (-not (Test-Path .github/workflows)) { Write-Host 'No workflows in .github/workflows; nothing to wait for.'; return }
  $sha = git rev-parse HEAD; $id = $null
  foreach ($i in 1..30) {
    $id = gh run list --repo $slug --commit $sha --limit 1 --json databaseId -q '.[0].databaseId'
    if ($id) { break }; Start-Sleep -Seconds 6
  }
  if (-not $id) { throw "No workflow run appeared for $sha. Check https://github.com/$slug/actions ; the repo is still private." }
  gh run watch $id --repo $slug --exit-status --interval 15
  if ($LASTEXITCODE) { throw "CI failed (run $id): https://github.com/$slug/actions/runs/$id . The repo is still private. Fix, amend the commit, then run -Stage repush and -Stage ci." }
  Write-Host 'CI passed.' -ForegroundColor Green
}

# Public only after CI passed on the commit that is there, even when this stage is run on its own.
function Need-CiPassed {
  if (-not (Test-Path .github/workflows)) { return }
  $sha = git rev-parse HEAD
  $runs = @(gh run list --repo $slug --commit $sha --json status,conclusion | ConvertFrom-Json)
  $ok = @($runs | Where-Object { $_.status -eq 'completed' -and $_.conclusion -eq 'success' })
  if (-not $runs.Count -or $ok.Count -ne $runs.Count) { throw "CI has not passed on $sha (runs: $($runs.Count), passed: $($ok.Count)). Run -Stage ci first; the repository stays private." }
}

function GoPublic {
  Need-Approval
  Need-Origin
  Step "Make $slug public and apply its settings"
  Need-CiPassed
  Run gh repo edit $slug --visibility public --accept-visibility-change-consequences
  $edit = @('repo', 'edit', $slug)
  if ($about) { $edit += @('--description', $about) }
  if ($website) { $edit += @('--homepage', $website) }
  if ($null -ne $s.issues) { $edit += "--enable-issues=$("$($s.issues)".ToLower())" }
  if ($null -ne $s.wiki) { $edit += "--enable-wiki=$("$($s.wiki)".ToLower())" }
  if ($null -ne $s.projects) { $edit += "--enable-projects=$("$($s.projects)".ToLower())" }
  if ($null -ne $s.discussions) { $edit += "--enable-discussions=$("$($s.discussions)".ToLower())" }
  if ($s.deleteBranchOnMerge) { $edit += '--delete-branch-on-merge' }
  if ($topics.Count) { $edit += @('--add-topic', ($topics -join ',')) }
  if (-not (Retry 'applying the description, topics and settings' { gh @edit })) { throw "The repository is public but its settings were not applied. Run -Stage public again." }
  foreach ($l in $labels) { if (-not (Retry "label $($l.name)" { gh label create $l.name --repo $slug --color $l.color --description "$($l.description)" --force })) { Write-Warning "label $($l.name) was not created" } }
  if ($s.privateVulnerabilityReporting) {
    if (-not (Retry 'private vulnerability reporting' { gh api -X PUT "repos/$slug/private-vulnerability-reporting" })) { Write-Warning 'Could not turn on private vulnerability reporting; turn it on under Settings > Advanced Security.' }
  }
}

function Release {
  Need-Approval
  if (-not $tag) { Write-Host 'No tag in the config; no release.'; return }
  Need-Origin
  Step "Publish release $tag"
  Run git push origin "refs/tags/$($tag):refs/tags/$tag"
  $rel = @('release', 'create', $tag, '--repo', $slug, '--verify-tag', '--latest', '--title', $title)
  if ($notesFile) { $rel += @('--notes-file', $notesFile) } else { $rel += '--generate-notes' }
  $rel += $assets
  Run gh @rel
}

function Verify {
  Step "Read back what is live on $slug"
  $r = gh repo view $slug --json visibility,description,homepageUrl,repositoryTopics,defaultBranchRef,licenseInfo,hasIssuesEnabled,hasWikiEnabled | ConvertFrom-Json
  $commits = gh api "repos/$slug/commits?per_page=5" | ConvertFrom-Json
  $contributors = (gh api "repos/$slug/contributors" | ConvertFrom-Json).login -join ', '
  $out = [ordered]@{
    Visibility = $r.visibility; Branch = $r.defaultBranchRef.name; License = $r.licenseInfo.key; Description = $r.description; Website = $r.homepageUrl
    Topics = ($r.repositoryTopics.name -join ', '); Issues = $r.hasIssuesEnabled; Wiki = $r.hasWikiEnabled
    Commits = $commits.Count; Author = $commits[0].commit.author.name; Contributors = $contributors
  }
  if ($tag) { $rel = gh release view $tag --repo $slug --json name,isDraft,assets | ConvertFrom-Json; $out.Release = $rel.name; $out.Assets = ($rel.assets.name -join ', ') }
  # GitHub's own rendering of the README on the live repository: count what should be there.
  $html = gh api "repos/$slug/readme" -H 'Accept: application/vnd.github.html' | Out-String
  $out.ReadmeRender = "{0} images, {1} alerts, {2} details blocks" -f ([regex]::Matches($html, '<img ')).Count, ([regex]::Matches($html, 'markdown-alert-title')).Count, ([regex]::Matches($html, '<details')).Count
  [pscustomobject]$out | Format-List
  if ($contributors -and $contributors -ne $owner) { Write-Warning "contributors are '$contributors', expected only $owner (GitHub can take a while to update this list)" }
  "Repo:    https://github.com/$slug"
  if ($tag) { "Release: https://github.com/$slug/releases/tag/$tag" }
  if ($social) { "One step is manual (GitHub has no API for it): Settings > General > Social preview > upload $social" }
}

function Repush {
  Need-Approval
  Need-Origin
  Step 'Recovery: re-push the amended commit while the repo is private'
  if ((RepoState) -ne 'PRIVATE') { throw "$slug is not private; repush is only for a failed CI run before going public." }
  if ($tag) {
    # Keep a multi-line tag message intact: git returns it as several lines.
    $message = (git for-each-ref --format='%(contents)' "refs/tags/$tag") -join "`n"
    if (-not $message.Trim()) { $message = $tag }
    $file = New-TemporaryFile
    [IO.File]::WriteAllText($file.FullName, $message)
    Run git tag -f -a --cleanup=verbatim $tag -F $file.FullName
    Remove-Item $file
  }
  # The amended commit is checked like the first one (scan, identity, checks) before it replaces the pushed one.
  Preflight
  Run git push --force-with-lease origin "refs/heads/$($branch):refs/heads/$branch"
  Write-Host 'Pushed. Now run -Stage ci, then -Stage public and -Stage release.'
}

switch ($Stage) {
  'preflight' { Preflight }
  'private' { PushPrivate }
  'ci' { WaitCi }
  'public' { GoPublic }
  'release' { Release }
  'verify' { Verify }
  'repush' { Repush }
  'all' { Need-Approval; Preflight; PushPrivate; WaitCi; GoPublic; Release; Verify }
}
