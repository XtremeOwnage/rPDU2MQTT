using System.ComponentModel;

namespace rPDU2MQTT.Models.Config.Schemas;

public enum SyslogProtocol
{
    [Description("What most syslog servers expect. Lost messages are not noticed.")]
    UDP,

    [Description("Keeps a connection to the server, which must accept syslog over TCP.")]
    TCP,
}

public class SyslogLoggingTargetConfiguration : LoggingTargetConfiguration
{
    [Description("IP address or host name of the syslog server. Needed for syslog to start.")]
    public string? Host { get; set; }

    [Description("The syslog server's port. 514 is the usual one.")]
    public int Port { get; set; } = 514;

    [Description("What the syslog server listens on.")]
    public SyslogProtocol Protocol { get; set; } = SyslogProtocol.UDP;

    [Description("The app name on each message, for filtering on the server.")]
    public string AppName { get; set; } = "rPDU2MQTT";
}
