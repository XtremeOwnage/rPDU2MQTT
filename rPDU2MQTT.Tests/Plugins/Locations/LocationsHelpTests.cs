using rPDU2MQTT.Plugin.Locations;
using System.ComponentModel.DataAnnotations;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Locations;

public class LocationsHelpTests
{
    [Fact]
    public void EverySettingAndOptionHasHelp() => HelpCheck.Complete(HelpCheck.Plugin("locations", typeof(LocationSettings)));

    [Fact]
    public void SavedValuesAreUnchanged()
    {
        var schema = HelpCheck.Plugin("locations", typeof(LocationSettings));
        Assert.Equal(["unset-only", "off"], HelpCheck.Saved(schema, "locations.HomeAssistant.DeviceAreas"));
        Assert.Equal(["manual", "on-change", "interval"], HelpCheck.Saved(schema, "locations.HomeAssistant.Schedule"));
        Assert.Equal(PlacementKind.All, HelpCheck.Saved(schema, "locations.Placements[].Kind"));
        Assert.Equal(["door", "double-door", "sliding-door", "garage-door", "window", "opening"], HelpCheck.Saved(schema, "locations.Sites[].Floors[].Openings[].Kind"));
        Assert.Equal(["left", "right"], HelpCheck.Saved(schema, "locations.Sites[].Floors[].Openings[].Swing"));
        Assert.Equal(["coincident", "colinear", "parallel", "perpendicular", "horizontal", "vertical", "angle", "length"], HelpCheck.Saved(schema, "locations.Sites[].Floors[].Constraints[].Kind"));
        Assert.Equal(["grass", "concrete", "gravel", "dirt", "pavers", "snow"], HelpCheck.Saved(schema, "locations.Sites[].Floors[].Ground"));
        Assert.Equal(["wood", "tile", "carpet", "concrete", "stone", "grass", "gravel", "dirt", "deck", "pavers", "water", "snow", "stairs"], HelpCheck.Saved(schema, "locations.Sites[].Floors[].Rooms[].Surface"));
    }

    [Fact]
    public void ABlankSurfaceIsOfferedOnceAndValid()
    {
        var node = HelpCheck.Walk(HelpCheck.Plugin("locations", typeof(LocationSettings))).First(x => x.Path.EndsWith(".Surface")).Node;
        Assert.Single(node.EnumValues!, v => v.Length == 0);
        Assert.True(Validator.TryValidateProperty("", new ValidationContext(new RoomConfig()) { MemberName = nameof(RoomConfig.Surface) }, null));
    }
}
