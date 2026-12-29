# rPDU2MQTT

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. These rules apply to every change:

@.github/copilot-instructions.md

## Build and test

```bash
dotnet test                              # C# tests
node rPDU2MQTT.Web/web/build.mjs         # GUI, writes wwwroot/app.js
node plugins/<plugin>/web/build.mjs      # a plugin's own page
node rPDU2MQTT.Web/web/<name>.check.mjs  # one GUI check
```

Commit the generated `wwwroot` files.
