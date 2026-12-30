# Install Slopslap

Slopslap runs on your own Linux machine and reviews with the AI tool that is installed there. One command installs it, and you set it up in the browser. To work on Slopslap itself, read the [development setup](setup.md) instead.

**Read this first.** The [terms of the AI providers](adr/0021-use-installed-ai-tools.md#terms-of-the-providers) are not clear about automatic reviews with a subscription. Check them for your account first. An API key in Claude Code, or OpenRouter, avoids the question. Slopslap has the [Apache License 2.0](../README.md#license) and comes without a warranty.

## What you need

| | |
| --- | --- |
| System | Ubuntu 24.04 on x86_64. Other systems with systemd and glibc may work, but were not tested. |
| Memory and disk | At least 4 GB of memory and 10 GB of free space |
| Docker | [Docker Engine](https://docs.docker.com/engine/install/) with the Compose and Buildx plugins. Docker from Snap does not work. |
| User | Your normal user, who may use `sudo`. Not root. |
| AI | [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://github.com/openai/codex), which the setup can install and sign in to. Or a key for OpenRouter. |

You need no Node.js, no domain, and no open port. A [domain](#use-a-domain) is optional.

**On Windows with WSL:** Keep an Ubuntu window open while you use Slopslap. Without one, WSL can stop, and Slopslap stops with it. It starts again when you open Ubuntu, and then finds the changes that it missed.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/pratanflow/slopslap-code-review/main/deploy/linux/install.sh | sh
```

If something is missing, the installer names it and changes nothing. Otherwise it downloads Slopslap and opens the setup in your browser. If there are no finished images for this version or your processor, it builds them on your machine, which takes several minutes.

1. If no browser opens, such as over SSH, open the link that the installer prints. It proves that the server is yours, so do not share it before you have finished.
2. Follow the three [steps in the browser](setup.md#set-up-in-the-browser). They connect GitHub, choose the AI, and choose your repositories.

<img src="images/setup.png" alt="Setup page with three steps. The second lets you choose Claude Code, Codex, or OpenRouter, and a model" width="700">

### Open it from another computer

Slopslap only accepts connections from its own machine. On your other computer, open a tunnel and keep it open. Then use the same address in the browser there.

```sh
ssh -L 4400:localhost:4400 -L 4401:localhost:4401 <user>@<machine>
```

### Use a domain

With a domain, Slopslap opens from anywhere, with HTTPS. The internet must reach the machine for this. A rented server usually works. A computer at home or in WSL usually does not.

1. At your domain provider, add an A record, such as `slopslap.example.com`, that points to the public IP address of the machine.
2. Let the internet reach ports 80 and 443, in the firewall of your provider and in your router. No other program may use these ports.
3. In the dashboard, open **Settings**, enter the domain, and click **Use this domain**. Slopslap gets a certificate and renews it by itself. If that fails, the page shows the reason, and nothing changes.
4. Click **Copy it and open GitHub**, and add the address as another callback URL of your GitHub App. Without it, nobody can sign in at the domain.

The addresses on `localhost` keep working on the machine itself. Everybody can open the sign-in page at the domain, but people only see the repositories that GitHub allows them to see. Docker opens the two ports even if `ufw` blocks them.

A certificate from the real Let's Encrypt and a sign-in with the real GitHub at a domain were not tested yet.

## Use

| Command | What it does |
| --- | --- |
| `slopslap status` | Shows what runs, and the address |
| `slopslap setup-link` | Opens the setup link again, and shows it |
| `slopslap logs` | Shows the last log lines. Add `api`, `web`, `worker`, or `proxy`. |
| `slopslap restart` | Applies changes in the settings, and looks for the AI tools again |
| `slopslap update` | Installs the newest version. The [dashboard](#update) can do this, too. |
| `slopslap backup` | Saves an encrypted backup |
| `slopslap restore <file>` | Goes back to a backup |
| `slopslap domain <name>` | Uses a [domain](#use-a-domain). `slopslap domain off` stops this. |
| `slopslap uninstall` | Removes Slopslap, but keeps its data |

Under **Settings** in the dashboard, operators can also change the domain, the backups, and the other operators, restart Slopslap, and read its logs.

If the shell does not find `slopslap`, open a new terminal, or use `~/.local/bin/slopslap`. Slopslap starts with the machine.

### Update

When a new version is released, the operator sees a notice in the corner of the dashboard within about an hour. Click **Update now**. It takes a few minutes, and the notice shows the current step. If you close it, it stays closed until there is something new, and **Update available** in the sidebar opens it again. You can also run `slopslap update` in a terminal.

If you installed Slopslap before the dashboard had this button, run `slopslap update` in a terminal once. It asks for your password and installs the service that the button needs. The dashboard says so if a later version needs this again.

An update first downloads the new version while the current one keeps running. Then it saves a backup, migrates the database, and replaces the processes. A worker that is busy gets up to three minutes to finish. A review that does not finish continues afterwards.

- If the migration fails, the current version keeps running.
- If the new version does not start, the previous one starts again.

If the images cannot be downloaded, the update builds them. A build needs about 5 GB for a few minutes, and frees them at the end. If you installed Slopslap before 2026-12-30, Docker may still keep such files of earlier builds. To free them once, run `docker builder prune`. It also deletes such files of your other projects.

### Settings and backups

Everything except the database is in `~/.slopslap`.

| Path | Content |
| --- | --- |
| `config` | The settings in `settings.env`, all secrets, and the keys of the backups |
| `backups` | One encrypted file for each backup. Files older than 14 days are deleted with the next backup, and can no longer be restored. |
| `install.log` | Details of the last installation or update |
| `update` | The state and the messages of the last update, and of the last task from the settings |

**Copy `config` to a safe place once, away from the backups.** Without it, nobody can restore a backup. Whoever has both can read your data.

Slopslap saves a backup before each update. For daily ones, choose an hour under **Settings** in the dashboard. If the machine was off at that time, Slopslap catches up. Copy the files to another machine.

`slopslap restore` first saves the current data as a new backup. If the restore fails, nothing changes.

To move to another machine, copy `config` to `~/.slopslap/config` there, install Slopslap, and restore a backup. This was not tested.

### Recordings

Slopslap can show a confirmed defect in a short video, for example how a double click pays twice. It can also show what a pull request does, if you press **Record this change** in its report. This runs code of your pull requests, in a container without a network and without access to your files. It is off until you switch it on:

```sh
slopslap recordings on
```

This downloads another Docker image, which needs about 1.3 GB. Your user must be able to use Docker without `sudo`. Only JavaScript and TypeScript can be recorded, and pages only with React. Each video needs one or two more questions to the AI, and the report also shows the script that it ran.

- **Defects** are recorded during the review, at most three each time, so the review takes longer.
- **A change** is recorded only when somebody with write access presses the button. The AI also gets the title and the description of the pull request. The video replaces servers and databases, so it does not show that the whole application works.

Do not use this if you review pull requests of people whom you do not trust, because a container is no perfect boundary.

`slopslap recordings off` stops it and deletes the image. Existing videos stay.

### Other settings

Add these to `settings.env`, and run `slopslap restart`:

- `RESEND_API_KEY`, `ALERT_EMAIL_FROM`, and `ALERT_EMAIL_TO` for [alerts by email](setup.md#get-alerts-by-email)
- `OPERATOR_GITHUB_IDS` for more operators, who can only be removed here. Others are easier to add in the dashboard.
- `CLAUDE_CONFIG_DIR`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `CODEX_HOME`, or `CODEX_API_KEY`, if your AI tool needs them

To use other ports, set `SLOPSLAP_PORT` for the first installation. Slopslap uses this port and the next three:

```sh
curl -fsSL https://raw.githubusercontent.com/pratanflow/slopslap-code-review/main/deploy/linux/install.sh | SLOPSLAP_PORT=5400 sh
```

### Uninstall

`slopslap uninstall` keeps the database, the settings, and the backups. A new installation continues with them. To delete all of it, run `slopslap uninstall --delete-data`. The GitHub App stays in your account, so delete it on GitHub.

## Solve problems

| Problem | What to do |
| --- | --- |
| The dashboard does not find Claude Code or Codex | In a terminal where the command works, run `slopslap restart`. The worker then looks in the same places. |
| The page does not open from another computer | Open the [tunnel](#open-it-from-another-computer) for both ports. |
| The domain gets no certificate | The page shows what the certificate authority says. A timeout means that a firewall or router blocks port 80 or 443. A new DNS record can take an hour. |
| GitHub refuses the sign-in at the domain | Add the callback URL that **Settings** shows on `localhost` to the GitHub App. |
| The page stops opening on Windows with WSL | Open an Ubuntu window, and keep it open. Slopslap starts with it. |
| Slopslap does not start | Run `slopslap status` and `slopslap logs`. |
| The dashboard shows no new version | It asks once an hour, and only offers published releases. Run `slopslap logs worker` to see whether GitHub answers. |
| An update from the dashboard fails | The notice names the step. `~/.slopslap/update/output` and `~/.slopslap/install.log` have the details. |
| The update fails at the migration again | Run `slopslap restore` with the backup that the message names, and then `slopslap update`. |
| The setup link was lost | Run `slopslap setup-link`. |
| The sign-in to Claude Code or Codex ends at a page that does not load | The browser runs on another computer. Run `claude auth login` or `codex login` on the machine itself. |

## How it was tested

CI installs each version on a new virtual machine with Ubuntu 24.04, using `scripts/installer-test.sh`. The [results and limits](setup.md#installer) are in the development setup.
