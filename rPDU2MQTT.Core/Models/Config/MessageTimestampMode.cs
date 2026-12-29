using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Models.Config;

public enum MessageTimestampMode
{
    [Description("Sends the value only.")]
    None,

    [Display(Name = "User property")]
    [Description("Adds an MQTT v5 timestamp property. Some brokers and clients disconnect when they see one, so test it first.")]
    UserProperty,

    [Description("Sends {\"value\": …, \"timestamp\": …} instead of the bare value. Home Assistant discovery is adjusted; anything else reading the topics must be changed.")]
    Payload,
}
