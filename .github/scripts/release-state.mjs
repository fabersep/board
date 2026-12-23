#!/usr/bin/env node
// Release state checks for .github/workflows/release.yml.
//
// Reads the npm registry, the v<version> tag and the GitHub release as three-state
// facts (present, absent, unknown), finds the release commit from the release-please
// manifest history, and decides what the publish job may do:
//
//   plan       decide: noop, publish (then reconcile) or reconcile; stop on doubt
//   confirm    after `npm publish`, re-read npm and require the version from the release commit
//   reconcile  create only the missing tag and/or GitHub release, at the release commit
//
// A lookup that fails (timeout, rate limit, access error, server error, malformed
// response, ambiguous 404) is never read as "absent". Zero dependencies: Node >= 20.

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const NPM_REGISTRY = 'https://registry.npmjs.org';
const GITHUB_API = 'https://api.github.com';
const TIMEOUT_MS = 15000;

export class Stop extends Error {}

async function request(fetchImpl, url, init = {}) {
  try {
    const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return { status: res.status, json, text };
  } catch (err) {
    return { status: 0, error: err?.name === 'TimeoutError' ? 'timeout' : String(err?.message ?? err) };
  }
}

function describe(res) {
  return res.status === 0 ? `request failed (${res.error})` : `HTTP ${res.status}`;
}

// npm: present (with gitHead), absent, or unknown.
export async function lookupNpm({ name, version, fetch: fetchImpl }) {
  const url = `${NPM_REGISTRY}/${name.replaceAll('/', '%2f')}`;
  const res = await request(fetchImpl, url, { headers: { accept: 'application/json', 'cache-control': 'no-cache' } });
  if (res.status === 404) {
    return { state: 'unknown', detail: `the registry returned 404 for the whole package ${name}; a missing package is not trusted as proof that ${version} is unpublished` };
  }
  if (res.status !== 200) return { state: 'unknown', detail: `npm lookup of ${name}: ${describe(res)}` };
  const doc = res.json;
  if (!doc || doc.name !== name || typeof doc.versions !== 'object' || doc.versions === null) {
    return { state: 'unknown', detail: `npm lookup of ${name}: malformed registry response` };
  }
  const entry = doc.versions[version];
  if (entry) return { state: 'present', gitHead: typeof entry.gitHead === 'string' ? entry.gitHead : null };
  if (doc.time && doc.time[version]) {
    return { state: 'unknown', detail: `${name}@${version} was published before and removed; npm will not accept it again` };
  }
  return { state: 'absent' };
}

function githubHeaders(token) {
  const h = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  if (token) h.authorization = `Bearer ${token}`;
  return h;
}

// Tag: present (with the commit it names), absent, or unknown.
export async function lookupTag({ repo, tag, token, fetch: fetchImpl }) {
  const headers = githubHeaders(token);
  const res = await request(fetchImpl, `${GITHUB_API}/repos/${repo}/git/ref/tags/${encodeURIComponent(tag)}`, { headers });
  if (res.status === 404) return { state: 'absent' };
  if (res.status !== 200) return { state: 'unknown', detail: `tag lookup ${tag}: ${describe(res)}` };
  const obj = res.json?.object;
  if (res.json?.ref !== `refs/tags/${tag}` || !obj?.sha) return { state: 'unknown', detail: `tag lookup ${tag}: malformed response` };
  if (obj.type === 'commit') return { state: 'present', sha: obj.sha };
  if (obj.type !== 'tag') return { state: 'unknown', detail: `tag ${tag} names a ${obj.type}, not a commit` };
  const inner = await request(fetchImpl, `${GITHUB_API}/repos/${repo}/git/tags/${obj.sha}`, { headers });
  const target = inner.json?.object;
  if (inner.status !== 200 || target?.type !== 'commit' || !target.sha) {
    return { state: 'unknown', detail: `annotated tag ${tag}: ${inner.status === 200 ? 'does not name a commit' : describe(inner)}` };
  }
  return { state: 'present', sha: target.sha };
}

// GitHub release: present, absent, or unknown.
export async function lookupRelease({ repo, tag, token, fetch: fetchImpl }) {
  const res = await request(fetchImpl, `${GITHUB_API}/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, { headers: githubHeaders(token) });
  if (res.status === 404) return { state: 'absent' };
  if (res.status !== 200) return { state: 'unknown', detail: `release lookup ${tag}: ${describe(res)}` };
  if (res.json?.tag_name !== tag) return { state: 'unknown', detail: `release lookup ${tag}: malformed response` };
  return { state: 'present' };
}

export function defaultGit(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

// The release commit is the latest commit reachable from HEAD that changed the
// release-please manifest, and it must carry this version in both the manifest and
// package.json. release-please changes the manifest only in its release pull request.
export function findReleaseCommit({ git, version, manifest = '.release-please-manifest.json' }) {
  let sha;
  try {
    sha = git(['log', '-1', '--format=%H', 'HEAD', '--', manifest]);
  } catch (err) {
    throw new Stop(`cannot read the history of ${manifest}: ${err.message}. The checkout needs full history (fetch-depth: 0).`);
  }
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Stop(`no commit reachable from HEAD changed ${manifest}; cannot identify the release commit`);
  let manifestVersion;
  let packageVersion;
  try {
    manifestVersion = JSON.parse(git(['show', `${sha}:${manifest}`]))['.'];
    packageVersion = JSON.parse(git(['show', `${sha}:package.json`])).version;
  } catch (err) {
    throw new Stop(`cannot read the release files at ${sha}: ${err.message}`);
  }
  if (manifestVersion !== version || packageVersion !== version) {
    throw new Stop(`the latest manifest change ${sha} carries manifest ${manifestVersion} and package.json ${packageVersion}, not ${version}; cannot identify the release commit`);
  }
  return sha;
}

// Pure decision over the gathered facts. Returns { action, create, notes } or throws Stop.
// action: 'publish' (then reconcile), 'reconcile' or 'noop'.
export function decide({ name, version, tag, head, releaseSha, npm, tagState, releaseState }) {
  const id = `${name}@${version}`;
  for (const [what, s] of [['npm', npm], ['tag', tagState], ['release', releaseState]]) {
    if (s.state === 'unknown') throw new Stop(`${what} state is unknown: ${s.detail}. Nothing was changed; rerun the job once the lookup works.`);
  }
  // npm, the tag and the release agree on one commit: that release is complete, also when the
  // manifest changed later. This is the first version, published before the manifest existed.
  if (npm.state === 'present' && npm.gitHead && tagState.state === 'present' && npm.gitHead === tagState.sha && releaseState.state === 'present') {
    const notes = tagState.sha === releaseSha ? [] : [`${id} is complete at ${tagState.sha}, before the latest manifest change ${releaseSha}; nothing is changed.`];
    return { action: 'noop', create: [], notes };
  }
  if (tagState.state === 'present' && tagState.sha !== releaseSha) {
    throw new Stop(`tag ${tag} names ${tagState.sha}, but the release commit is ${releaseSha}. The tag is not moved; reconcile it by hand (see CONTRIBUTING.md, Releases).`);
  }
  if (releaseState.state === 'present' && tagState.state !== 'present') {
    throw new Stop(`GitHub release ${tag} exists but tag ${tag} does not; reconcile by hand.`);
  }
  const missing = [];
  if (tagState.state === 'absent') missing.push('tag');
  if (releaseState.state === 'absent') missing.push('release');
  const notes = [];

  if (npm.state === 'absent') {
    if (head !== releaseSha) {
      throw new Stop(`${id} is not on npm, and this run is at ${head}, not at the release commit ${releaseSha}. Publishing from here would ship later changes as ${version}. Re-run the release workflow run for ${releaseSha}, or land a fix and release the next version (see CONTRIBUTING.md, Releases).`);
    }
    return { action: 'publish', create: missing, notes };
  }

  // npm has the version: never publish it again.
  if (npm.gitHead !== releaseSha) {
    const source = npm.gitHead ? `was built from ${npm.gitHead}` : 'records no source commit';
    if (missing.length) {
      throw new Stop(`${id} ${source}, not from the release commit ${releaseSha}, and the ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} missing. Which commit ${tag} should name needs an owner decision (see CONTRIBUTING.md, Releases).`);
    }
    notes.push(`${id} ${source}, not from the release commit ${releaseSha}; tag and release are complete, so nothing is changed.`);
    return { action: 'noop', create: [], notes };
  }
  if (missing.length) return { action: 'reconcile', create: missing, notes };
  return { action: 'noop', create: [], notes };
}

// The CHANGELOG section for this version at the release commit, as release notes.
export function releaseNotes({ git, sha, version }) {
  let text;
  try {
    text = git(['show', `${sha}:CHANGELOG.md`]);
  } catch {
    return 'See CHANGELOG.md.';
  }
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`) || l.startsWith(`## ${version}`));
  if (start < 0) return 'See CHANGELOG.md.';
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  if (end < 0) end = lines.length;
  return lines.slice(start, end).join('\n').trim();
}

async function gather({ env, fetch: fetchImpl, git }) {
  const pkg = JSON.parse(git(['show', 'HEAD:package.json']));
  const { name, version } = pkg;
  const tag = `v${version}`;
  const repo = env.GITHUB_REPOSITORY;
  if (!repo) throw new Stop('GITHUB_REPOSITORY is not set');
  const head = git(['rev-parse', 'HEAD']);
  const releaseSha = findReleaseCommit({ git, version });
  const token = env.GH_TOKEN;
  const [npm, tagState, releaseState] = await Promise.all([
    lookupNpm({ name, version, fetch: fetchImpl }),
    lookupTag({ repo, tag, token, fetch: fetchImpl }),
    lookupRelease({ repo, tag, token, fetch: fetchImpl }),
  ]);
  return { name, version, tag, repo, head, releaseSha, token, npm, tagState, releaseState };
}

async function createTag({ repo, tag, sha, token, fetch: fetchImpl }) {
  const res = await request(fetchImpl, `${GITHUB_API}/repos/${repo}/git/refs`, {
    method: 'POST',
    headers: { ...githubHeaders(token), 'content-type': 'application/json' },
    body: JSON.stringify({ ref: `refs/tags/${tag}`, sha }),
  });
  if (res.status === 201) return;
  // 422 usually means the tag appeared meanwhile: accept it only if it names the same commit.
  const now = await lookupTag({ repo, tag, token, fetch: fetchImpl });
  if (now.state === 'present' && now.sha === sha) return;
  throw new Stop(`could not create tag ${tag} at ${sha}: ${describe(res)}; tag is now ${now.state}${now.sha ? ` at ${now.sha}` : ''}`);
}

async function createRelease({ repo, tag, body, token, fetch: fetchImpl }) {
  const res = await request(fetchImpl, `${GITHUB_API}/repos/${repo}/releases`, {
    method: 'POST',
    headers: { ...githubHeaders(token), 'content-type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, name: tag, body }),
  });
  if (res.status === 201) return;
  const now = await lookupRelease({ repo, tag, token, fetch: fetchImpl });
  if (now.state === 'present') return;
  throw new Stop(`could not create GitHub release ${tag}: ${describe(res)}`);
}

function setOutputs(env, out) {
  if (!env.GITHUB_OUTPUT) return;
  appendFileSync(env.GITHUB_OUTPUT, Object.entries(out).map(([k, v]) => `${k}=${v}\n`).join(''));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function main(argv, { env = process.env, fetch: fetchImpl = globalThis.fetch, git = defaultGit, log = console.log, wait = sleep } = {}) {
  const [command, ...rest] = argv;
  const deps = { env, fetch: fetchImpl, git };

  if (command === 'plan') {
    const f = await gather(deps);
    const d = decide(f);
    for (const n of d.notes) log(`::warning::${n}`);
    log(`${f.name}@${f.version}: release commit ${f.releaseSha}, run at ${f.head}; npm ${f.npm.state}, tag ${f.tagState.state}, release ${f.releaseState.state} -> ${d.action}${d.create.length ? ` (create ${d.create.join(', ')})` : ''}`);
    setOutputs(env, { action: d.action, version: f.version, release_sha: f.releaseSha });
    return d;
  }

  if (command === 'confirm') {
    // After `npm publish`: a failure may mean another run published first. Re-read npm.
    const i = rest.indexOf('--publish-outcome');
    const outcome = i >= 0 ? rest[i + 1] : undefined;
    const pkg = JSON.parse(git(['show', 'HEAD:package.json']));
    const releaseSha = findReleaseCommit({ git, version: pkg.version });
    for (let attempt = 1; attempt <= 4; attempt++) {
      const npm = await lookupNpm({ name: pkg.name, version: pkg.version, fetch: fetchImpl });
      if (npm.state === 'present') {
        if (npm.gitHead === releaseSha) {
          log(`${pkg.name}@${pkg.version} is on npm from ${releaseSha}.`);
          return { confirmed: true };
        }
        throw new Stop(`${pkg.name}@${pkg.version} is on npm but ${npm.gitHead ? `built from ${npm.gitHead}` : 'records no source commit'}, not from ${releaseSha}. No tag or release is created; reconcile by hand.`);
      }
      if (attempt < 4) await wait(10000);
    }
    if (outcome === 'success') {
      log(`npm publish succeeded; the registry does not show ${pkg.version} yet. Continuing.`);
      return { confirmed: true };
    }
    throw new Stop(`npm publish did not succeed and the registry does not show ${pkg.name}@${pkg.version}. Nothing else is changed.`);
  }

  if (command === 'reconcile') {
    const f = await gather(deps);
    // The state is read again: publish may have just happened, or another run may have acted.
    // --published: this run published from the release commit and confirm accepted it, but the
    // registry may still serve the old document for a short while.
    if (rest.includes('--published') && f.npm.state === 'absent' && f.head === f.releaseSha) {
      f.npm = { state: 'present', gitHead: f.releaseSha };
    }
    const d = decide(f);
    if (d.action === 'publish') throw new Stop(`${f.name}@${f.version} is not visible on npm yet; the tag and release are left for the next run.`);
    for (const n of d.notes) log(`::warning::${n}`);
    if (d.create.includes('tag')) {
      await createTag({ repo: f.repo, tag: f.tag, sha: f.releaseSha, token: f.token, fetch: fetchImpl });
      log(`Created tag ${f.tag} at ${f.releaseSha}.`);
    }
    if (d.create.includes('release')) {
      const body = releaseNotes({ git, sha: f.releaseSha, version: f.version });
      await createRelease({ repo: f.repo, tag: f.tag, body, token: f.token, fetch: fetchImpl });
      log(`Created GitHub release ${f.tag}.`);
    }
    if (!d.create.length) log(`${f.tag}: tag and release are complete.`);
    return d;
  }

  throw new Stop(`unknown command ${command ?? '(none)'}; use plan, confirm or reconcile`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`::error::${err instanceof Stop ? err.message : err.stack ?? err}`);
    process.exit(1);
  });
}
