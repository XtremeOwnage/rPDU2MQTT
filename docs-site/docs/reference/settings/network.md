---
title: Network
---

# Network

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

Network connections.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `Network` | object |  | Network connections. |
| `Network.IPVersion` | one of `Auto`, `PreferIPv4`, `PreferIPv6` | `Auto` | Which address to try first when a host name has both. Used by Modbus TCP, EG4, Kasa and Tigo. <br>`Auto`: Same as Prefer IPv4.<br>`PreferIPv4`: Tries IPv4 first, then IPv6.<br>`PreferIPv6`: Tries IPv6 first, then IPv4. |
