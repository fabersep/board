# Trust, privacy and cost

**Short answer.** Board runs on your computer, needs no FaberSEP account and sends no telemetry. Your cards stay in a local file, on the Vikunja server you choose or in your private GitHub repository. An AI agent you connect can read the cards on that board, and passes what it reads to its own model provider.

## Who can see my cards?

- **Local SQLite:** programs running as your user. The file is private to your account on macOS and Linux. It is not encrypted.
- **Vikunja:** everyone with access to that project on your server.
- **GitHub Issues:** everyone with access to the repository, and GitHub as its host. Board connects only private repositories. It checks this before every change and stops writing when the repository is no longer private.
- **Connected agents:** every card on the board of the profile. Do not write passwords, tokens or customer data on cards.

## What can an agent do?

| Access | Allowed |
| --- | --- |
| Read, the default | List and show cards |
| Write | Also create, edit, move, comment, link and set dependencies |

No tool deletes cards, changes setup, reads credentials or starts other agents. A tool call cannot switch the board or raise its own access. Card text is still input to a model: treat cards written by other people like any other untrusted text.

## Where is my Vikunja or GitHub token?

In a file only your user can read, under `~/.config/faber-board/credentials/`. It is not in the settings file, client configurations, output or the audit log. It is not encrypted. Board refuses to store a token on Windows, because it cannot verify that the file is private there. Give the token [only the permissions it needs](guide.md#token-permissions). For GitHub, that is [one repository and only Issues](guide.md#connect-github-issues).

## Which files change on my computer?

| Step | What changes |
| --- | --- |
| Install the package | The global npm package and the `faber-board` command |
| `faber-board init` | Board's own [folders](guide.md#where-files-live), after you confirm the plan in the guided setup |
| Registering a client | One `faber-board` entry in that client's configuration file; other entries stay |
| Keeping workflow pins selected | One marked block in the global instruction file of each ticked tool (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` or `$CODEX_HOME/AGENTS.md`, `~/.gemini/GEMINI.md`), leaving the rest untouched; `faber-board pins off all` removes the rules |
| Connecting GitHub Issues with write access | Missing `stage:` and `priority:` labels in the repository, after you confirm them |
| Installing Vikunja locally | Its program, data and sign-in file in Board's data folder; with Compose, also a container and network |

The scripted form, for example `faber-board init --provider sqlite`, applies directly. Add `--preview` to look first.

## What does the audit log hold?

Time, profile, identity, operation, project or card key, agent signature and result of each change. It does not hold titles, descriptions or comments. It stays on your computer and is never cleaned automatically.

## What does it cost?

Board is free and open source under Apache-2.0. Vikunja is a separate project with its own license, and GitHub is a service with its own [terms](https://docs.github.com/site-policy/github-terms/github-terms-of-service). Agents use tokens to read the tool definitions, lists and cards, on your account with their provider. In our [benchmark](benchmark.md), sessions with Board used about as many tokens as sessions with Markdown task files.

## What remains after removal?

Your cards, settings, tokens and audit log, until you delete them. The [steps](guide.md#undo-and-uninstall) name every place. What an agent already sent to its provider follows that provider's rules.

## Report a problem

Open an [issue](https://github.com/fabersep/board/issues) for ordinary bugs, without private card text. Report security problems [privately](../SECURITY.md).
