using rPDU2MQTT.Helpers;
using rPDU2MQTT.Plugin.EmonCms;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.EmonCms;

public class EmonCmsProcessListTests
{
    [Theory]
    [InlineData("1:348,23:458", "process__log_to_feed:348,process__kwh_to_kwhd:458")]
    [InlineData("process__kwh_accumulator:12,21:13", "process__kwh_accumulator:12,process__kwh_to_power:13")]
    [InlineData("4:1,5:2,6:3,12:4,53:5", "process__power_to_kwh:1,process__power_to_kwhd:2,process__times_input:3,process__divide_input:4,process__source_feed_data_time:5")]
    [InlineData("", "")]
    [InlineData(null, "")]
    public void StoredList_IsComparedByProcessKey(string? stored, string expected)
        => Assert.Equal(expected, ProcessSlot.Normalize(stored));

    [Fact]
    public void ProcessList_IsSentAsJsonForEmonCms12()
        => Assert.Equal("""[{"fn":"process__log_to_feed","args":[348]},{"fn":"process__kwh_to_kwhd","args":[458]}]""",
            ProcessSlot.ToJson("process__log_to_feed:348,process__kwh_to_kwhd:458"));

    [Fact]
    public void LinkedFeedId_ReadsANumberedStoredList()
        => Assert.Equal(348, EmonCmsFeedPlanner.LinkedFeedId("1:348,23:458", ProcessSlot.LogToFeed));

    [Theory]
    [InlineData("Unraid (r730XD) PSU 1 energy", "Unraid r730XD PSU 1 energy")]
    [InlineData("pdu_1_outlet_11 kWh/d", "pdu_1_outlet_11 kWhd")]
    [InlineData("Shop Real Power", "Shop Real Power")]
    public void FeedNames_DropCharactersEmonCmsRejects(string name, string expected)
        => Assert.Equal(expected, MetricsHelper.EmonCmsSafeFeedName(name));
}
