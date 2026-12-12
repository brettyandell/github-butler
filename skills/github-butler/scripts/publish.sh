#!/usr/bin/env bash
# github-butler publish: one-approval pipeline for a repository's first public release on GitHub.
#
#   bash publish.sh --config <publish.json> --stage preflight
#   bash publish.sh --config <publish.json> --stage all --approve <owner/name>
#
# Stages, in order: preflight (local checks, the config's check commands, read-only gh calls), private
# (create the repo PRIVATE and push the branch), ci (wait for the workflow run on that commit), public
# (check CI passed on HEAD, make it public, apply description, topics and settings), release (push the tag,
# publish the release), verify (read everything back). all = every stage in order. repush = the recovery
# path when CI fails while the repo is still private: after fixing and amending the commit, it moves the tag,
# runs preflight again and force-pushes the branch with a lease.
#
# Every stage except preflight, ci and verify changes GitHub, and runs only with --approve set to the same
# owner/name as the config. Pass it only after the owner has approved publishing THAT repository in chat.
# Those stages also stop unless the remote "origin" is missing or is github.com/<owner/name>.
# The repo stays private when preflight or CI fails. Needs git, gh and Node.js 18+ (to read the config).
# Status (2026-12-12): the project-specific script this one was generalised from ran every GitHub stage
# live once. This generalised version: preflight run, signed in, on test repositories and on github-butler
# itself; the approval and origin guards tested offline; GitHub stages not yet run live.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
config=''; stage=''; approve=''
while [ $# -gt 0 ]; do
  case "$1" in
    --config) config="${2:-}"; shift 2 ;;
    --stage) stage="${2:-}"; shift 2 ;;
    --approve) approve="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,20s/^# \{0,1\}//p' "$0"; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
case "$stage" in preflight|all|private|ci|public|release|verify|repush) ;; *) echo "--stage is preflight, all, private, ci, public, release, verify or repush" >&2; exit 2 ;; esac
[ -f "$config" ] || { echo "--config must name the publish.json file" >&2; exit 2; }
config="$(cd "$(dirname "$config")" && pwd)/$(basename "$config")"

# cfg <key> [default]: a value from the config. Arrays come out one item per line; objects as JSON.
# Relative paths in "repo", "notesFile" and "scanConfig" are resolved from the config's folder by cfgpath.
cfg() {
  node -e '
    const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    let v = process.argv[2].split(".").reduce((o, k) => (o == null ? undefined : o[k]), c);
    if (v === undefined || v === null || v === "") v = process.argv[3] ?? "";
    if (Array.isArray(v)) v = v.map((x) => (typeof x === "object" ? JSON.stringify(x) : x)).join("\n");
    else if (typeof v === "object") v = JSON.stringify(v);
    process.stdout.write(String(v));' "$config" "$1" "${2:-}"
}
cfgpath() { local p; p="$(cfg "$1" "${2:-}")"; [ -z "$p" ] && return 0; node -e 'process.stdout.write(require("path").resolve(require("path").dirname(process.argv[1]), process.argv[2]))' "$config" "$p"; }

slug="$(cfg slug)"
[[ "$slug" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "The config needs slug: owner/name (got '$slug')." >&2; exit 2; }
owner="${slug%%/*}"; name="${slug#*/}"
case "$owner" in .|..) echo "The slug's owner cannot be '$owner'." >&2; exit 2 ;; esac
case "$name" in .|..) echo "The slug's name cannot be '$name'." >&2; exit 2 ;; esac
repo="$(cfgpath repo .)"
tag="$(cfg tag)"
branch="$(cfg branch main)"
title="$(cfg title "$name $tag")"
notes="$(cfgpath notesFile)"
about="$(cfg about)"
website="$(cfg website)"
topics="$(cfg topics)"
expect_commits="$(cfg expectCommits 1)"
[[ "$expect_commits" =~ ^[0-9]+$ ]] || { echo "expectCommits must be a whole number (got '$expect_commits')." >&2; exit 2; }
id_name="$(cfg identity.name)"; id_email="$(cfg identity.email)"
scan_config="$(cfgpath scanConfig)"
social="$(cfg socialPreview)"
# Read loops instead of mapfile, and ${a[@]+...} for arrays that may be empty: macOS ships bash 3.2.
lines() { local line; while IFS= read -r line; do [ -n "$line" ] && printf '%s\n' "$line"; done < <(cfg "$1"; echo); }
assets=(); while IFS= read -r x; do assets+=("$x"); done < <(lines assets)
executables=(); while IFS= read -r x; do executables+=("$x"); done < <(lines executables)
checks=(); while IFS= read -r x; do checks+=("$x"); done < <(lines checks)
[ -d "$repo/.git" ] || { echo "$repo is not a git repository." >&2; exit 2; }
cd "$repo"

# A tag or branch that starts with "-" would be read as an option by git push (a tag "--mirror" once
# deleted a branch on a test remote). Refuse anything git would not accept as a ref name.
case "$branch" in -*) echo "branch '$branch' cannot start with '-'." >&2; exit 2 ;; esac
git check-ref-format --branch "$branch" >/dev/null 2>&1 || { echo "branch '$branch' is not a valid branch name." >&2; exit 2; }
if [ -n "$tag" ]; then
  case "$tag" in -*) echo "tag '$tag' cannot start with '-'." >&2; exit 2 ;; esac
  git check-ref-format "refs/tags/$tag" || { echo "tag '$tag' is not a valid tag name." >&2; exit 2; }
fi

step() { printf '\n== %s\n' "$1"; }
# Preflight collects every failure and reports them together, so one run lists everything to fix.
failures=()
fail() { failures+=("$1"); echo "FAIL $1" >&2; }
need_approval() { [ "$approve" = "$slug" ] || { echo "This stage changes GitHub. Run it only after the owner approved publishing $slug in chat, with --approve $slug." >&2; exit 1; }; }
lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
# owner/name for a github.com URL, or "?<url>" for anything else.
url_slug() {
  local url low; url="${1%/}"; url="${url%.git}"; low="$(lower "$url")"
  case "$low" in
    https://github.com/*) printf '%s' "${url:19}" ;;
    http://github.com/*) printf '%s' "${url:18}" ;;
    git@github.com:*) printf '%s' "${url:15}" ;;
    ssh://git@github.com/*) printf '%s' "${url:21}" ;;
    *) printf '?%s' "$url" ;;
  esac
}
# Nothing when there is no origin; otherwise one line per URL git would push origin to.
origin_push_urls() { git remote get-url origin >/dev/null 2>&1 || return 0; git remote get-url --push --all origin; }
# The approval is for $slug: never push anywhere else. That covers an origin that is a cloned project's upstream,
# a separate push URL (pushurl) and url.<x>.pushInsteadOf / insteadOf rewrites, which all change where git pushes.
need_origin() {
  local urls url
  urls="$(origin_push_urls)"
  if [ -z "$urls" ]; then
    [ "${1:-}" = optional ] && return 0
    echo "There is no origin remote. Run --stage private first." >&2; exit 1
  fi
  while IFS= read -r url; do
    [ "$(lower "$(url_slug "$url")")" = "$(lower "$slug")" ] || { echo "origin pushes to '$url', not github.com/$slug. Nothing was pushed. Fix the remote (git remote set-url origin https://github.com/$slug.git; git remote set-url --push origin https://github.com/$slug.git) or the config." >&2; exit 1; }
  done <<< "$urls"
  if git config --get-regexp '^url\..*\.(push)?insteadof$' >/dev/null 2>&1; then
    echo "git has url.<x>.insteadOf or pushInsteadOf rewrites configured (git config --get-regexp '^url'), which can send a push somewhere else. Nothing was pushed. Remove them for this repository first." >&2; exit 1
  fi
}
repo_state() { gh repo view "$slug" --json visibility -q .visibility 2>/dev/null || echo NONE; }
setting() { cfg "settings.$1"; }
# GitHub can answer "HTTP 403: Repository has been locked" for a few seconds after a visibility change
# (seen 2026-12-12: label creation failed, then worked on a retry up to about two minutes later). Calls made right after it retry.
retry() {
  local what="$1" wait; shift
  for wait in 0 10 20 30 30 30; do
    if [ "$wait" -gt 0 ]; then echo "  $what failed; retrying in $wait s (a repository can be locked briefly after a visibility change)" >&2; sleep "$wait"; fi
    "$@" && return 0
  done
  return 1
}

preflight() {
  step "Preflight for $slug (local checks, the config's check commands, read-only gh calls; nothing is changed on GitHub)"
  [ "$(git branch --show-current)" = "$branch" ] || fail "the branch is not $branch"
  local dirty_before=''; [ -n "$(git status --porcelain)" ] && dirty_before=1
  [ -z "$dirty_before" ] || fail 'the working tree is not clean (commit or ignore everything first)'
  local count; count="$(git rev-list --count HEAD)"
  if [ "$expect_commits" -gt 0 ] && [ "$count" -ne "$expect_commits" ]; then fail "expected $expect_commits commit(s), found $count"; fi
  if [ -n "$tag" ]; then
    if ! git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then fail "tag $tag is missing (git tag -a $tag -m \"...\")"
    elif [ "$(git rev-parse "refs/tags/$tag^{commit}")" != "$(git rev-parse HEAD)" ]; then fail "tag $tag does not point at HEAD"
    else [ "$(git cat-file -t "refs/tags/$tag")" = tag ] || echo "warning: tag $tag is a lightweight tag; an annotated tag (git tag -a) carries a date and message" >&2
    fi
  fi
  if [ -n "$id_name" ]; then
    local want="$id_name <$id_email>" who
    while IFS= read -r who; do [ "$who" = "$want" ] || fail "a commit is authored or committed by $who, expected $want"; done < <(git log --format='%an <%ae>%n%cn <%ce>' | sort -u)
    true
  fi
  local url
  while IFS= read -r url; do [ -z "$url" ] && continue; [ "$(lower "$(url_slug "$url")")" = "$(lower "$slug")" ] || fail "origin pushes to '$url', not github.com/$slug"; done < <(origin_push_urls)
  if git config --get-regexp '^url\..*\.(push)?insteadof$' >/dev/null 2>&1; then fail "git has url.<x>.insteadOf or pushInsteadOf rewrites configured, which can send a push somewhere else"; fi
  local f
  for f in ${executables[@]+"${executables[@]}"}; do [ -z "$f" ] && continue; git ls-files -s -- "$f" | grep -q '^100755 ' || fail "$f is not executable in git (git add --chmod=+x $f)"; done
  # --strict: warnings (an email address, AI-credit wording) fail the gate too. Allow what is meant in the scan config.
  local scan=(node "$here/scan.mjs" "$repo" --strict)
  [ -n "$scan_config" ] && scan+=(--config "$scan_config")
  [ -n "$id_name" ] && scan+=(--expect-author "$id_name <$id_email>")
  # The release notes and the About text are published too.
  [ -n "$notes" ] && [ -f "$notes" ] && scan+=(--text-file "$notes")
  local meta; meta="$(mktemp -d)/about-title-topics.txt"; printf '%s\n%s\n%s\n' "$title" "$about" "$topics" > "$meta"; scan+=(--text-file "$meta")
  "${scan[@]}" || fail 'the privacy and credit scan found errors or warnings (see above)'
  rm -rf -- "$(dirname "${meta:?}")"
  node "$here/links.mjs" "$repo" || fail 'broken links (see above)'
  local command
  for command in ${checks[@]+"${checks[@]}"}; do [ -z "$command" ] && continue; echo "> $command"; bash -c "$command" || fail "check failed: $command"; done
  if [ -z "$dirty_before" ] && [ -n "$(git status --porcelain)" ]; then fail 'the checks changed or created files (stale generated files in the commit, or a missing .gitignore entry)'; fi
  for f in ${assets[@]+"${assets[@]}"}; do [ -z "$f" ] && continue; [ -e "$f" ] || fail "release asset $f is missing"; done
  if [ -n "$notes" ] && [ ! -f "$notes" ]; then fail "release notes $notes are missing"; fi
  [ "${#about}" -le 350 ] || fail 'the About text is longer than 350 characters'
  local n=0 t
  while IFS= read -r t; do [ -z "$t" ] && continue; n=$((n + 1)); [[ "$t" =~ ^[a-z0-9][a-z0-9-]{0,49}$ ]] || fail "topic '$t' must be lowercase letters, numbers and hyphens, at most 50 characters"; done <<< "$topics"
  [ "$n" -le 20 ] || fail 'GitHub allows at most 20 topics'
  local auth login state
  if ! auth="$(gh auth status 2>&1)"; then fail 'gh is not signed in. The owner runs: gh auth login'
  else
    login="$(gh api user -q .login)"
    [ "$login" = "$owner" ] || echo "warning: gh is signed in as $login, not $owner; that is only right if $owner is an organisation $login can create repositories in" >&2
    if [ -d .github/workflows ] && ! grep -q "'workflow'" <<< "$auth"; then fail "the gh login lacks the workflow scope, needed to push .github/workflows (the owner runs: gh auth refresh -s workflow)"; fi
    state="$(repo_state)"
    [ "$state" != PUBLIC ] || fail "$slug already exists and is public"
    echo "Repository on GitHub: $([ "$state" = NONE ] && echo 'does not exist yet' || echo "$state")"
  fi
  if [ "${#failures[@]}" -gt 0 ]; then
    printf '\nPREFLIGHT FAILED (%s):\n' "${#failures[@]}" >&2
    printf '  - %s\n' "${failures[@]}" >&2
    exit 1
  fi
  echo 'Preflight passed.'
}

push_private() {
  need_approval
  need_origin optional
  step "Create $slug as a PRIVATE repository and push $branch"
  local state; state="$(repo_state)"
  if [ "$state" = NONE ]; then
    local create=(gh repo create "$slug" --private)
    if [ -z "$(origin_push_urls)" ]; then create+=(--source . --remote origin); fi
    [ -n "$about" ] && create+=(--description "$about")
    "${create[@]}"
  elif [ "$state" != PRIVATE ]; then echo "$slug already exists and is $state; stopping." >&2; exit 1
  fi
  [ -n "$(origin_push_urls)" ] || git remote add origin "https://github.com/$slug.git"
  need_origin
  git push -u origin "refs/heads/$branch:refs/heads/$branch"
}

wait_ci() {
  step 'Wait for CI on the pushed commit'
  [ -d .github/workflows ] || { echo 'No workflows in .github/workflows; nothing to wait for.'; return 0; }
  local sha id='' i
  sha="$(git rev-parse HEAD)"
  for i in $(seq 1 30); do
    id="$(gh run list --repo "$slug" --commit "$sha" --limit 1 --json databaseId -q '.[0].databaseId')"
    [ -n "$id" ] && break; sleep 6
  done
  [ -n "$id" ] || { echo "No workflow run appeared for $sha. Check https://github.com/$slug/actions ; the repo is still private." >&2; exit 1; }
  gh run watch "$id" --repo "$slug" --exit-status --interval 15 || { echo "CI failed (run $id): https://github.com/$slug/actions/runs/$id . The repo is still private. Fix, amend the commit, then run --stage repush and --stage ci." >&2; exit 1; }
  echo 'CI passed.'
}

# Public only after CI passed on the commit that is there, even when this stage is run on its own.
ci_passed() {
  [ -d .github/workflows ] || return 0
  local sha total ok
  sha="$(git rev-parse HEAD)"
  total="$(gh run list --repo "$slug" --commit "$sha" --json status -q 'length')"
  ok="$(gh run list --repo "$slug" --commit "$sha" --json status,conclusion -q '[.[] | select(.status == "completed" and .conclusion == "success")] | length')"
  [ "${total:-0}" -gt 0 ] && [ "$total" = "$ok" ] || { echo "CI has not passed on $sha (runs: ${total:-0}, passed: ${ok:-0}). Run --stage ci first; the repository stays private." >&2; exit 1; }
}

go_public() {
  need_approval
  need_origin
  step "Make $slug public and apply its settings"
  ci_passed
  gh repo edit "$slug" --visibility public --accept-visibility-change-consequences
  local edit=(gh repo edit "$slug") v
  [ -n "$about" ] && edit+=(--description "$about")
  [ -n "$website" ] && edit+=(--homepage "$website")
  for v in issues wiki projects discussions; do local x; x="$(setting "$v")"; [ -n "$x" ] && edit+=("--enable-$v=$x"); done
  [ "$(setting deleteBranchOnMerge)" = true ] && edit+=(--delete-branch-on-merge)
  [ -n "$topics" ] && edit+=(--add-topic "$(paste -sd, - <<< "$topics")")
  retry 'applying the description, topics and settings' "${edit[@]}" || { echo "The repository is public but its settings were not applied. Run --stage public again." >&2; exit 1; }
  local label
  while IFS= read -r label; do
    [ -z "$label" ] && continue
    retry "a label" gh label create "$(node -pe 'JSON.parse(process.argv[1]).name' "$label")" --repo "$slug" --color "$(node -pe 'JSON.parse(process.argv[1]).color' "$label")" \
      --description "$(node -pe 'JSON.parse(process.argv[1]).description || ""' "$label")" --force || echo "warning: a label was not created" >&2
  done < <(cfg labels)
  if [ "$(setting privateVulnerabilityReporting)" = true ]; then
    retry 'private vulnerability reporting' gh api -X PUT "repos/$slug/private-vulnerability-reporting" || echo 'warning: could not turn on private vulnerability reporting; turn it on under Settings > Advanced Security.' >&2
  fi
}

release() {
  need_approval
  [ -n "$tag" ] || { echo 'No tag in the config; no release.'; return 0; }
  need_origin
  step "Publish release $tag"
  git push origin "refs/tags/$tag:refs/tags/$tag"
  local rel=(gh release create "$tag" --repo "$slug" --verify-tag --latest --title "$title")
  if [ -n "$notes" ]; then rel+=(--notes-file "$notes"); else rel+=(--generate-notes); fi
  local a; for a in ${assets[@]+"${assets[@]}"}; do [ -n "$a" ] && rel+=("$a"); done
  "${rel[@]}"
}

verify() {
  step "Read back what is live on $slug"
  gh repo view "$slug" --json visibility,description,homepageUrl,repositoryTopics,defaultBranchRef,licenseInfo,hasIssuesEnabled,hasWikiEnabled
  echo; echo "Latest commits: $(gh api "repos/$slug/commits?per_page=5" -q '[.[] | .commit.author.name] | join(", ")')"
  local contributors; contributors="$(gh api "repos/$slug/contributors" -q '[.[].login] | join(", ")')"
  echo "Contributors: $contributors"
  [ "$contributors" = "$owner" ] || echo "warning: contributors are '$contributors', expected only $owner (GitHub can take a while to update this list)" >&2
  # GitHub's own rendering of the README on the live repository: count what should be there.
  local html; html="$(gh api "repos/$slug/readme" -H 'Accept: application/vnd.github.html')"
  echo "README as rendered: $(grep -o '<img ' <<< "$html" | wc -l) images, $(grep -o 'markdown-alert-title' <<< "$html" | wc -l) alerts, $(grep -o '<details' <<< "$html" | wc -l) details blocks"
  [ -n "$tag" ] && gh release view "$tag" --repo "$slug" --json name,isDraft,assets -q '"Release: \(.name)  draft: \(.isDraft)  assets: \([.assets[].name] | join(", "))"'
  echo "Repo:    https://github.com/$slug"
  [ -n "$tag" ] && echo "Release: https://github.com/$slug/releases/tag/$tag"
  [ -n "$social" ] && echo "One step is manual (GitHub has no API for it): Settings > General > Social preview > upload $social"
  return 0
}

repush() {
  need_approval
  need_origin
  step 'Recovery: re-push the amended commit while the repo is private'
  [ "$(repo_state)" = PRIVATE ] || { echo "$slug is not private; repush is only for a failed CI run before going public." >&2; exit 1; }
  if [ -n "$tag" ]; then
    local message; message="$(git tag -l --format='%(contents)' "refs/tags/$tag" 2>/dev/null || true)"
    [ -n "$message" ] || message="$(git for-each-ref --format='%(contents)' "refs/tags/$tag")"
    git tag -f -a --cleanup=verbatim "$tag" -m "${message:-$tag}"
  fi
  # The amended commit is checked like the first one (scan, identity, checks) before it replaces the pushed one.
  preflight
  git push --force-with-lease origin "refs/heads/$branch:refs/heads/$branch"
  echo 'Pushed. Now run --stage ci, then --stage public and --stage release.'
}

case "$stage" in
  preflight) preflight ;;
  private) push_private ;;
  ci) wait_ci ;;
  public) go_public ;;
  release) release ;;
  verify) verify ;;
  repush) repush ;;
  all) need_approval; preflight; push_private; wait_ci; go_public; release; verify ;;
esac
