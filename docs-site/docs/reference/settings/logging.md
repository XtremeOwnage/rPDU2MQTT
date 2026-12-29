---
title: Logging
---

# Logging

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

Where log messages go and how much is logged. Restart to apply.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `Logging` | object |  | Where log messages go and how much is logged. Restart to apply. |
| `Logging.LogFilePath` | string |  | Not used. Set File > Path instead. |
| `Logging.Console` | object |  | The app's own output, which Docker and Kubernetes collect. |
| `Logging.Console.Severity` | one of `Verbose`, `Debug`, `Information`, `Warning`, `Error`, `Fatal` |  | The least serious message to write. Anything below it is left out. <br>`Verbose`: Everything. Very large logs; use it only while tracing a problem.<br>`Debug`: Adds the detail needed to troubleshoot, such as each failed device read.<br>`Information`: Normal activity, warnings and errors.<br>`Warning`: Only problems and errors.<br>`Error`: Only failures.<br>`Fatal`: Only failures that stop the app. |
| `Logging.Console.Format` | string |  | Layout of each line, as a Serilog output template. Syslog does not use it. |
| `Logging.Console.Enabled` | bool |  | Write the log here. Restart to apply. |
| `Logging.File` | object |  | Log files on disk. |
| `Logging.File.Path` | string |  | The log file, such as /config/logs/rpdu2mqtt.log. The date is added to the name. Needed for file logging to start. |
| `Logging.File.FileRollover` | one of `Infinite`, `Year`, `Month`, `Day`, `Hour`, `Minute` |  | How often a new file is started. <br>`Infinite`: One file that is never rolled over. It keeps growing.<br>`Year`: A new file every year.<br>`Month`: A new file every month.<br>`Day`: A new file every day.<br>`Hour`: A new file every hour.<br>`Minute`: A new file every minute. |
| `Logging.File.FileRetention` | int |  | How many files to keep. The oldest is deleted when a new one would exceed it. |
| `Logging.File.Severity` | one of `Verbose`, `Debug`, `Information`, `Warning`, `Error`, `Fatal` |  | The least serious message to write. Anything below it is left out. <br>`Verbose`: Everything. Very large logs; use it only while tracing a problem.<br>`Debug`: Adds the detail needed to troubleshoot, such as each failed device read.<br>`Information`: Normal activity, warnings and errors.<br>`Warning`: Only problems and errors.<br>`Error`: Only failures.<br>`Fatal`: Only failures that stop the app. |
| `Logging.File.Format` | string |  | Layout of each line, as a Serilog output template. Syslog does not use it. |
| `Logging.File.Enabled` | bool |  | Write the log here. Restart to apply. |
| `Logging.Syslog` | object |  | Send the log to a syslog server. |
| `Logging.Syslog.Host` | string |  | IP address or host name of the syslog server. Needed for syslog to start. |
| `Logging.Syslog.Port` | int |  | The syslog server's port. 514 is the usual one. |
| `Logging.Syslog.Protocol` | one of `UDP`, `TCP` |  | What the syslog server listens on. <br>`UDP`: What most syslog servers expect. Lost messages are not noticed.<br>`TCP`: Keeps a connection to the server, which must accept syslog over TCP. |
| `Logging.Syslog.AppName` | string |  | The app name on each message, for filtering on the server. |
| `Logging.Syslog.Severity` | one of `Verbose`, `Debug`, `Information`, `Warning`, `Error`, `Fatal` |  | The least serious message to write. Anything below it is left out. <br>`Verbose`: Everything. Very large logs; use it only while tracing a problem.<br>`Debug`: Adds the detail needed to troubleshoot, such as each failed device read.<br>`Information`: Normal activity, warnings and errors.<br>`Warning`: Only problems and errors.<br>`Error`: Only failures.<br>`Fatal`: Only failures that stop the app. |
| `Logging.Syslog.Format` | string |  | Layout of each line, as a Serilog output template. Syslog does not use it. |
| `Logging.Syslog.Enabled` | bool |  | Write the log here. Restart to apply. |
