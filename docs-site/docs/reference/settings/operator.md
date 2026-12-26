---
title: Operator
---

# Operator

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

Check for new versions on Kubernetes, and optionally install them.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `Operator` | object |  | Check for new versions on Kubernetes, and optionally install them. |
| `Operator.Enabled` | bool | `false` | Let this app check for and install its own updates on Kubernetes. Only works with the Kubernetes config source and the 'operator' role. |
| `Operator.CheckForUpdates` | bool | `true` | Look for newer versions and show them on the Diagnostics page. Does not install anything. |
| `Operator.CheckIntervalHours` | int | `6` | How often to check the registry for updates, in hours. |
| `Operator.Policy` | one of `Patch`, `Minor`, `Major` | `Minor` | How far an update may move the deployed version: Patch (same major.minor), Minor (same major, no breaking changes), or Major (any newer release). |
| `Operator.AutoUpdate` | bool | `false` | Install new versions as they appear, within the limit set by Policy. Each update restarts the app. |
| `Operator.Registry` | string |  | Override the registry host to query (e.g. ghcr.io). Defaults to the registry of the currently-deployed image. |
| `Operator.Repository` | string |  | Override the repository to query (e.g. xtremeownage/rpdu2mqtt). Defaults to the repository of the currently-deployed image. |
