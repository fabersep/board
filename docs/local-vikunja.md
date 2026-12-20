# Local Vikunja: native installation

Board can start a private Vikunja on your machine without Docker. Setup downloads the pinned official Vikunja release, checks it and runs it as your own user, reachable only from `127.0.0.1`.

## Supported platforms

| Platform | Release | Status |
| --- | --- | --- |
| macOS on Apple silicon (`darwin-arm64`) | Vikunja `v2.9.1` | Qualified |
| macOS on Intel, Linux, Windows | Vikunja `v2.9.1` | Not offered yet |

Only qualified platforms are offered by `faber-board init`. Elsewhere, use Local SQLite or connect an existing Vikunja server.

## Install

```sh
faber-board init --provider vikunja --install native --preview
faber-board init --provider vikunja --install native
```

The preview shows the download, its SHA-256, the license, the local address and every storage location. Nothing is downloaded, started or written until you confirm.

Setup then:

1. Downloads the official archive and checks its SHA-256 against the value shipped with Board. If it does not match, setup stops and nothing is extracted or run.
2. Installs the executable, configuration, SQLite database, attachments and logs in a private directory under Board's data folder (user-only permissions).
3. Creates your first account, a starter project with a Kanban view and a scoped Board token. The sign-in details are saved to a file only you can read and are never printed.
4. Starts Vikunja in the background. It keeps running after setup or your terminal exits. Board does not add login items, system services or automatic restarts, and needs no administrator rights.

Use `--port <n>` to pick another local port and `--profile <name>` for a second instance.

## Status

```sh
faber-board doctor
```

The **Managed service** check is read-only. It verifies the running process by its executable, private configuration and start time, and confirms that it answers as Vikunja. It reports one of:

- **Running**, with the verified process ID.
- **Stopped**. Your data is kept.
- **Cannot verify**. Something else holds the address, or the process does not match the record. Board will not stop, start, reuse or send credentials to it.

## Stop

Run `faber-board doctor`, then stop the verified process ID it shows:

```sh
kill <process ID>
```

Do not stop processes by name or port. Another program can reuse either.

## Start again or resume

After a stop, a reboot or a crash, repeat setup for the same profile:

```sh
faber-board init --provider vikunja --install native --profile local-vikunja
```

Board starts the same installation with its existing data. Cards keep their keys. It checks the executable's SHA-256 before every start. Board never replaces an installation that cannot start with a new empty one, and never switches it to another installation method.

If setup was interrupted, the same command resumes it without creating a second account or starter project.

## Backups and removal

Back up the database and attachment paths shown by `faber-board doctor`. See the [backup guide](backups.md#vikunja). Board never deletes managed data. To remove an installation, stop it, then delete its directory yourself.
