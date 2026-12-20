# Local Vikunja: Docker Compose installation

Board can start a private Vikunja with Docker Compose on a container engine that runs on your own machine. Board does not install Docker and refuses engines on other machines.

## Supported platforms

| Host platform | Engine | Image | Status |
| --- | --- | --- | --- |
| macOS on Apple silicon (`darwin-arm64`) | Local Linux engine (tested with Docker Engine 29.8, Compose 5.5) | `vikunja/vikunja:2.9.1` pinned by digest | Qualified |
| macOS on Intel, Linux, Windows | Any | Same | Not offered yet |

Only qualified platforms are offered by `faber-board init`.

## Requirements

- The Docker CLI with Compose, and a running engine.
- The active Docker context (or `DOCKER_HOST`) must point to a local socket. Board refuses TCP, SSH and other remote endpoints before it creates anything.

## Install

```sh
faber-board init --provider vikunja --install compose --preview
faber-board init --provider vikunja --install compose
```

The preview shows the pinned image, the license, the local address, the Compose project and every storage location. Nothing is pulled, started or written until you confirm.

Setup then:

1. Pulls the image by its pinned digest. The engine verifies the content digest, and Compose never pulls by tag.
2. Writes a Compose file and a private settings file into Board's data folder. Each profile gets its own Compose project named `faber-board-<profile>`.
3. Keeps the database and attachments in the same private directory. The container runs as your user, so these files stay yours and are user-only.
4. Publishes a single port, bound to `127.0.0.1` only. There is no restart policy, so the engine never restarts the stack by itself.
5. Creates your first account, a starter project with a Kanban view and a scoped Board token. Sign-in details go to a file only you can read and are never printed.

Board marks everything it creates with a private instance label. A Compose project, container or network with the same name but without that label is never stopped, started, reused or removed. Setup stops and asks you to choose another `--profile`.

## Status

`faber-board doctor` shows the database and attachment paths. To see the container:

```sh
docker compose --project-name faber-board-<profile> --file <instance directory>/compose.yml ps
```

## Stop

```sh
docker compose --project-name faber-board-<profile> --file <instance directory>/compose.yml stop
```

The exact command for your profile is printed when setup finishes.

## Start again or resume

After a stop, an engine restart or an interrupted setup, repeat setup for the same profile:

```sh
faber-board init --provider vikunja --install compose --profile <profile>
```

Board starts the same project with its existing data. Cards keep their keys. An interrupted setup resumes without a second account or starter project. If the engine is not running or the project cannot be verified, Board stops without changing anything. It never replaces the installation with a new empty one or switches to another method.

## Backups and removal

Back up the database and attachment paths shown by `faber-board doctor`. See the [backup guide](backups.md#vikunja). Board never deletes managed data. To remove an installation, run `docker compose ... down` with the command above, then delete the instance directory yourself.
