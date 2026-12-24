# Copilot instructions

## Pull requests

- Title format: `[Prefix] Summary`, where Prefix is one of `Feature`, `Enhancement`, `Bug`, `Major`, `Chore`, `Docs`, `Dependency`, `Workflow`. No conventional-commit prefixes (`feat:`, `fix(scope):`).
- `[Major]` only for breaking changes to config, API, MQTT topics or the CRD.
- Apply exactly one `kind/*` label matching the prefix: Feature and Enhancement `kind/feature`, Bug `kind/bug`, Major `kind/major`, Chore `kind/chore`, Docs `kind/documentation`, Dependency `kind/dependency`, Workflow `kind/workflow`.
- Add `impact/*` labels where they apply: `impact/breaking` (only with `[Major]`), `impact/config`, `impact/migration`, `impact/helm`, `impact/mqtt`, `impact/api`.
- Use only the labels listed in `CONTRIBUTING.md`. Do not create labels.
- PR body: fill in `.github/pull_request_template.md`. Plain, short English. No narration, no restating the diff.

## Issues

- Set the issue type and exactly one matching `kind/*` label: Bug `kind/bug`, Feature `kind/feature`, Task `kind/chore`/`kind/workflow`/`kind/documentation`/`kind/dependency`/`kind/support`.

## Commits

- Commit subjects follow the same `[Prefix] Summary` format.

## Code comments

- Comment why, not what. No narration of the change history in comments.

See `CONTRIBUTING.md` for the full standard.
