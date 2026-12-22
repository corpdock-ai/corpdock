# Contributing to CorpDock

[简体中文](./CONTRIBUTING.md) · [Unclaimed first issues](https://github.com/corpdock-ai/corpdock/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22%20no%3Aassignee%20-label%3A%22in%20progress%22) · [Help wanted](https://github.com/corpdock-ai/corpdock/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22help%20wanted%22) · [Discussions](https://github.com/corpdock-ai/corpdock/discussions)

A useful first contribution can be a small regression test, a clearer example or a reproducible report. We welcome English and Chinese.

## Pick a task and open a PR

1. Search [issues](https://github.com/corpdock-ai/corpdock/issues) and [pull requests](https://github.com/corpdock-ai/corpdock/pulls) first. Use an [issue form](https://github.com/corpdock-ai/corpdock/issues/new/choose) for a new report or [Q&A](https://github.com/corpdock-ai/corpdock/discussions/categories/q-a) for setup questions. Keep credentials, customer data and undisclosed security details out of public posts.
2. Start with `good first issue` or browse `help wanted`. Check the assignee, the `in progress` label and recent comments. Leave a short note such as “I'd like to add a failing test for CRLF input and then update the parser.” Wait for confirmation before starting. Discuss larger changes first.
3. Fork the repository, clone your fork and branch from the latest `main` with a command such as `git switch -c fix/wiki-line-endings`. Keep each PR focused. Share a sanitized error if stuck or leave a note if you need to release the task.
4. Run the checks below. Push your branch to your fork and open a PR against `corpdock-ai/corpdock:main`. Use `Closes #123` for a complete fix or `Refs #123` for partial work. Include test results and skipped checks. Open a draft for early feedback.

## Run a single test

From the repository root, try either command with Node.js 22.23.1. These two tests run without installing packages, starting Docker or configuring a model.

```sh
node --test web/tests/wikiLinks.test.ts
node --test web/tests/knowledgeUpload.test.ts
```

For a Wiki fix, read the [parser](./web/src/lib/wikiLinks.ts) and [tests](./web/tests/wikiLinks.test.ts). Reproduce the problem with a failing example, make the change and rerun the tests.

## Verification

- **Docs** — Preview Markdown and verify new links, examples and commands. Update architecture, user docs and changelog when adding interfaces, settings or plugins.
- **Frontend** — Run `npm ci`, `npm test` and `npm run build` in `web/`. For UI changes check Simplified Chinese, English and Japanese at 1440×900 and attach sanitized screenshots.
- **Backend** — Use Go 1.26 in `server/`. Check that `gofmt -l .` prints nothing, then run `go vet ./...` and `go test -race -count=1 ./...`.
- **Full checks** — Follow the [engineering checklist](./AGENTS.md) for code changes. With Go, Node, Python 3, Make and web dependencies installed, run `make test && make build-web` from the root. If blocked, say which checks remain and ask for help in the PR.
- **Isolated tests** — Run `make smoke` only on an isolated seeded test instance. It writes data and revokes test sessions. Set `CORPDOCK_URL` explicitly and provide a test-only `CORPDOCK_SMOKE_PASSWORD` or the [per-role settings](./scripts/smoke-e2e.sh). Never target production. Use `make doctor` for a health check.
- **AI assistance** — Review the entire diff and be ready to explain the change and its limits. Keep private data and credentials out of prompts and commits.

## Commit messages

Use `type(scope): summary`, for example `test(web): cover directory read failures`. Use `feat`, `fix`, `arch`, `docs`, `ui`, `refactor`, `test` or `chore`. Common scopes include `web`, `api`, `rag`, `db` and `deploy`. Releases follow `vMAJOR.MINOR.PATCH`.
