using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Models.Config;

public class NetworkConfig
{
    [DefaultValue("Auto")]
    [Required]
    [AllowedValues("Auto", "PreferIPv4", "PreferIPv6")]
    [Display(Name = "IP Version")]
    [Description("Tried first; the other is the fallback. Auto: IPv4 first. Used by Modbus TCP, EG4, Kasa and Tigo.")]
    public string IpVersion { get; set; } = "Auto";
}
