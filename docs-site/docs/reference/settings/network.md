---
title: Network
---

# Network

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

Network connections.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `Network` | object |  | Network connections. |
| `Network.IPVersion` | one of `Auto`, `PreferIPv4`, `PreferIPv6` | `Auto` | Tried first; the other is the fallback. Auto: IPv4 first. Used by Modbus TCP, EG4, Kasa and Tigo. |
