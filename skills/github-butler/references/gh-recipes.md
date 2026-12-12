# gh command recipes for publishing

Marks: **verified** = ran against GitHub on 2026-12-12 (gh 2.93) while publishing a real repository with the script `publish.ps1` was generalised from. **doc** = from `gh help` or GitHub's documentation, not run. Replace `owner/name`, `vX.Y.Z` and file names.

Every command here that changes GitHub runs only after the owner approves publishing that repository in chat.

## Sign-in and scopes

- `gh auth status` shows the account and the token scopes. **verified** Pushing files under `.github/workflows/` needs the `workflow` scope. A token with only `gist, read:org, repo` lacked it. The owner runs `gh auth refresh -s workflow` and signs in themselves; an agent never types credentials.
- `gh api user -q .login` gives the signed-in login. Compare it with the owner in the slug.

## Does the repository exist?

- **verified** `gh repo view owner/name --json visibility -q .visibility` prints `PRIVATE` or `PUBLIC`. For a repository that does not exist, it fails with "Could not resolve to a Repository"; the scripts treat that as NONE. Stop if it is already public, or exists when you expected it not to.

## Create private and push

- **verified** (offline, against a local remote) Push only to the approved repository. A cloned project's `origin` is often the upstream, and `gh repo create --remote origin` cannot replace an existing origin, so the scripts read `git remote get-url origin` and stop unless it is missing or is `github.com/<owner>/<name>`. They push full refspecs (`refs/heads/main:refs/heads/main`, `refs/tags/vX.Y.Z:refs/tags/vX.Y.Z`) and refuse tag or branch names that start with `-`, because a tag named `--mirror` turned `git push origin <tag>` into a mirror push that deleted a branch.

- **verified** `gh repo create owner/name --private --source . --remote origin --description "..."`, then `git push -u origin main`. It worked first time, in about 8 seconds.

## Wait for CI

- **verified** Find the run for the pushed commit with `gh run list --repo owner/name --commit <sha> --limit 1 --json databaseId -q '.[0].databaseId'`. Retry for up to a few minutes, because the run appears a few seconds after the push.
- **verified** Then `gh run watch <id> --repo owner/name --exit-status --interval 15`. It exits non-zero when the run fails. A small Node matrix (3 versions x 2 operating systems) finished in about 45 seconds.

## Go public and apply settings

- **verified** `gh repo edit owner/name --visibility public --accept-visibility-change-consequences`. The second flag is required.
- **verified** `gh repo edit owner/name --description "..." --homepage <url> --enable-issues --enable-wiki=false --enable-projects=false --enable-discussions=false --delete-branch-on-merge --add-topic a,b,c`.
- **verified** **Right after the visibility change, GitHub can answer `HTTP 403: Repository has been locked` for a few seconds.** `gh label create` failed this way and worked on a retry (reports say 15 seconds to about two minutes later). Retry calls made straight after the change with a backoff of 10 to 30 seconds, for up to about two minutes, and report anything that still fails. The publish scripts do.
- **verified** Labels: `gh label create <name> --repo owner/name --color 0E8A16 --description "..." --force`. `--force` updates an existing label.
- **verified** Private vulnerability reporting: `gh api -X PUT repos/owner/name/private-vulnerability-reporting`. Check it with `gh api repos/owner/name/private-vulnerability-reporting -q .enabled`, which should print `true`.
- **doc** Topics: at most 20, lowercase letters, numbers and hyphens, at most 50 characters each. About text: at most 350 characters.
- **doc** The social preview image has no API. Upload it by hand under Settings > General > Social preview (1280 x 640 px recommended).

## Release

- **verified** `git push origin vX.Y.Z`, then `gh release create vX.Y.Z --repo owner/name --verify-tag --latest --title "name X.Y.Z" --notes-file release-notes.md dist/a.zip dist/b.zip`. `--verify-tag` refuses to create a tag on the server if the push did not arrive.
- **verified** `https://github.com/owner/name/releases/latest/download/<asset>` answered HTTP 200 straight away.

## Verify by reading back

- **verified** `gh repo view owner/name --json visibility,description,homepageUrl,repositoryTopics,defaultBranchRef,licenseInfo,hasIssuesEnabled,hasWikiEnabled`.
- **verified** Check that `gh api repos/owner/name/contributors -q '.[].login'` lists the owner only. **doc**: the list can lag behind a push.
- `gh api "repos/owner/name/commits?per_page=5" -q '.[].commit.author.name'`.
- `gh release view vX.Y.Z --repo owner/name --json name,isDraft,assets`.
- **verified** `gh api repos/owner/name/readme -H "Accept: application/vnd.github.html"` returns the README exactly as the site renders it. Count images, alerts and details blocks, and check the credit line.

## Recovery: CI failed while private

The repository stays private. Fix the problem locally, then:
1. `git commit --amend -F <message file>` (keep one commit).
2. Move the tag to the new commit, keeping its message: `git tag -f -a vX.Y.Z -m "<same message>"`. The tag has not been pushed yet in this flow.
3. `git push --force-with-lease origin main`. This is only acceptable because nobody else has the private repository yet.
4. Watch CI again; go public only when it is green.
The scripts do steps 2 and 3 as `-Stage repush` / `--stage repush`, and run the full preflight again in between, so the amended commit is scanned before it is pushed. **Not yet run live.**

## Later releases (the repository is already public)

**verified** (a patch release on 2026-12-12): never amend or force-push once the repository is public.
1. Bump the version everywhere it is written (package manifest, `SKILL.md` metadata, plugin manifests) and add a dated CHANGELOG section.
2. Rebuild anything generated, then make a new commit with the same identity and no AI trailer, and `git tag -a vX.Y.Z -m "..."`.
3. Rehearse, then `git push origin main` and wait for CI with the two commands under "Wait for CI".
4. Then `git push origin vX.Y.Z` and `gh release create ...` as above.
The publish scripts are for the first release. Their preflight stops when the repository is already public.

## Shell traps

- **verified** Never pipe a stage to `tail` or `Out-Null` when stages are chained. The pipeline's exit code becomes `tail`'s, so a failure does not stop the chain. A failed label step once went unnoticed this way. Check `$LASTEXITCODE` (PowerShell) or use `set -o pipefail` (bash).
- **verified** From Git Bash on Windows, write API paths without a leading slash (`gh api markdown`, `gh api repos/...`). Git Bash rewrites `/x` into a Windows path.
- **verified** In bash heredocs and `node -e` strings, `\\b` became a backspace character once and a test silently passed. Write test scripts to files instead.
- **verified** In Windows PowerShell 5, `> file` corrupts binary output (it re-encodes text). Use `pwsh`, or write files from the tool itself.
