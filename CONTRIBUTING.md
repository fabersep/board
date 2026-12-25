# Contributing to FaberSEP Board

Thanks for helping. Bug reports, doc fixes and pull requests are all welcome.

## Report a bug

[Open an issue](https://github.com/fabersep/board/issues) with:

- what you ran, what you expected and what happened;
- the output of `faber-board --version` and `faber-board doctor` (remove paths, server addresses and names first);
- your operating system, Node.js version, provider and AI tool.

Report security problems [privately](SECURITY.md).

## Make a change

You need Node.js 24 or newer.

```sh
git clone https://github.com/fabersep/board.git
cd board
npm ci
npm run typecheck
npm test
npm run check:privacy
```

- **Specs come first.** Behavior is defined in the [feature PRD and acceptance criteria](docs/features/README.md). For a change in behavior, open an issue before you write code. The same pull request updates the spec.
- **All providers behave the same.** A card operation needs a test in the shared suite that runs on SQLite, Vikunja and GitHub Issues. CI has no Vikunja and uses a stand-in for GitHub, so the tests on the real services are skipped there; say in the pull request if you ran them.
- **No deletion and no wider access.** Board has no tools that delete cards or raise an agent's access.
- **Keep private data out.** The privacy check reads files and Git history. Commit with your GitHub noreply address.
- **Titles.** Write pull request titles as [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `test:` or `chore:`.

The maintainer merges and publishes.

## Releases

Releases are automatic ([release.yml](.github/workflows/release.yml)). Only 0.1.0 was published by hand.

1. After a `feat:`, `fix:` or `perf:` lands on `main`, release-please opens or updates a `chore(main): release x.y.z` pull request. It changes the version and writes the `CHANGELOG.md` entry. Do not edit either by hand.
2. A bot opens that pull request, so GitHub may hold its checks until a maintainer approves the run. `verify` must pass before the merge.
3. Merging it is the release. The tag and the GitHub release are created at that commit, and the publish job tests it and publishes it to npm with provenance.

The publish job reads npm, the tag and the GitHub release on every push to `main`. It publishes only from the release commit, never publishes a version twice and never moves a tag. A failed lookup stops it and changes nothing. When it fails, its message says why:

- **Lookup failed:** run the failed job again later.
- **Version not on npm:** if the cause was temporary, run the release workflow of the release commit again. If that commit is broken, land a `fix:` and release the next version.
- **On npm, but the tag or GitHub release is missing:** run the latest release workflow again. It creates only what is missing.
- **Tag, release and npm disagree:** the maintainer decides. Do not move or delete a published tag.

## License

By contributing you agree that your contribution is licensed under [Apache-2.0](LICENSE).
