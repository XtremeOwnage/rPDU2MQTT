using System.ComponentModel;
using Serilog.Events;

namespace rPDU2MQTT.Models.Config.Schemas;

public class LoggingTargetConfiguration
{
    [ChoiceHelp(typeof(LogSeverity))]
    [Description("The least serious message to write. Anything below it is left out.")]
    public LogEventLevel Severity { get; set; } = LogEventLevel.Information;

    [Description("Layout of each line, as a Serilog output template. Syslog does not use it.")]
    public string Format { get; set; } = "[{Timestamp:HH:mm:ss} {Level:u3}] {Message:lj}{NewLine}{Exception}";

    [Description("Write the log here. Restart to apply.")]
    public bool Enabled { get; set; } = false;
}
