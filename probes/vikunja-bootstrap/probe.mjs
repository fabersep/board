#!/usr/bin/env node
/**
 * Disposable, private-by-default bootstrap qualification probe for Vikunja.
 *
 * Verifies a pinned upstream Vikunja release in an isolated temporary directory:
 *   1. Official archive integrity (SHA-256 against pinned manifest + inner checksum)
 *   2. User-only storage (0700 dirs, 0600 config & credential files)
 *   3. Loopback-only binding (127.0.0.1:<ephemeral-port>) with registration disabled
 *   4. Unattended first private user creation without passing passwords in argv
 *   5. First private login, restricted write token and read-only token issuance
 *   6. Identity resolution, permission boundaries, project/Kanban/bucket mapping
 *   7. Task lifecycle, view-scoped bucket reads, done-flag semantics and mismatch check
 *   8. Service restart persistence and clean disposable teardown
 *
 * Never touches live boards, never installs host prerequisites, never exposes
 * non-loopback ports, and never prints secrets or tokens.
 */

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = path.join(SCRIPT_DIR, 'manifest.json');
const REQUEST_TIMEOUT_MS = 15_000;
const READY_TIMEOUT_MS = 30_000;
const CMD_TIMEOUT_MS = 20_000;

const WRITE_TOKEN_PERMISSIONS = {
  other: ['user', 'users'],
  projects: [
    'create',
    'read_all',
    'read_one',
    'update',
    'projectusers',
    'views_buckets',
    'views_buckets_create',
    'views_buckets_update',
    'views_buckets_tasks',
    'views_buckets_tasks_update',
  ],
  projects_views: ['create', 'read_all', 'read_one', 'update'],
  projects_views_tasks: ['read_all'],
  tasks: ['create', 'read', 'read_all', 'read_one', 'update', 'position'],
  tasks_assignees: ['create', 'delete', 'read_all'],
  tasks_comments: ['create', 'read_all', 'read_one'],
  labels: ['create', 'read_all', 'read_one'],
  tasks_labels: ['create', 'delete', 'read_all'],
  tasks_relations: ['create', 'delete'],
  tasks_attachments: ['read_all', 'read_one'],
};

const READONLY_TOKEN_PERMISSIONS = {
  other: ['user'],
  projects: ['read_all', 'read_one', 'projectusers', 'views_buckets', 'views_buckets_tasks'],
  projects_views: ['read_all', 'read_one'],
  projects_views_tasks: ['read_all'],
  tasks: ['read', 'read_all', 'read_one'],
  tasks_assignees: ['read_all'],
  tasks_comments: ['read_all', 'read_one'],
  labels: ['read_all', 'read_one'],
  tasks_labels: ['read_all'],
  tasks_attachments: ['read_all', 'read_one'],
};

function parseArgs(argv) {
  const opts = { mode: 'native', archive: null, keepTemp: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--mode' && argv[i + 1]) {
      opts.mode = argv[++i];
    } else if (arg === '--archive' && argv[i + 1]) {
      opts.archive = path.resolve(argv[++i]);
    } else if (arg === '--keep-temp') {
      opts.keepTemp = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node probes/vikunja-bootstrap/probe.mjs [--mode native|compose] [--archive <path>] [--keep-temp] [--json]'
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (opts.mode !== 'native' && opts.mode !== 'compose') {
    throw new Error(`Unsupported --mode "${opts.mode}". Expected "native" or "compose".`);
  }
  return opts;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function getFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      server.close(() => resolve(addr.port));
    });
    server.on('error', reject);
  });
}

function verifyPrivateMode(targetPath, expectedMode) {
  if (process.platform === 'win32') return true;
  const actualMode = fs.statSync(targetPath).mode & 0o777;
  return actualMode === expectedMode;
}

async function downloadFile(url, destPath) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) {
    throw new Error(`Download failed (${response.status}) for ${url}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(destPath, bytes, { mode: 0o600 });
}

function createUserViaPty(binaryPath, configPath, username, email, password) {
  const pyHelper = [
    'import os, pty, select, sys, subprocess, time',
    'pw = sys.stdin.read().strip().encode("utf-8")',
    'master, slave = pty.openpty()',
    'proc = subprocess.Popen(sys.argv[1:], stdin=slave, stdout=slave, stderr=slave, close_fds=True)',
    'os.close(slave)',
    'buf = b""',
    'stage = 0',
    'deadline = time.time() + 15',
    'try:',
    '    while time.time() < deadline:',
    '        r, _, _ = select.select([master], [], [], 0.1)',
    '        if r:',
    '            try:',
    '                chunk = os.read(master, 4096)',
    '            except OSError:',
    '                break',
    '            if not chunk:',
    '                break',
    '            buf += chunk',
    '            if stage == 0 and b"Enter Password:" in buf:',
    '                time.sleep(0.05)',
    '                os.write(master, pw + bytes([10]))',
    '                stage = 1',
    '            elif stage == 1 and b"Confirm Password:" in buf:',
    '                time.sleep(0.05)',
    '                os.write(master, pw + bytes([10]))',
    '                stage = 2',
    '        if proc.poll() is not None:',
    '            break',
    '    try:',
    '        rc = proc.wait(timeout=5)',
    '    except subprocess.TimeoutExpired:',
    '        proc.kill()',
    '        proc.wait()',
    '        safe = buf.replace(pw, b"<REDACTED>")',
    '        sys.stderr.write("PTY_TIMEOUT stage=" + str(stage) + " buf=" + repr(safe[-160:]) + "\\n")',
    '        sys.exit(124)',
    'finally:',
    '    os.close(master)',
    'sys.exit(rc)',
  ].join('\n');

  const res = spawnSync(
    'python3',
    ['-c', pyHelper, binaryPath, '--config', configPath, 'user', 'create', '-u', username, '-e', email],
    { input: password, encoding: 'utf8', timeout: CMD_TIMEOUT_MS }
  );
  if (res.error) throw new Error(`PTY user creation failed: ${res.error.message}`);
  if (res.status !== 0) {
    const detail = (res.stderr || '').trim();
    throw new Error(`vikunja user create exited with status ${res.status}${detail ? ` (${detail})` : ''}`);
  }
}

async function apiRequest(baseUrl, method, urlPath, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), json, text };
}

async function waitForReady(baseUrl) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const res = await apiRequest(baseUrl, 'GET', '/api/v1/info');
      if (res.status === 200 && res.json) return res.json;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Vikunja did not become ready within ${READY_TIMEOUT_MS}ms`);
}

async function stopProcess(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  proc.kill('SIGTERM');
  let timer;
  await Promise.race([
    new Promise((resolve) => proc.once('exit', resolve)),
    new Promise((resolve) => {
      timer = setTimeout(resolve, 5000);
    }),
  ]);
  clearTimeout(timer);
  if (proc.exitCode === null && proc.signalCode === null) {
    proc.kill('SIGKILL');
    await new Promise((resolve) => proc.once('exit', resolve));
  }
}

function inspectLoopbackListener(port) {
  if (process.platform === 'darwin' || process.platform === 'linux') {
    const res = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    if (res.status === 0) {
      const lines = res.stdout.trim().split('\n').slice(1);
      const allLoopback =
        lines.length > 0 &&
        lines.every((line) => line.includes(`127.0.0.1:${port}`) || line.includes(`[::1]:${port}`));
      return { checked: true, loopback_only: allLoopback, listener_count: lines.length };
    }
  }
  return { checked: false, loopback_only: null, listener_count: 0 };
}

function assertCheck(checks, id, passed, detail) {
  checks.push({ id, passed: Boolean(passed), detail });
  if (!passed) {
    throw new Error(`Check failed [${id}]: ${detail}`);
  }
}

async function runComposePreflight(manifest) {
  const checks = [];
  const dockerVersion = spawnSync('docker', ['compose', 'version'], {
    encoding: 'utf8',
    timeout: 5000,
  });
  const composeAvailable = dockerVersion.status === 0;
  checks.push({
    id: 'compose_cli',
    passed: composeAvailable,
    detail: composeAvailable ? dockerVersion.stdout.trim() : 'docker compose unavailable',
  });
  if (!composeAvailable) {
    return { status: 'blocked', reason: 'Docker Compose CLI unavailable', checks };
  }

  const ctx = spawnSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], {
    encoding: 'utf8',
    timeout: 5000,
  });
  const host = (ctx.stdout || '').trim();
  const isLocal = host.startsWith('unix://') || host.startsWith('npipe://') || host === '';
  checks.push({
    id: 'compose_local_context',
    passed: ctx.status === 0 && isLocal,
    detail: isLocal ? 'local socket endpoint' : 'remote Docker context rejected (AC-94)',
  });
  if (ctx.status !== 0 || !isLocal) {
    return { status: 'blocked', reason: 'Remote or unreadable Docker context', checks };
  }

  const info = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
    encoding: 'utf8',
    timeout: 5000,
  });
  const daemonRunning = info.status === 0;
  checks.push({
    id: 'compose_daemon_running',
    passed: daemonRunning,
    detail: daemonRunning
      ? `daemon ${info.stdout.trim()} ready for ${manifest.compose.image}`
      : 'local container daemon is not running (AC-93)',
  });
  if (!daemonRunning) {
    return {
      status: 'blocked',
      reason: 'Local Docker daemon is not running; Compose mode not executed',
      checks,
    };
  }

  return {
    status: 'preflight_ready',
    reason: 'Local Compose runtime detected; full Compose bootstrap execution not yet automated in probe',
    checks,
  };
}

async function runNativeProbe(manifest, opts) {
  const platformKey = `${process.platform}-${process.arch}`;
  const entry = manifest.native[platformKey];
  if (!entry) {
    throw new Error(`No pinned native Vikunja artifact for platform ${platformKey}`);
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'faber-board-vikunja-probe-'));
  fs.chmodSync(tempRoot, 0o700);
  const checks = [];
  let serverProc = null;

  try {
    const extractDir = path.join(tempRoot, 'extracted');
    const dataDir = path.join(tempRoot, 'data');
    const filesDir = path.join(tempRoot, 'files');
    const logsDir = path.join(tempRoot, 'logs');
    for (const dir of [extractDir, dataDir, filesDir, logsDir]) {
      fs.mkdirSync(dir, { mode: 0o700 });
    }

    const archivePath = path.join(tempRoot, entry.asset);
    if (opts.archive) {
      fs.copyFileSync(opts.archive, archivePath);
      fs.chmodSync(archivePath, 0o600);
    } else {
      await downloadFile(entry.primary_url, archivePath);
    }

    const actualArchiveHash = sha256File(archivePath);
    assertCheck(
      checks,
      'archive_sha256',
      actualArchiveHash === entry.sha256,
      `expected=${entry.sha256.slice(0, 12)}... actual=${actualArchiveHash.slice(0, 12)}...`
    );

    const unzip = spawnSync('unzip', ['-q', '-o', archivePath, '-d', extractDir], {
      encoding: 'utf8',
      timeout: CMD_TIMEOUT_MS,
    });
    assertCheck(checks, 'archive_extract', unzip.status === 0, `unzip exit=${unzip.status}`);

    const binaryPath = path.join(extractDir, entry.binary);
    assertCheck(checks, 'binary_exists', fs.existsSync(binaryPath), entry.binary);

    const embeddedShaPath = `${binaryPath}.sha256`;
    if (fs.existsSync(embeddedShaPath)) {
      const embeddedExpected = fs.readFileSync(embeddedShaPath, 'utf8').trim().split(/\s+/)[0];
      const actualBinHash = sha256File(binaryPath);
      const manifestMatch = !entry.binary_sha256 || actualBinHash === entry.binary_sha256;
      assertCheck(
        checks,
        'binary_sha256',
        actualBinHash === embeddedExpected && manifestMatch,
        `binary sha256 verified (${actualBinHash.slice(0, 12)}...)`
      );
    }

    const port = await getFreeLoopbackPort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const serviceSecret = crypto.randomBytes(32).toString('hex');
    const username = 'boardlocal';
    const email = 'boardlocal@localhost.invalid';
    const password = `${crypto.randomBytes(18).toString('base64url')}!A1`;

    const configPath = path.join(tempRoot, 'config.yml');
    fs.writeFileSync(
      configPath,
      [
        'service:',
        `  secret: "${serviceSecret}"`,
        `  interface: "127.0.0.1:${port}"`,
        `  publicurl: "${baseUrl}"`,
        `  rootpath: "${dataDir}"`,
        '  enableregistration: false',
        'database:',
        '  type: "sqlite"',
        `  path: "${path.join(dataDir, 'vikunja.db')}"`,
        'files:',
        `  basepath: "${filesDir}"`,
        'log:',
        `  path: "${logsDir}"`,
        '  standard: "off"',
        '  http: "off"',
        '  database: "off"',
        '  events: "off"',
        '',
      ].join('\n'),
      { mode: 0o600 }
    );

    const credsPath = path.join(tempRoot, 'credentials.json');
    fs.writeFileSync(
      credsPath,
      JSON.stringify({ url: baseUrl, username, email, password }, null, 2),
      { mode: 0o600 }
    );
    assertCheck(
      checks,
      'private_storage_permissions',
      verifyPrivateMode(tempRoot, 0o700) &&
        verifyPrivateMode(configPath, 0o600) &&
        verifyPrivateMode(credsPath, 0o600),
      'temp root 0700; config.yml and credentials.json verified 0600 before account creation'
    );

    const mig = spawnSync(binaryPath, ['--config', configPath, 'migrate'], {
      encoding: 'utf8',
      timeout: CMD_TIMEOUT_MS,
    });
    assertCheck(checks, 'db_migrate', mig.status === 0, `migrate exit=${mig.status}`);

    createUserViaPty(binaryPath, configPath, username, email, password);
    assertCheck(
      checks,
      'unattended_user_create',
      true,
      'first private user created via PTY stdin (no password in argv)'
    );

    serverProc = spawn(binaryPath, ['--config', configPath, 'web'], { stdio: 'ignore' });
    const info = await waitForReady(baseUrl);
    assertCheck(
      checks,
      'readiness_and_version',
      info.version === manifest.release && info.auth?.local?.registration_enabled === false,
      `version=${info.version}, registration_enabled=${info.auth?.local?.registration_enabled}`
    );

    const listener = inspectLoopbackListener(port);
    assertCheck(
      checks,
      'loopback_only_listener',
      !listener.checked || listener.loopback_only === true,
      listener.checked
        ? `lsof confirmed loopback-only listener (count=${listener.listener_count})`
        : 'lsof unavailable; configured interface 127.0.0.1'
    );

    const regAttempt = await apiRequest(baseUrl, 'POST', '/api/v1/register', null, {
      username: 'unauth',
      email: 'unauth@localhost.invalid',
      password: 'UnauthPassword123!',
    });
    assertCheck(
      checks,
      'public_signup_disabled',
      regAttempt.status === 404 || regAttempt.status === 403,
      `POST /api/v1/register returned HTTP ${regAttempt.status}`
    );

    const loginRes = await apiRequest(baseUrl, 'POST', '/api/v1/login', null, {
      username,
      password,
    });
    const jwt = loginRes.json?.token;
    assertCheck(
      checks,
      'first_private_login',
      loginRes.status === 200 && typeof jwt === 'string' && jwt.length > 0,
      `POST /api/v1/login returned HTTP ${loginRes.status} (JWT redacted)`
    );

    const expiresAt = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
    const writeTokRes = await apiRequest(baseUrl, 'PUT', '/api/v1/tokens', jwt, {
      title: 'faber-board-write',
      expires_at: expiresAt,
      permissions: WRITE_TOKEN_PERMISSIONS,
    });
    const writeToken = writeTokRes.json?.token;
    assertCheck(
      checks,
      'scoped_write_token',
      writeTokRes.status === 201 && typeof writeToken === 'string' && writeToken.length > 0,
      `PUT /api/v1/tokens (write) returned HTTP ${writeTokRes.status} (token redacted)`
    );

    const roTokRes = await apiRequest(baseUrl, 'PUT', '/api/v1/tokens', jwt, {
      title: 'faber-board-readonly',
      expires_at: expiresAt,
      permissions: READONLY_TOKEN_PERMISSIONS,
    });
    const roToken = roTokRes.json?.token;
    assertCheck(
      checks,
      'scoped_readonly_token',
      roTokRes.status === 201 && typeof roToken === 'string' && roToken.length > 0,
      `PUT /api/v1/tokens (read-only) returned HTTP ${roTokRes.status} (token redacted)`
    );

    const tokensPath = path.join(tempRoot, 'tokens.json');
    fs.writeFileSync(
      tokensPath,
      JSON.stringify({ write_token: writeToken, readonly_token: roToken }, null, 2),
      { mode: 0o600 }
    );
    assertCheck(
      checks,
      'token_storage_0600',
      verifyPrivateMode(tokensPath, 0o600),
      'scoped tokens stored separately with mode 0600'
    );

    const meRes = await apiRequest(baseUrl, 'GET', '/api/v1/user', writeToken);
    assertCheck(
      checks,
      'token_identity_resolution',
      meRes.status === 200 && meRes.json?.username === username,
      `GET /api/v1/user resolved id=${meRes.json?.id} username=${meRes.json?.username}`
    );

    const roDeny = await apiRequest(baseUrl, 'PUT', '/api/v1/projects', roToken, {
      title: 'Denied Project',
    });
    assertCheck(
      checks,
      'readonly_write_denied',
      roDeny.status === 401 || roDeny.status === 403,
      `read-only token project create denied with HTTP ${roDeny.status}`
    );

    const projRes = await apiRequest(baseUrl, 'PUT', '/api/v1/projects', writeToken, {
      title: 'Starter Board',
      identifier: 'BRD',
    });
    const projId = projRes.json?.id;
    assertCheck(
      checks,
      'starter_project_created',
      projRes.status === 201 && Number.isInteger(projId),
      `project id=${projId} identifier=${projRes.json?.identifier}`
    );

    const viewsRes = await apiRequest(baseUrl, 'GET', `/api/v1/projects/${projId}/views`, writeToken);
    const kanbanView = (viewsRes.json || []).find((v) => v.view_kind === 'kanban');
    assertCheck(
      checks,
      'kanban_view_found',
      Boolean(kanbanView && Number.isInteger(kanbanView.done_bucket_id)),
      `view_id=${kanbanView?.id} mode=${kanbanView?.bucket_configuration_mode} done_bucket_id=${kanbanView?.done_bucket_id}`
    );

    const bucketsRes = await apiRequest(
      baseUrl,
      'GET',
      `/api/v1/projects/${projId}/views/${kanbanView.id}/buckets`,
      writeToken
    );
    const defaultBuckets = bucketsRes.json || [];
    const doingBucket = defaultBuckets[1];
    const doneBucket = defaultBuckets.find((b) => b.id === kanbanView.done_bucket_id);
    const cancelBucketRes = await apiRequest(
      baseUrl,
      'PUT',
      `/api/v1/projects/${projId}/views/${kanbanView.id}/buckets`,
      writeToken,
      { title: 'Cancelled' }
    );
    const cancelBucketId = cancelBucketRes.json?.id;
    assertCheck(
      checks,
      'kanban_buckets_mapped',
      Boolean(doingBucket && doneBucket && Number.isInteger(cancelBucketId)),
      `default=${defaultBuckets.map((b) => b.title).join(',')} + Cancelled(${cancelBucketId})`
    );

    const t1Res = await apiRequest(baseUrl, 'PUT', `/api/v1/projects/${projId}/tasks`, writeToken, {
      title: 'Qualification task 1',
      description: 'Disposable round-trip task',
      priority: 3,
    });
    const t2Res = await apiRequest(baseUrl, 'PUT', `/api/v1/projects/${projId}/tasks`, writeToken, {
      title: 'Qualification task 2',
    });
    const t1Id = t1Res.json?.id;
    const t2Id = t2Res.json?.id;
    assertCheck(
      checks,
      'tasks_created',
      t1Res.status === 201 && t2Res.status === 201,
      `created ${t1Res.json?.identifier} and ${t2Res.json?.identifier}; etag=${t1Res.headers.etag ?? 'none'}`
    );

    const delTask = await apiRequest(baseUrl, 'DELETE', `/api/v1/tasks/${t1Id}`, writeToken);
    const delProj = await apiRequest(baseUrl, 'DELETE', `/api/v1/projects/${projId}`, writeToken);
    assertCheck(
      checks,
      'write_token_delete_denied',
      (delTask.status === 401 || delTask.status === 403) &&
        (delProj.status === 401 || delProj.status === 403),
      `delete task HTTP ${delTask.status}, delete project HTTP ${delProj.status}`
    );

    const assignRes = await apiRequest(baseUrl, 'PUT', `/api/v1/tasks/${t1Id}/assignees`, writeToken, {
      user_id: meRes.json.id,
    });
    const commentRes = await apiRequest(baseUrl, 'PUT', `/api/v1/tasks/${t1Id}/comments`, writeToken, {
      comment: 'Disposable checkpoint note',
    });
    const relRes = await apiRequest(baseUrl, 'PUT', `/api/v1/tasks/${t2Id}/relations`, writeToken, {
      other_task_id: t1Id,
      relation_kind: 'blocked',
    });
    assertCheck(
      checks,
      'task_metadata_roundtrip',
      assignRes.status === 201 && commentRes.status === 201 && relRes.status === 201,
      'assignee, comment, and blocked dependency created'
    );

    // Move to Doing -> check view-scoped bucket read
    await apiRequest(
      baseUrl,
      'POST',
      `/api/v1/projects/${projId}/views/${kanbanView.id}/buckets/${doingBucket.id}/tasks`,
      writeToken,
      { task_id: t1Id }
    );
    const viewTasksAfterDoing = await apiRequest(
      baseUrl,
      'GET',
      `/api/v1/projects/${projId}/views/${kanbanView.id}/tasks`,
      writeToken
    );
    const doingBucketPayload = (viewTasksAfterDoing.json || []).find((b) => b.id === doingBucket.id);
    const t1InDoing = (doingBucketPayload?.tasks || []).find((t) => t.id === t1Id);
    const t1Direct = await apiRequest(baseUrl, 'GET', `/api/v1/tasks/${t1Id}`, writeToken);
    assertCheck(
      checks,
      'view_scoped_bucket_read',
      Boolean(t1InDoing && t1InDoing.done === false),
      `view endpoint shows task in Doing(${doingBucket.id}), direct /tasks/:id bucket_id=${t1Direct.json?.bucket_id}`
    );

    // Move to Done -> verify done_bucket_id auto-sets done=true
    await apiRequest(
      baseUrl,
      'POST',
      `/api/v1/projects/${projId}/views/${kanbanView.id}/buckets/${doneBucket.id}/tasks`,
      writeToken,
      { task_id: t1Id }
    );
    const t1AfterDone = await apiRequest(baseUrl, 'GET', `/api/v1/tasks/${t1Id}`, writeToken);
    assertCheck(
      checks,
      'done_bucket_sets_done_flag',
      t1AfterDone.json?.done === true,
      `moving to done_bucket_id(${doneBucket.id}) set done=${t1AfterDone.json?.done}`
    );

    // Move from Done -> Cancelled -> verify done=false
    await apiRequest(
      baseUrl,
      'POST',
      `/api/v1/projects/${projId}/views/${kanbanView.id}/buckets/${cancelBucketId}/tasks`,
      writeToken,
      { task_id: t1Id }
    );
    const t1AfterCancel = await apiRequest(baseUrl, 'GET', `/api/v1/tasks/${t1Id}`, writeToken);
    assertCheck(
      checks,
      'cancelled_clears_done_flag',
      t1AfterCancel.json?.done === false,
      `moving Done -> Cancelled(${cancelBucketId}) resulted in done=${t1AfterCancel.json?.done}`
    );

    // Verify independent done=true flag mismatch can occur when mutated directly (AC-125 surface)
    await apiRequest(baseUrl, 'POST', `/api/v1/tasks/${t1Id}`, writeToken, {
      ...t1AfterCancel.json,
      done: true,
    });
    const viewAfterFlagFlip = await apiRequest(
      baseUrl,
      'GET',
      `/api/v1/projects/${projId}/views/${kanbanView.id}/tasks`,
      writeToken
    );
    const cancelBucketAfterFlip = (viewAfterFlagFlip.json || []).find((b) => b.id === cancelBucketId);
    const doneBucketAfterFlip = (viewAfterFlagFlip.json || []).find((b) => b.id === doneBucket.id);
    const inCancelAfterFlip = Boolean((cancelBucketAfterFlip?.tasks || []).find((t) => t.id === t1Id));
    const inDoneAfterFlip = Boolean((doneBucketAfterFlip?.tasks || []).find((t) => t.id === t1Id));
    // Restore clean cancelled state (done: false in Cancelled bucket)
    await apiRequest(
      baseUrl,
      'POST',
      `/api/v1/projects/${projId}/views/${kanbanView.id}/buckets/${cancelBucketId}/tasks`,
      writeToken,
      { task_id: t1Id }
    );
    const t1Restored = await apiRequest(baseUrl, 'GET', `/api/v1/tasks/${t1Id}`, writeToken);
    if (t1Restored.json?.done) {
      await apiRequest(baseUrl, 'POST', `/api/v1/tasks/${t1Id}`, writeToken, {
        ...t1Restored.json,
        done: false,
      });
    }
    assertCheck(
      checks,
      'done_flag_bucket_coupling_observed',
      inCancelAfterFlip || inDoneAfterFlip,
      `setting done=true directly left task in ${inDoneAfterFlip ? 'Done bucket (auto-moved)' : 'Cancelled bucket (bucket/flag mismatch possible)'}`
    );

    // Read-only token can read tasks and comments
    const roTask = await apiRequest(baseUrl, 'GET', `/api/v1/tasks/${t1Id}`, roToken);
    const roComments = await apiRequest(baseUrl, 'GET', `/api/v1/tasks/${t1Id}/comments`, roToken);
    assertCheck(
      checks,
      'readonly_read_access',
      roTask.status === 200 && roComments.status === 200 && (roComments.json || []).length === 1,
      `read-only token read task HTTP ${roTask.status} and ${roComments.json?.length} comment(s)`
    );

    // Restart persistence
    await stopProcess(serverProc);
    serverProc = spawn(binaryPath, ['--config', configPath, 'web'], { stdio: 'ignore' });
    await waitForReady(baseUrl);
    const persistedTask = await apiRequest(baseUrl, 'GET', `/api/v1/tasks/${t1Id}`, writeToken);
    const persistedComments = await apiRequest(baseUrl, 'GET', `/api/v1/tasks/${t1Id}/comments`, writeToken);
    assertCheck(
      checks,
      'restart_persistence',
      persistedTask.status === 200 &&
        persistedTask.json?.identifier === 'BRD-1' &&
        persistedTask.json?.done === false &&
        (persistedComments.json || []).length === 1,
      `token survived restart; ${persistedTask.json?.identifier} persisted with ${persistedComments.json?.length} comment(s)`
    );

    return {
      status: 'passed',
      mode: 'native',
      platform: platformKey,
      release: manifest.release,
      checks,
    };
  } finally {
    await stopProcess(serverProc);
    if (!opts.keepTemp) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  const result =
    opts.mode === 'compose'
      ? await runComposePreflight(manifest)
      : await runNativeProbe(manifest, opts);

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Vikunja ${manifest.release} bootstrap probe (${opts.mode}): ${result.status.toUpperCase()}`);
    if (result.reason) console.log(`Reason: ${result.reason}`);
    for (const c of result.checks) {
      console.log(`  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id}: ${c.detail}`);
    }
  }

  if (result.status !== 'passed') {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`Probe error: ${err.message}`);
  process.exitCode = 1;
});
