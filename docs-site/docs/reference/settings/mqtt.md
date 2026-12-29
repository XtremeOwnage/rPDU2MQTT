---
title: MQTT
---

# MQTT

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

The broker readings are published to, and that MQTT sources are read from.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `MQTT` | object |  | The broker readings are published to, and that MQTT sources are read from. |
| `MQTT.Credentials` | object |  | Leave blank if the broker allows anonymous access. |
| `MQTT.Credentials.Username` | string |  | Username to log in as |
| `MQTT.Credentials.Password` | string (secret) |  | Password to login with |
| `MQTT.ClientID` | string |  | Name this bridge connects to the broker with. Two clients with the same ID disconnect each other. |
| `MQTT.ImportProfiles` | list |  | How to read another publisher's topics on the MQTT Import page, for publishers with no built-in profile (ESPHome and Z-Wave JS are built in). A profile says which topics to look at and what each one measures, so the page can offer them as energy-flow nodes. For a publisher sending 'tele/kitchen/SENSOR/Power', the pattern 'tele/{device}/SENSOR/{measure}' captures device 'kitchen' and measure 'Power', and a Metrics entry of Power -> realpower says what that measure is. |
| `MQTT.ImportProfiles[].Name` | string |  | Name shown in the MQTT Import source list. |
| `MQTT.ImportProfiles[].Filter` | string |  | Topics to search, e.g. 'tele/#'. Avoid a bare '#': some brokers refuse it. |
| `MQTT.ImportProfiles[].Pattern` | string |  | Topic layout. {device} and {measure} mark the parts to read and '+' matches any one level, e.g. 'tele/{device}/SENSOR/{measure}'. Both can be in one level: 'esphome/devices/+/sensor/{device}_{measure}/state' reads 'n30_2_1_current' as device 'n30_2_1' and measure 'current'. The measure must be listed under Metrics. |
| `MQTT.ImportProfiles[].JsonField` | string |  | Field holding the value when the payload is JSON — dotted for nesting. Leave blank when the payload is the bare number. |
| `MQTT.ImportProfiles[].Metrics` | map |  | What each {measure} is, e.g. Power is realpower. Measures not listed are ignored. Use 'energy_d' for an energy counter the device resets every day. |
| `MQTT.ImportProfiles[].Tags` | list |  | Tags added to every node imported with this profile. Exclude one of them on a destination to avoid sending readings back where they came from. |
| `MQTT.ParentTopic` | string | `rPDU2MQTT` | First part of the topics readings are published to. |
| `MQTT.Connection` | object |  | Connection details for MQTT Broker |
| `MQTT.Connection.Scheme` | one of `mqtt`, `mqtts`, `ws`, `wss` |  | How to reach the broker. Leave unset to infer from the port. <br>`mqtt`: Unencrypted. Default port 1883.<br>`mqtts`: Encrypted with TLS. Default port 8883.<br>`ws`: Unencrypted, over WebSocket. Use it when only the broker's WebSocket port is reachable.<br>`wss`: Encrypted, over WebSocket. |
| `MQTT.Connection.Host` | string |  | Hostname or IP to connect to. |
| `MQTT.Connection.Port` | int |  | The port to connect to. Range 0–65535. |
| `MQTT.Connection.Timeout` | int |  | Seconds to wait for a connection. Range 1–3600. |
| `MQTT.Connection.ValidateCertificate` | bool | `true` | Enables certificate validation |
| `MQTT.PublishTimeoutSeconds` | int | `15` | Seconds to wait for the broker to confirm a message. After that the publish fails with an error in the log. Range 1–600. |
| `MQTT.KeepAlive` | int |  | The keepalive interval for the MQTT connection in seconds. Range 1–2147483647. |
| `MQTT.LastWill` | bool | `true` | Publish a Last-Will message and set an availability topic on entities, so Home Assistant marks them unavailable immediately when the bridge disconnects. When off, entities instead rely on HomeAssistant.SensorExpireAfterSeconds (expire_after) to go unavailable. |
| `MQTT.MessageTimestamp` | one of `None`, `UserProperty`, `Payload` | `None` | Send the time each reading was taken. <br>`None`: Sends the value only.<br>`UserProperty`: Adds an MQTT v5 timestamp property. Some brokers and clients disconnect when they see one, so test it first.<br>`Payload`: Sends {"value": …, "timestamp": …} instead of the bare value. Home Assistant discovery is adjusted; anything else reading the topics must be changed. |
