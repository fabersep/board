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
- **Both providers behave the same.** A card operation needs a test in the shared suite that runs on SQLite and Vikunja. CI has no Vikunja, so those tests are skipped there; say in the pull request if you ran them.
- **No deletion and no wider access.** Board has no tools that delete cards or raise an agent's access.
- **Keep private data out.** The privacy check reads files and Git history. Commit with your GitHub noreply address.
- **Titles.** Write pull request titles as [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `test:` or `chore:`.

The maintainer merges and publishes.

## License

By contributing you agree that your contribution is licensed under [Apache-2.0](LICENSE).
