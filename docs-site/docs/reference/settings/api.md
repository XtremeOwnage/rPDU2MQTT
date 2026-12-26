---
title: API
---

# API

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

Read-only REST API + OpenAPI/Scalar docs

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `Api` | object |  | Read-only REST API + OpenAPI/Scalar docs |
| `Api.Enabled` | bool | `false` | Serve readings at /api/v1/ on its own port, with browsable docs. Reading needs no login, so keep the port on a trusted network. |
| `Api.Port` | int | `8082` | Port the REST API + docs listen on. |
| `Api.ApiKey` | string (secret) |  | Set a key to allow control requests, which must send it in an 'X-Api-Key' header. Blank makes the API read-only. Reading never needs the key. Can also be set with RPDU2MQTT_API_KEY. |
| `Api.McpEnabled` | bool | `false` | Serve a read-only MCP (Model Context Protocol) endpoint at /mcp on the API port, so AI assistants can query instances, readings, flow and history. Requires Api.ApiKey; clients send it as a Bearer token, an 'X-Api-Key' header, or a 'key' query parameter. |
