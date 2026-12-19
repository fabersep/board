# Vikunja Bootstrap Qualification Probe

Disposable, private-by-default verification fixture for a pinned upstream Vikunja release (`v2.9.1`).

## Safety Guarantees

- Runs exclusively in a fresh `0700` temporary directory under the OS temp folder and removes it on exit (unless `--keep-temp` is passed).
- Binds strictly to `127.0.0.1:<ephemeral-port>` with `service.enableregistration: false`.
- Verifies pinned SHA-256 checksums before extraction or execution.
- Stores generated credentials and scoped API tokens only in `0600` files inside the temporary directory, never passes passwords in process arguments, and never prints secrets or tokens.
- Never modifies live boards, existing Vikunja instances, or global host tools.

## Usage

```sh
# Native mode (downloads pinned archive from dl.vikunja.io and verifies SHA-256)
node probes/vikunja-bootstrap/probe.mjs --mode native

# Offline native rerun with a previously downloaded archive
node probes/vikunja-bootstrap/probe.mjs --mode native --archive /path/to/vikunja-v2.9.1-darwin-10.15-arm64-full.zip

# Machine-readable redacted JSON output
node probes/vikunja-bootstrap/probe.mjs --mode native --json

# Docker Compose preflight check (verifies local context and running daemon)
node probes/vikunja-bootstrap/probe.mjs --mode compose
```

## Requirements

- Node.js 22+ (Node.js 24+ is the Board v0.1 target runtime).
- `unzip` and `python3` (used solely to feed the interactive `vikunja user create` password prompt over a local PTY without passing passwords in `argv`).
- Network access on first run unless `--archive` is provided.
