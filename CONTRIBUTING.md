# Contributing to Soviff

Bug reports, documentation fixes and pull requests are welcome. By taking part you agree to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Security problem?** Follow [SECURITY.md](SECURITY.md). Do not open a public issue.
- **Bug fix?** Open a pull request directly.
- **New feature or changed behaviour?** Open an issue or a
  [discussion](https://github.com/stormhop/soviff/discussions) first, so we can agree on the approach.

## Setup

The [development guide](docs/development.md) lists the prerequisites and commands. `make dev` starts the app
with hot reload.

During development, run one focused check at a time. For example, `make check AREA=projectless` covers chats
without a project. Add `PLAN=1` to see the files and browser scenarios before starting. The
[local testing guide](docs/development.md#local-testing) lists the available areas and single-test commands.

## Pull requests

- Keep one logical change per pull request.
- Run `make test`, then `gofmt -l .` and `go vet ./...` in `apps/desktop`.
- Cover changed behaviour with a Go, Vitest or browser smoke test.
- Check interface changes in the light and dark themes, in English and Russian. Attach screenshots.
- Keep GitLab and GitHub screens in English in every app language. This includes lists, dialogs, review actions, checks, dates and loading states. Preserve user content and keep the surrounding interface and Jira in the selected app language.
- Use `shared/i18n/english` for GitLab and GitHub controls. For localized screens, add interface text through i18n with the Russian translation in `apps/desktop/frontend/src/shared/i18n/ru.json`.
- Do not add comments to the code. Explain the reasoning in the commit message or pull request.
- Use [Conventional Commits](https://www.conventionalcommits.org/) such as `fix(chat): keep the draft after a restart`.
- Add a line under `Unreleased` in `CHANGELOG.md` when users will notice the change.

Accepted changes are rebased onto `main` locally, so GitHub may show your pull request as closed instead of merged.

## License

Contributions are licensed under the [Apache License 2.0](LICENSE), as described in section 5 of the license.
Only submit work you have the right to contribute, and name the source and license of any third-party code.
