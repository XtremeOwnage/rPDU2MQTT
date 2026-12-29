using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Models.Config;

public class NetworkConfig
{
    [DefaultValue(IPVersion.Auto)]
    [Display(Name = "IP Version")]
    [Description("Which address to try first when a host name has both. Used by Modbus TCP, EG4, Kasa and Tigo.")]
    public IPVersion IPVersion { get; set; } = IPVersion.Auto;
}
