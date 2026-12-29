# Contributing

## Pull request titles

Every PR title starts with one of these prefixes, then a space and a short summary in the imperative:

| Prefix | Use for | Label |
|---|---|---|
| `[Feature]` | New functionality | `kind/feature` |
| `[Enhancement]` | An improvement to something that already exists | `kind/feature` |
| `[Bug]` | A fix for something not working as intended | `kind/bug` |
| `[Major]` | A breaking change (config, API, MQTT topics, CRD) that needs a major version bump | `kind/major` |
| `[Workflow]` | GitHub Actions workflows and repository automation (`.github/`) | `kind/workflow` |
| `[Chore]` | Refactoring, tests, build, release housekeeping | `kind/chore` |
| `[Docs]` | Documentation only | `kind/documentation` |
| `[Dependency]` | Dependency updates | `kind/dependency` |

Examples:

```
[Feature] Add hour windows to the Trends pages
[Bug] Re-subscribe to MQTT topics after a reconnect
[Workflow] Scope CI and Docker workflows by path
```

PRs are squash-merged, so the title becomes the commit message on `main`. Generated release notes are grouped by the `kind/*` label ([`.github/release.yml`](.github/release.yml)).

## Pull request descriptions

New PRs start from [the template](.github/pull_request_template.md). Say what the issue or feature is, why it matters, and what the PR does, in plain English. The first two sections are required, except on Dependabot PRs.

## Tests

- Unit tests are in `rPDU2MQTT.Tests`. Run them with `dotnet test`.
- A bug fix includes a test that fails without the fix.
- New behavior has a test.
- Test every way a setting is read (YAML, CRD, import, GUI), including letter case.
- Tests for a plugin go in `rPDU2MQTT.Tests/Plugins/<Plugin>`, in the namespace `rPDU2MQTT.Tests.Plugins.<Plugin>`.
- Documentation, workflow and dependency PRs do not need new tests.

## Settings

- Every setting has `[Description]`: what it does and when to change it. The label already says its name.
- A fixed set of values is an enum. Each value has `[Description]`, and `[Display(Name = "…")]` when the name alone does not read well.
- A string setting that needs lowercase or hyphenated saved values uses `[Choices(typeof(TheEnum))]`, with `[EnumMember(Value = "saved-text")]` on each value. A list of them uses `[ItemAllowedValues]`.
- Never rename a saved key or value. Set the label with `[Display(Name = "…")]` instead.
- `HelpCheck.Complete` fails a setting or value with no description. A new plugin gets its own `<Plugin>HelpTests`.
- After changing settings, regenerate the CRDs (`--emit-crd`), `rPDU2MQTT.Web/web/schema.fixture.json` and the settings reference (`--emit-schema`).

## Naming

- Acronyms are all caps, in code and in text: `IPVersion`, `PDUInstanceFactory`, `MQTTIntegration`, "IP address", "node ID". Never `Ip`, `Pdu`, `Mqtt` or "id".
- Brand names keep their own spelling: EmonCMS, OneView, GridBOSS, IoTaWatt.
- Existing exceptions: saved config keys and values, public types in `rPDU2MQTT.Core` and `rPDU2MQTT.Abstractions` (external plugins compile against them), and project and folder names (`EnabledPlugins` and `DisabledPlugins` refer to them).

## Issue types

Every issue has a GitHub issue type that agrees with its `kind/*` label:

| Issue type | Label |
|---|---|
| Bug | `kind/bug` |
| Feature | `kind/feature` |
| Task | `kind/chore`, `kind/workflow`, `kind/documentation`, `kind/dependency` or `kind/support` |

The **Issue Standards** workflow sets the type from the label, or adds the label from the type when there is none.

## Labels

- **kind/** (required on PRs): exactly one, matching the title prefix. The PR check adds it from the prefix if none is set.
- **kind/support**: questions and support requests (issues only).
- **impact/**: optional, any number. What an upgrade means for users:

  | Label | Use when | Applied |
  |---|---|---|
  | `impact/breaking` | Users must change something to upgrade | Automatically with `[Major]`; only allowed with `[Major]` |
  | `impact/config` | The config schema or CRD changes (keys added, renamed, removed or re-typed) | Automatically from changed paths |
  | `impact/migration` | Existing config, history or state is migrated on upgrade | By hand |
  | `impact/helm` | Chart values or templates change | Automatically from `charts/` |
  | `impact/mqtt` | Published MQTT topics or Home Assistant entities change | By hand |
  | `impact/api` | The REST API contract changes | By hand |

  Release notes list `impact/breaking` PRs under Breaking Changes, then `impact/migration` and `impact/config` under Migrations and Config Changes, ahead of the `kind/*` sections.
- **priority/high**, **priority/low**: optional. No priority label means normal.
- **needs-triage**, **needs-info**: issue triage state.
- **good first issue**, **help wanted**: for contributors.

Duplicates and won't-fix are recorded by closing the issue with that reason, not with a label.

## Checks

The **PR Standards** workflow fails a PR whose title has no valid prefix, whose What or Why section is empty, whose `kind/*` label is missing, duplicated, or does not match the prefix, or whose `[Major]` prefix and `impact/breaking` label disagree.
