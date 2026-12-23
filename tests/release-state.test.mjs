// Simulation of .github/scripts/release-state.mjs with stubbed registry, GitHub and git.
// No network, no credentials: every request goes to an in-memory stub that records it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { main, Stop } from '../.github/scripts/release-state.mjs';

const NAME = '@example/pkg';
const V = '1.2.0';
const R = 'a'.repeat(40); // release commit
const LATER = 'b'.repeat(40); // a later unrelated commit on main
const OTHER = 'c'.repeat(40);
const REPO = 'example/pkg';
const NPM_URL = 'https://registry.npmjs.org/@example%2fpkg';
const GH = `https://api.github.com/repos/${REPO}`;

// World: the remote state the stubs serve. Mutated by POSTs, so repeated runs see their own effects.
function world(over = {}) {
  return {
    npm: { status: 200, body: { name: NAME, versions: { '1.1.0': { gitHead: OTHER } }, time: {} } },
    tag: null, // { sha, annotated? } or { status } for a failing lookup
    release: null, // true, or { status }
    tagPostStatus: null, // force a POST response, e.g. 422 with a concurrent tag
    raceTagSha: null, // tag that "appears" when the POST is rejected
    ...over,
  };
}

function npmWith(version, gitHead) {
  return { status: 200, body: { name: NAME, versions: { [version]: gitHead === undefined ? {} : { gitHead } }, time: { [version]: 't' } } };
}

function stubFetch(w, calls) {
  return async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url });
    const reply = (status, body) => ({ status, text: async () => (typeof body === 'string' ? body : body === undefined ? '' : JSON.stringify(body)) });
    if (url === NPM_URL) {
      if (w.npm.throws) throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      return reply(w.npm.status, w.npm.body);
    }
    if (url === `${GH}/git/ref/tags/v${V}`) {
      if (w.tag?.status) return reply(w.tag.status, { message: 'err' });
      if (!w.tag) return reply(404, { message: 'Not Found' });
      return reply(200, { ref: `refs/tags/v${V}`, object: w.tag.annotated ? { type: 'tag', sha: 'f'.repeat(40) } : { type: 'commit', sha: w.tag.sha } });
    }
    if (url === `${GH}/git/tags/${'f'.repeat(40)}`) return reply(200, { object: { type: 'commit', sha: w.tag.sha } });
    if (url === `${GH}/releases/tags/v${V}`) {
      if (w.release?.status) return reply(w.release.status, { message: 'err' });
      return w.release ? reply(200, { tag_name: `v${V}` }) : reply(404, { message: 'Not Found' });
    }
    if (url === `${GH}/git/refs` && method === 'POST') {
      const { ref, sha } = JSON.parse(init.body);
      assert.equal(ref, `refs/tags/v${V}`);
      if (w.tagPostStatus) {
        if (w.raceTagSha) w.tag = { sha: w.raceTagSha };
        return reply(w.tagPostStatus, { message: 'Reference already exists' });
      }
      if (w.tag) return reply(422, { message: 'Reference already exists' });
      w.tag = { sha };
      return reply(201, {});
    }
    if (url === `${GH}/releases` && method === 'POST') {
      const body = JSON.parse(init.body);
      assert.equal(body.tag_name, `v${V}`);
      w.releaseBody = body.body;
      if (w.release) return reply(422, { message: 'already_exists' });
      w.release = true;
      return reply(201, {});
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
}

// git stub: HEAD may be the release commit or a later commit; the manifest history ends at R.
function stubGit({ head = R, manifestVersion = V, packageAtR = V } = {}) {
  return (args) => {
    const key = args.join(' ');
    if (key === 'show HEAD:package.json') return JSON.stringify({ name: NAME, version: V });
    if (key === 'rev-parse HEAD') return head;
    if (key === 'log -1 --format=%H HEAD -- .release-please-manifest.json') return R;
    if (key === `show ${R}:.release-please-manifest.json`) return JSON.stringify({ '.': manifestVersion });
    if (key === `show ${R}:package.json`) return JSON.stringify({ name: NAME, version: packageAtR });
    if (key === `show ${R}:CHANGELOG.md`) return `# Changelog\n\n## [${V}](link) (date)\n\n* a change\n\n## [1.1.0](link)\n\n* old\n`;
    throw new Error(`unexpected git ${key}`);
  };
}

async function run(cmd, w, gitOpts = {}, extra = []) {
  const calls = [];
  const logs = [];
  const deps = { env: { GITHUB_REPOSITORY: REPO, GH_TOKEN: 'stub' }, fetch: stubFetch(w, calls), git: stubGit(gitOpts), log: (m) => logs.push(m), wait: async () => {} };
  try {
    const result = await main([cmd, ...extra], deps);
    return { result, calls, logs };
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
    return { stop: err.message, calls, logs };
  }
}

const mutations = (calls) => calls.filter((c) => c.method !== 'GET');

test('confirmed absence at the release commit plans a publish', async () => {
  const { result, calls } = await run('plan', world());
  assert.equal(result.action, 'publish');
  assert.deepEqual(result.create, ['tag', 'release']);
  assert.deepEqual(mutations(calls), []);
});

for (const [label, npm] of [
  ['timeout', { throws: true }],
  ['rate limit', { status: 429, body: {} }],
  ['access error', { status: 403, body: {} }],
  ['server failure', { status: 503, body: 'oops' }],
  ['malformed response', { status: 200, body: 'not json' }],
  ['wrong package document', { status: 200, body: { name: '@other/pkg', versions: {} } }],
  ['ambiguous missing package', { status: 404, body: { error: 'Not found' } }],
  ['version published before and removed', { status: 200, body: { name: NAME, versions: {}, time: { [V]: 't' } } }],
]) {
  test(`npm lookup ${label} stops without publishing`, async () => {
    const { stop, calls } = await run('plan', world({ npm }));
    assert.match(stop, /npm state is unknown/);
    assert.deepEqual(mutations(calls), []);
  });
}

test('a failed GitHub release lookup is not read as absence', async () => {
  const { stop } = await run('plan', world({ npm: npmWith(V, R), tag: { sha: R }, release: { status: 500 } }));
  assert.match(stop, /release state is unknown/);
});

test('a failed tag lookup is not read as absence', async () => {
  const { stop } = await run('plan', world({ tag: { status: 502 } }));
  assert.match(stop, /tag state is unknown/);
});

test('an already complete release is a no-op, also on a later main commit', async () => {
  for (const head of [R, LATER]) {
    const { result, calls } = await run('plan', world({ npm: npmWith(V, R), tag: { sha: R }, release: true }), { head });
    assert.equal(result.action, 'noop');
    assert.deepEqual(mutations(calls), []);
  }
});

test('npm published but GitHub release creation failed: create only the release', async () => {
  const w = world({ npm: npmWith(V, R), tag: { sha: R } });
  const plan = await run('plan', w, { head: LATER });
  assert.equal(plan.result.action, 'reconcile');
  assert.deepEqual(plan.result.create, ['release']);
  const rec = await run('reconcile', w, { head: LATER });
  assert.deepEqual(mutations(rec.calls).map((c) => c.url), [`${GH}/releases`]);
  assert.match(w.releaseBody, /^## \[1\.2\.0\]/);
  assert.doesNotMatch(w.releaseBody, /1\.1\.0/);
});

test('missing tag and release with proven identity: create the tag at the release commit, then the release', async () => {
  const w = world({ npm: npmWith(V, R) });
  const rec = await run('reconcile', w, { head: LATER });
  assert.deepEqual(mutations(rec.calls).map((c) => c.url), [`${GH}/git/refs`, `${GH}/releases`]);
  assert.equal(w.tag.sha, R);
});

test('repeated recovery is idempotent', async () => {
  const w = world({ npm: npmWith(V, R) });
  await run('reconcile', w, { head: LATER });
  const again = await run('reconcile', w, { head: LATER });
  assert.deepEqual(mutations(again.calls), []);
  assert.equal(again.result.action, 'noop');
});

test('an annotated tag is followed to its commit', async () => {
  const { result } = await run('plan', world({ npm: npmWith(V, R), tag: { sha: R, annotated: true }, release: true }));
  assert.equal(result.action, 'noop');
});

test('moved main: version missing on npm is not published from a later commit', async () => {
  const { stop, calls } = await run('plan', world({ tag: { sha: R }, release: true }), { head: LATER });
  assert.match(stop, /not at the release commit/);
  assert.deepEqual(mutations(calls), []);
});

test('a tag on the wrong commit is never moved or accepted', async () => {
  const { stop, calls } = await run('reconcile', world({ npm: npmWith(V, R), tag: { sha: OTHER } }));
  assert.match(stop, /names c{40}, but the release commit is a{40}/);
  assert.deepEqual(mutations(calls), []);
});

test('a complete release made before the manifest existed is a no-op', async () => {
  // The first version was published by hand; the manifest came with a later commit.
  const { result, logs, calls } = await run('plan', world({ npm: npmWith(V, OTHER), tag: { sha: OTHER }, release: true }), { head: LATER });
  assert.equal(result.action, 'noop');
  assert.ok(logs.some((l) => l.includes(OTHER)));
  assert.deepEqual(mutations(calls), []);
});

test('npm built from another commit with complete tag and release: warn, change nothing', async () => {
  const { result, logs, calls } = await run('plan', world({ npm: npmWith(V, LATER), tag: { sha: R }, release: true }), { head: LATER });
  assert.equal(result.action, 'noop');
  assert.ok(logs.some((l) => l.startsWith('::warning::') && l.includes(LATER)));
  assert.deepEqual(mutations(calls), []);
});

test('npm built from another commit with a missing artifact stops for the owner', async () => {
  const { stop } = await run('plan', world({ npm: npmWith(V, LATER), tag: { sha: R } }));
  assert.match(stop, /owner decision/);
});

test('npm without a recorded source commit and a missing artifact stops', async () => {
  const { stop } = await run('plan', world({ npm: npmWith(V, undefined) }));
  assert.match(stop, /records no source commit/);
});

test('a release without its tag stops', async () => {
  const { stop } = await run('plan', world({ npm: npmWith(V, R), release: true }));
  assert.match(stop, /exists but tag/);
});

test('a concurrent tag for the same commit is accepted; for another commit it stops', async () => {
  const same = world({ npm: npmWith(V, R), tagPostStatus: 422, raceTagSha: R });
  assert.equal((await run('reconcile', same)).result.action, 'reconcile');
  const other = world({ npm: npmWith(V, R), tagPostStatus: 422, raceTagSha: OTHER });
  assert.match((await run('reconcile', other)).stop, /could not create tag/);
});

test('release commit identity must carry the version', async () => {
  const { stop } = await run('plan', world(), { manifestVersion: '1.1.0' });
  assert.match(stop, /cannot identify the release commit/);
});

test('confirm after a failed publish: a concurrent publish from the release commit is accepted', async () => {
  const { result } = await run('confirm', world({ npm: npmWith(V, R) }), {}, ['--publish-outcome', 'failure']);
  assert.equal(result.confirmed, true);
});

test('confirm after a failed publish with the version still absent stops', async () => {
  const { stop } = await run('confirm', world(), {}, ['--publish-outcome', 'failure']);
  assert.match(stop, /did not succeed/);
});

test('confirm stops when npm shows the version from another commit', async () => {
  const { stop } = await run('confirm', world({ npm: npmWith(V, OTHER) }), {}, ['--publish-outcome', 'failure']);
  assert.match(stop, /not from a{40}/);
});

test('after a successful publish the registry may lag; reconcile still creates the tag at the release commit', async () => {
  const w = world();
  const conf = await run('confirm', w, {}, ['--publish-outcome', 'success']);
  assert.equal(conf.result.confirmed, true);
  const rec = await run('reconcile', w, {}, ['--published']);
  assert.equal(w.tag.sha, R);
  assert.equal(rec.result.action, 'reconcile');
});

test('without --published, reconcile never creates artifacts for an unpublished version', async () => {
  const { stop, calls } = await run('reconcile', world());
  assert.match(stop, /not visible on npm/);
  assert.deepEqual(mutations(calls), []);
});

test('every file that release-please keeps has the same version', () => {
  const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const { version } = json('package.json');
  assert.equal(json('.release-please-manifest.json')['.'], version);
  assert.equal(json('package-lock.json').version, version);
  assert.ok(readFileSync('src/version.ts', 'utf8').includes(`"${version}"; // x-release-please-version`));
});
