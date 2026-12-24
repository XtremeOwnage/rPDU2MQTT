using System.Text.Json;
using System.Text.Json.Nodes;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Plugin.Locations;
using rPDU2MQTT.Services.Gui;
using rPDU2MQTT.Startup;

namespace rPDU2MQTT.Tests;

public class PluginConfigTypesTests
{
    private const string Yaml = """
        Plugins:
          unknown: {Count: 4}
          locations:
            Sites:
              - Id: 7
                Name: "12"
                Floors:
                  - Id: ground
                    Name: Ground
                    Level: 0
                    Width: 205.5
                    Rooms:
                      - Id: kitchen
                        Name: "true"
                        Outdoor: false
                        Locked: "true"
                        LabelX:
                        Shape: [{X: 0, Y: 0}, {X: 200, Y: 0}]
            Placements:
              - {Id: o1, Kind: outlet, Room: kitchen, Floor: ground, X: 4, Y: 100.0, Facing: 0}
        EnergyFlow:
          Nodes:
            - Id: fridge
              Ext: {test: {Name: 5, Weight: 2, On: true, Tags: {a: 1}}}
          Panels:
            - Id: main
              Ext: {test: {Weight: 3}}
              Breakers:
                - Id: b1
                  Ext: {test: {Weight: 4}}
        """;

    public sealed class Settings
    {
        public string Name { get; set; } = "";
        public int Weight { get; set; }
        public bool On { get; set; }
        public Dictionary<string, double> Tags { get; set; } = new();
    }

    private static readonly PluginSchemaSections Plugins = new(
        [("locations", "Locations", typeof(LocationSettings), null)],
        EntityKind.All.Select(k => new EntityExtension("test", "Test", k, typeof(Settings))).ToList());

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void PluginSettings_KeepTheirDeclaredTypes(bool viewer)
    {
        var config = YamlConfigLoader.DeserializeString(Yaml);
        var root = JsonNode.Parse(viewer ? ConfigSchema.ToViewerJson(config, Plugins) : ConfigSchema.ToJson(config, Plugins))!;
        var site = root["Plugins"]!["locations"]!["Sites"]![0]!;
        var floor = site["Floors"]![0]!;
        var room = floor["Rooms"]![0]!;
        var placement = root["Plugins"]!["locations"]!["Placements"]![0]!;

        Assert.Equal("7", site["Id"]!.GetValue<string>());
        Assert.Equal("12", site["Name"]!.GetValue<string>());
        Assert.Equal(205.5, floor["Width"]!.GetValue<double>());
        Assert.Equal("true", room["Name"]!.GetValue<string>());
        Assert.Equal(JsonValueKind.False, room["Outdoor"]!.GetValueKind());
        Assert.Equal(JsonValueKind.True, room["Locked"]!.GetValueKind());
        Assert.Null(room["LabelX"]);
        Assert.Equal(JsonValueKind.Number, room["Shape"]![1]!["X"]!.GetValueKind());
        Assert.Equal(JsonValueKind.Number, placement["X"]!.GetValueKind());
        Assert.Equal(JsonValueKind.Number, placement["Y"]!.GetValueKind());
        Assert.Equal(JsonValueKind.Number, placement["Facing"]!.GetValueKind());
        Assert.Equal("4", root["Plugins"]!["unknown"]!["Count"]!.GetValue<string>());
    }

    [Fact]
    public void EntityExtensions_KeepTheirDeclaredTypes()
    {
        var flow = JsonNode.Parse(ConfigSchema.ToJson(YamlConfigLoader.DeserializeString(Yaml), Plugins))!["EnergyFlow"]!;
        var node = flow["Nodes"]![0]!["Ext"]!["test"]!;
        var panel = flow["Panels"]![0]!;

        Assert.Equal("5", node["Name"]!.GetValue<string>());
        Assert.Equal(JsonValueKind.Number, node["Weight"]!.GetValueKind());
        Assert.Equal(JsonValueKind.True, node["On"]!.GetValueKind());
        Assert.Equal(JsonValueKind.Number, node["Tags"]!["a"]!.GetValueKind());
        Assert.Equal(JsonValueKind.Number, panel["Ext"]!["test"]!["Weight"]!.GetValueKind());
        Assert.Equal(JsonValueKind.Number, panel["Breakers"]![0]!["Ext"]!["test"]!["Weight"]!.GetValueKind());
    }

    [Fact]
    public void SavingUnchangedPluginSettings_NeedsNoRestart()
    {
        var running = YamlConfigLoader.DeserializeString(Yaml);
        var posted = ConfigSchema.FromJson(ConfigSchema.ToJson(running, Plugins).Replace("100.0", "100"));

        Assert.Empty(ConfigApply.NeedingRestart(running, posted));

        var changed = ConfigSchema.FromJson(ConfigSchema.ToJson(running, Plugins).Replace("205.5", "300"));
        Assert.Equal(["Plugins.locations.Sites"], ConfigApply.NeedingRestart(running, changed));
    }
}
