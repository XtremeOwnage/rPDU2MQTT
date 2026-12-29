using System.ComponentModel;

namespace rPDU2MQTT.Models.Config.Schemas;

public class FileLoggingTargetConfiguration : LoggingTargetConfiguration
{
    [Description("The log file, such as /config/logs/rpdu2mqtt.log. The date is added to the name. Needed for file logging to start.")]
    public string? Path { get; set; } = null;

    [ChoiceHelp(typeof(LogRollover))]
    [Description("How often a new file is started.")]
    public RollingInterval FileRollover { get; set; } = RollingInterval.Day;

    [Description("How many files to keep. The oldest is deleted when a new one would exceed it.")]
    public int FileRetention { get; set; } = 30;
}
