using System.ComponentModel;

namespace rPDU2MQTT.Models.Config;

/// <summary>
/// EmonCMS feed storage engines. The values are EmonCMS's own engine ids, passed straight to
/// <c>feed/create.json?engine=</c>.
/// </summary>
public enum EmonCmsFeedEngine
{
    [Description("Stored in the EmonCMS MySQL database, with a time for every reading. Slower on long charts.")]
    MySQL = 0,

    [Description("A time for every reading. For readings that arrive at uneven intervals.")]
    PHPTimeSeries = 2,

    [Description("One reading per fixed interval. The fastest and smallest.")]
    PHPFina = 5,

    [Description("Stores nothing; EmonCMS calculates it from other feeds. Not for readings this app sends.")]
    VirtualFeed = 7,
}
