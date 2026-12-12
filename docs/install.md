# Install

github-butler is a folder of instructions and scripts that an agent loads as a skill. Installing it copies `skills/github-butler` into your agent's skills folder. Nothing else on your computer changes, and there are no npm packages.

## 1. Check the prerequisites

| You need | Check it with |
|---|---|
| Node.js 18 or later | `node -v` |
| git | `git --version` |
| GitHub CLI, signed in | `gh auth status` |
| Chrome, Chromium or Edge | see below |

- **Node.js:** get it from [nodejs.org](https://nodejs.org). Every script needs it.
- **git:** get it from [git-scm.com](https://git-scm.com). On Windows, Git for Windows also gives you Git Bash.
- **GitHub CLI:** get it from [cli.github.com](https://cli.github.com), then run `gh auth login` yourself. The preview sends Markdown to GitHub's renderer under this login, and publishing uses it too. To publish a repository that has workflows, the login also needs the `workflow` scope: `gh auth refresh -s workflow`.
- **A browser:** only the preview and the LinkedIn slides need one. They look in the usual install folders: Chrome, Chromium or Edge in Program Files on Windows (Edge comes with Windows), `/Applications` on macOS, and `google-chrome`, `chromium` or `microsoft-edge` on the PATH on Linux. If yours is elsewhere, set `BROWSER_PATH` to the program.
- **Publishing only:** PowerShell 7 (`pwsh -v`) for `publish.ps1`, or bash 3.2 or later for `publish.sh`. Windows PowerShell 5.1 can run the installer but not `publish.ps1`.

## 2. Install

### Windows

In PowerShell, from the folder where you keep code:

```powershell
git clone https://github.com/brettyandell/github-butler
powershell -ExecutionPolicy Bypass -File .\github-butler\install.ps1
```

`-ExecutionPolicy Bypass` applies to this one run only. It is needed because Windows blocks downloaded scripts by default. The installer works in Windows PowerShell 5.1 and in PowerShell 7.

<p align="center"><img src="images/guide-install-windows.png" width="620" alt="Terminal: install.ps1 run twice in Windows PowerShell 5.1. The first run prints 'Installed to C:\Users\you\.claude\skills\github-butler'. The second, with -Target all, prints five 'Installed to' lines, one per agent folder. Both end with 'Start a new session to use it.'"></p>
<p align="center"><sub>A real run on Windows 10, with the home folder shown as C:\Users\you.</sub></p>

### macOS and Linux

```bash
git clone https://github.com/brettyandell/github-butler
bash ./github-butler/install.sh
```

The same command works in Git Bash on Windows.

<p align="center"><img src="images/guide-install-linux.png" width="620" alt="Terminal: install.sh run under WSL Ubuntu, once with no target and once with 'all'. Each run prints 'Installed to' lines under /home/you, then two notes that Node.js and gh were not found on that shell's PATH, then 'Start a new session to use it.'"></p>
<p align="center"><sub>A real run under WSL Ubuntu, home folder shown as /home/you. Node.js and gh were not on that shell's PATH, so the installer printed its two notes. The skill was still installed.</sub></p>

### Choose the agent

With no target, both installers install for Claude Code. Name another target to install for a different agent:

| Target | Skills folder, and the agent that reads it |
|---|---|
| `claude` | `~/.claude/skills`: Claude Code, in the terminal or the Code tab of the Claude desktop app (the default) |
| `agents` | `~/.agents/skills`: Codex and other agents that read this folder |
| `gemini` | `~/.gemini/skills`: Gemini CLI |
| `antigravity` | `~/.gemini/config/skills`: Google Antigravity |
| `copilot` | `~/.copilot/skills`: GitHub Copilot |
| `all` | every folder above |

The two installers take the target differently:

```powershell
.\github-butler\install.ps1 -Target gemini
.\github-butler\install.ps1 -Destination D:\agents\skills
```

```bash
bash ./github-butler/install.sh gemini
bash ./github-butler/install.sh /opt/agents/skills
```

The second line of each block installs to any other skills folder. It must be a full path: `~` is not expanded inside quotes, and `install.ps1` refuses it. The installer makes the folder if it does not exist, and creates `github-butler` inside it.

`install.ps1 -Help` and `install.sh --help` print the same list.

### As a Claude Code plugin (untested)

The repository is also a Claude Code plugin and its own marketplace (`.claude-plugin/`). In Claude Code this should be:

```text
/plugin marketplace add brettyandell/github-butler
/plugin install github-butler@github-butler
```

> [!NOTE]
> This route has not been tested, because the repository is not public yet. The installers above are the tested way.

## 3. Check that it worked

1. Start a **new** agent session. A session that was already open does not see new skills.
2. Ask: *"Do you have the github-butler skill? What can it do?"* The agent should name the four jobs: preview, prepare, publish and announce.
3. Then try it on a project: *"Preview how this repo will look on GitHub."*

To check the files yourself, look for `SKILL.md` in the skills folder. `Test-Path` prints `True` when it is there.

```powershell
Test-Path "$env:USERPROFILE\.claude\skills\github-butler\SKILL.md"
```

```bash
ls ~/.claude/skills/github-butler/SKILL.md
```

## Update

Pull the latest version, then run the installer again. It replaces the installed copy.

```bash
git -C github-butler pull
bash ./github-butler/install.sh
```

On Windows, run `install.ps1` instead, as in step 2. Use the same target as before. Start a new session afterwards.

## Uninstall

Delete the `github-butler` folder from the skills folder you installed to, for example `~/.claude/skills/github-butler` (`%USERPROFILE%\.claude\skills\github-butler` on Windows). Nothing else was installed. The clone can be deleted too; the installed copy does not use it.

## Install problems

**"running scripts is disabled on this system".**
Windows blocked `install.ps1`. Run it with `powershell -ExecutionPolicy Bypass -File .\github-butler\install.ps1`, as above.

**"Note: Node.js 18+ was not found" or "the GitHub CLI (gh) was not found".**
The skill is installed, but its scripts need these. Install them, or put them on the PATH. Under WSL with nvm, a new shell may not have loaded Node yet; run `. "$HOME/.nvm/nvm.sh"`.

**"-Destination must be a full path" / "Unknown target".**
Use one of the target names, or a full path such as `C:\agents\skills` or `/opt/agents/skills`. `install.sh` takes one target at most.

**"... contains the copy being installed from (this repo)".**
The repository was cloned straight into the skills folder as `github-butler`, and the installer will not delete its own source. Clone it somewhere else, for example your code folder, and run the installer from there.

**"... is inside the skill being installed".**
The destination is inside the clone. Choose a skills folder outside it.

**The agent does not know the skill.**
Start a new session. Check that `SKILL.md` is in the folder your agent reads (the table above). Agents other than Claude Code may need their skills feature turned on; see that agent's documentation.

**The preview says "No Chrome, Chromium or Edge was found."**
Install one, or set `BROWSER_PATH` to the browser program. More fixes are in [Troubleshooting](troubleshooting.md).

## Where it has been tested

- **Windows 10:** both installers, in PowerShell 7 and Windows PowerShell 5.1, and `install.sh` in Git Bash.
- **Linux:** `install.sh` under WSL Ubuntu.
- **macOS:** not run yet. CI is set up to run both installers on Linux, Windows and macOS after the first push; it has not run yet.

See the full [status list](README.md#tested-where).
