---
title: Debug
---

# Debug

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

Options for troubleshooting.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `Debug` | object |  | Options for troubleshooting. |
| `Debug.PublishMessages` | bool | `true` | Turn off to run everything without sending any messages to the broker. |
| `Debug.PrintDiscovery` | bool | `false` | Log the Home Assistant discovery JSON to the console (verbose; for troubleshooting discovery). |
