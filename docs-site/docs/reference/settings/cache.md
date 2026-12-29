---
title: Cache
---

# Cache

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

A Redis or Valkey server that keeps energy totals across restarts.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `Cache` | object |  | A Redis or Valkey server that keeps energy totals across restarts. |
| `Cache.Enabled` | bool | `false` | Keep energy totals in Redis or Valkey, so they survive restarts and are shared between instances. |
| `Cache.Connection` | string | `localhost:6379` | Redis/Valkey endpoint, host:port. A full StackExchange.Redis connection string also works, e.g. "valkey:6379,ssl=false". |
| `Cache.Password` | string (secret) |  | Password, if the instance requires one. Leave blank for an unauthenticated instance on a trusted network. |
| `Cache.KeyPrefix` | string | `rpdu2mqtt:` | Put before every key, so the server can be shared with other apps. |
| `Cache.ConnectTimeoutSeconds` | int | `5` | Seconds to wait when connecting before falling back to local state. |
