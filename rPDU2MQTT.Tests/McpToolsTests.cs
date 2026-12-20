using rPDU2MQTT.Classes;
using rPDU2MQTT.Core;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Services;
using Xunit;

namespace rPDU2MQTT.Tests;

public class McpToolsTests
{
    private static McpTools Tools(Config cfg) => new(
        cfg, new NoPduInstances(), new SnapshotCache(new ChannelMessageBus()), new HealthState(), new FakeHiveMQClient(),
        live: null, status: null, history: null);

    [Fact]
    public void ReadsAnswerBeforeAnySnapshot()
    {
        var tools = Tools(new Config());
        Assert.Empty(tools.ListSnapshots());
        Assert.Empty(tools.GetReadings());
        Assert.Empty(tools.GetStatus());
        Assert.True(tools.GetHealth().MqttConnected);
    }

    [Fact]
    public async Task History_SaysSoWhenNotEnabled()
    {
        var result = await Tools(new Config()).GetHistory(["outlet:pdu:0"]);
        Assert.Contains("not enabled", System.Text.Json.JsonSerializer.Serialize(result));
    }

    private sealed class FakeActions : IIntegration, IIntegrationApi
    {
        public string Id => "fake";
        public string DisplayName => "Fake";
        public IntegrationGroup Group => IntegrationGroup.Sources;
        public bool Enabled(Config c) => true;
        public IReadOnlyList<IntegrationAction> Actions =>
        [
            new("look", "Look", "Reads.", ActionEffect.Read, (_, _) => Task.FromResult<object?>("seen")),
            new("poke", "Poke", "Writes.", ActionEffect.Write, (_, _) => Task.FromResult<object?>("poked")),
        ];
    }

    [Fact]
    public async Task IntegrationReads_RunOnlyReadActions()
    {
        var tools = new McpTools(new Config(), new NoPduInstances(), new SnapshotCache(new ChannelMessageBus()), new HealthState(),
            new FakeHiveMQClient(), null, null, null, new IntegrationRegistry([new FakeActions()]));

        Assert.Equal("look", Assert.Single(tools.ListIntegrationReads()).Action);
        Assert.Equal("seen", await tools.RunIntegrationRead("fake", "look"));
        Assert.Contains("No read action", System.Text.Json.JsonSerializer.Serialize(await tools.RunIntegrationRead("fake", "poke")));
    }
}
