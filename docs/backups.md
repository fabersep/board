# Keep a recoverable board copy

Board does not schedule jobs, upload data, manage retention or restore files. `faber-board doctor` identifies the active provider and shows the database path for Local SQLite. For a managed Vikunja installation it also reports the database and attachment locations as paths or named volumes. Choose the procedure for the provider that owns the data.

## Local SQLite

Use the [SQLite shell](https://www.sqlite.org/cli.html) to take a [consistent snapshot](https://www.sqlite.org/backup.html). Copying a live database file alone can miss changes in its [journal or WAL](https://www.sqlite.org/howtocorrupt.html). Keep the live database out of synchronized folders and Git working trees.

This optional shell example works independently of Board. It needs a `sqlite3` CLI supporting `-ifexists` (check `sqlite3 -help`) and a POSIX shell with `mktemp` on macOS or Linux. Save the block as `snapshot.sh`. Pass the absolute path to an existing database and an existing private destination directory. Use a local staging directory outside any repository. The example produces a fresh, **unencrypted** snapshot each time.

```sh
#!/bin/sh
set -eu
umask 077
src=${1:?Pass the absolute database path}
dest=${2:?Pass an existing private destination directory}
case "$src" in
  /*) ;;
  *) echo "Use an absolute database path" >&2; exit 1 ;;
esac
test -f "$src" && test -s "$src" || { echo "Database missing or empty" >&2; exit 1; }
test -d "$dest" || { echo "Destination missing" >&2; exit 1; }
dir=$(mktemp -d "$dest/board-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
cd "$dir"
sqlite3 -batch -bail -ifexists -init /dev/null "$src" ".timeout 5000" ".backup main pending.sqlite"
mode=$(sqlite3 -batch -bail -init /dev/null pending.sqlite "PRAGMA journal_mode=DELETE;")
test "$mode" = delete || exit 1
result=$(sqlite3 -batch -bail -readonly -init /dev/null pending.sqlite "PRAGMA integrity_check;")
test "$result" = ok || { echo "Snapshot validation failed" >&2; exit 1; }
mv pending.sqlite board.sqlite
printf '%s\n' "$PWD/board.sqlite"
```

Run `sh snapshot.sh "$BOARD_DATABASE" "$BACKUP_DIRECTORY"` after setting those variables. Run as the database owner with write access to the database directory for [WAL bookkeeping](https://www.sqlite.org/wal.html). The source must exist. The five-second busy timeout handles short lock conflicts. Only the copy changes journal mode. On Windows, install the SQLite command-line shell separately if missing. It supports `.backup` into a fresh destination. Check the copy with `PRAGMA integrity_check;` before using it.

- Only use the printed file after a successful exit. A failed run can leave a private staging directory. Investigate it before retrying. Earlier snapshots stay intact.
- For recurring copies, use an existing scheduler such as launchd, cron or Task Scheduler. Run under the account that owns the data and use absolute paths. Schedule only as often as needed and set a retention policy outside Board.
- For off-device recovery, encrypt the verified snapshot before transferring it. A private backup destination with versioning is a good default. If using Git, push only the encrypted snapshot to a separate private repository. Repeated binary snapshots grow repository history. Keep recovery keys separately. Never stage the live database, credentials, connection configuration or logs.
- Test recovery by decrypting into a fresh private directory and opening the copy read-only. Check integrity and a recent known task or checkpoint. The snapshot contains database records only. Preserve any separately required connection settings securely. Before a real replacement, stop every writer, preserve the original database with its sidecar files and restore to a separate clean location. Avoid mixing files from different snapshots.

## Vikunja

Follow the [Vikunja backup guide](https://vikunja.io/docs/what-to-backup/) for the database **and** attachment files. This applies to native installations, Compose and existing servers, even if the service uses SQLite internally. The service operator can use [Vikunja dump and restore](https://vikunja.io/docs/cli/). Protect the resulting archive as sensitive data and test recovery on an isolated instance. For a server managed by someone else, confirm the backup and recovery process with its operator.

## GitHub Issues

Cloning the repository does not copy its issues. GitHub stores them apart from the code. Export them with the [GitHub CLI](https://cli.github.com/). This writes every issue with its description, labels, assignees and comments to one JSON file. It does not include dependencies and parents.

```sh
gh issue list --repo owner/name --state all --limit 100000 \
  --json number,title,body,state,stateReason,labels,assignees,comments,createdAt,updatedAt > board-issues.json
```

The file holds the full text of your cards. Keep it private.
