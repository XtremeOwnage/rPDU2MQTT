using rPDU2MQTT.Models.Config.Schemas;
using System.ComponentModel;
using Serilog.Events;
using YamlDotNet.Serialization;

namespace rPDU2MQTT.Models.Config;

public class LoggingConfig
{
    [HiddenInGui]
    [Description("Not used. Set File > Path instead.")]
    public string? LogFilePath { get; set; } = null;

    [YamlMember(Alias = "Console", Description = "The app's own output, which Docker and Kubernetes collect.")]
    public LoggingTargetConfiguration Console { get; set; } = new LoggingTargetConfiguration()
    {
        Enabled = true,
        Severity = LogEventLevel.Information,
    };

    [YamlMember(Alias = "File", Description = "Log files on disk.")]
    public FileLoggingTargetConfiguration File { get; set; } = new FileLoggingTargetConfiguration()
    {
        Enabled = false,
        Severity = LogEventLevel.Debug,
        FileRetention = 30,
        FileRollover = RollingInterval.Day,
    };

    [YamlMember(Alias = "Syslog", Description = "Send the log to a syslog server.")]
    public SyslogLoggingTargetConfiguration Syslog { get; set; } = new SyslogLoggingTargetConfiguration()
    {
        Enabled = false,
        Severity = LogEventLevel.Information,
    };
}