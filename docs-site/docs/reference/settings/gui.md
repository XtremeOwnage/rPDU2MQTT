---
title: GUI
---

# GUI

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

This web interface.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `Gui` | object |  | This web interface. |
| `Gui.Enabled` | bool | `false` | Enable the embedded configuration web GUI. |
| `Gui.ShowProjectLink` | bool | `true` | Show links to the documentation and the GitHub page in the GUI. Turn off for a cleaner look on a shared screen. |
| `Gui.DistanceUnits` | one of `auto`, `imperial`, `metric` | `auto` | How distances and sizes are shown on the floor plans. <br>`auto`: Follows the browser's language.<br>`imperial`: Feet and inches.<br>`metric`: Metres and centimetres. |
| `Gui.TemperatureUnits` | one of `auto`, `celsius`, `fahrenheit` | `auto` | How temperatures are shown. <br>`auto`: Follows the browser's language.<br>`celsius`: Shows °C.<br>`fahrenheit`: Shows °F. |
| `Gui.EnergyPrice` | double |  | What one kWh costs you. Set it to chart energy as cost on the Trends pages. |
| `Gui.Currency` | string | `$` | The currency symbol cost is shown with. Pick Other to type one that is not listed. <br>`$`: US dollar, or any currency written $.<br>`€`: EUR.<br>`£`: GBP, or any other pound.<br>`¥`: JPY or CNY.<br>`₹`: INR.<br>`₩`: KRW.<br>`A$`: AUD.<br>`C$`: CAD.<br>`NZ$`: NZD.<br>`R$`: BRL.<br>`CHF`: CHF.<br>`kr`: DKK, NOK, SEK or ISK.<br>`zł`: PLN.<br>`Kč`: CZK.<br>`R`: ZAR.<br>`₺`: TRY. |
| `Gui.Port` | int | `8080` | Port the configuration GUI listens on. |
| `Gui.KioskAuth` | bool | `true` | Require sign-in for the built-in kiosk Overview. Replaced by each view's own setting once the Kiosk page is saved. |
| `Gui.AuthType` | one of `Basic`, `Oidc`, `None` | `Basic` | How users sign in to the GUI. <br>`Basic`: Sign in with the username and password below. The GUI does not start without a password.<br>`Oidc`: Sign in through an OpenID Connect provider. Needs the authority and client ID under OIDC.<br>`None`: No sign-in. Anyone who can reach the port can change everything. |
| `Gui.Username` | string |  | Username required to access the GUI (HTTP Basic auth). |
| `Gui.Password` | string (secret) |  | Password required to access the GUI (HTTP Basic auth). Required unless OIDC is enabled. |
| `Gui.Oidc` | object |  | OpenID Connect (SSO) settings. |
| `Gui.Oidc.Authority` | string |  | OIDC authority / issuer URL (e.g. https://keycloak.example.com/realms/home). |
| `Gui.Oidc.ClientId` | string |  | OIDC client ID registered with your identity provider. |
| `Gui.Oidc.ClientSecret` | string (secret) |  | OIDC client secret. Prefer the RPDU2MQTT_OIDC_CLIENT_SECRET env var (or *_FILE secret). |
| `Gui.Oidc.Scopes` | string | `openid profile email` | Space-separated scopes to request. |
| `Gui.Oidc.CallbackPath` | string | `/signin-oidc` | Redirect/callback path registered with the identity provider. |
| `Gui.TrustedNetworks` | list |  | Addresses or CIDR ranges given read-only access without signing in, e.g. 10.100.64.247/32 for a wall display. Changes still need sign-in. Leave empty to require sign-in for everyone. |
| `Gui.TrustedProxies` | list |  | Addresses or CIDR ranges of reverse proxies whose X-Forwarded-For header is used to find the client address for Trusted networks. Leave empty to use the connecting address. |
