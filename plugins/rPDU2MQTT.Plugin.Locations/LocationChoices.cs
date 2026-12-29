using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Runtime.Serialization;

namespace rPDU2MQTT.Plugin.Locations;

public enum HAPlaceSync
{
    [EnumMember(Value = "create"), Display(Name = "Create and update")]
    [Description("Adds one where there is no match, and updates the rest.")]
    Create,

    [EnumMember(Value = "update"), Display(Name = "Update linked only")]
    [Description("Only changes ones already linked or with the same name.")]
    Update,

    [EnumMember(Value = "off"), Display(Name = "Off")]
    [Description("Leaves them alone.")]
    Off,
}

public enum HADeviceAreaSync
{
    [EnumMember(Value = "unset-only"), Display(Name = "Devices with no area")]
    [Description("Puts this app's devices in their room's area unless they already have one.")]
    UnsetOnly,

    [EnumMember(Value = "off"), Display(Name = "Off")]
    [Description("Leaves devices where they are.")]
    Off,
}

public enum HAAreaSensorSync
{
    [EnumMember(Value = "fill"), Display(Name = "Only when unset")]
    [Description("Sets an area's temperature and humidity sensors where it has none.")]
    Fill,

    [EnumMember(Value = "always"), Display(Name = "Always")]
    [Description("Replaces the sensors already set on the area.")]
    Always,

    [EnumMember(Value = "off"), Display(Name = "Off")]
    [Description("Leaves them alone.")]
    Off,
}

public enum HAPublishSchedule
{
    [EnumMember(Value = "manual"), Display(Name = "Manually")]
    [Description("Only when you press Publish.")]
    Manual,

    [EnumMember(Value = "on-change"), Display(Name = "When config changes")]
    [Description("After each saved change.")]
    OnChange,

    [EnumMember(Value = "interval"), Display(Name = "On an interval")]
    [Description("Repeatedly, at the minutes you set.")]
    Interval,
}

public enum ClimateCombineChoice
{
    [EnumMember(Value = "first"), Display(Name = "First")]
    [Description("The first sensor that has a reading.")]
    First,

    [EnumMember(Value = "average"), Display(Name = "Average")]
    [Description("The mean of all sensors.")]
    Average,

    [EnumMember(Value = "min"), Display(Name = "Lowest")]
    [Description("The lowest reading.")]
    Min,

    [EnumMember(Value = "max"), Display(Name = "Highest")]
    [Description("The highest reading.")]
    Max,
}

public enum RunKindChoice
{
    [EnumMember(Value = "circuit"), Display(Name = "Circuit")]
    [Description("A branch circuit, from a breaker to what it feeds.")]
    Circuit,

    [EnumMember(Value = "feeder"), Display(Name = "Feeder")]
    [Description("Between two panels.")]
    Feeder,

    [EnumMember(Value = "service"), Display(Name = "Service")]
    [Description("From the utility to the main panel.")]
    Service,

    [EnumMember(Value = "network"), Display(Name = "Network")]
    [Description("A network cable.")]
    Network,
}

public enum SurfaceChoice
{
    [EnumMember(Value = ""), Display(Name = "Plain")]
    [Description("No pattern. The surface colour fills the room.")]
    Plain,

    [EnumMember(Value = "wood"), Display(Name = "Wood")]
    [Description("Floorboards.")]
    Wood,

    [EnumMember(Value = "tile"), Display(Name = "Tile")]
    [Description("Square tiles.")]
    Tile,

    [EnumMember(Value = "carpet"), Display(Name = "Carpet")]
    [Description("Carpet or a rug.")]
    Carpet,

    [EnumMember(Value = "concrete"), Display(Name = "Concrete")]
    [Description("A bare slab, such as a garage, driveway or patio.")]
    Concrete,

    [EnumMember(Value = "stone"), Display(Name = "Stone")]
    [Description("Irregular stones.")]
    Stone,

    [EnumMember(Value = "grass"), Display(Name = "Grass")]
    [Description("A lawn or field.")]
    Grass,

    [EnumMember(Value = "gravel"), Display(Name = "Gravel")]
    [Description("Loose stone, such as a path or driveway.")]
    Gravel,

    [EnumMember(Value = "dirt"), Display(Name = "Dirt")]
    [Description("Bare soil or a garden bed.")]
    Dirt,

    [EnumMember(Value = "deck"), Display(Name = "Deck")]
    [Description("Outdoor boards.")]
    Deck,

    [EnumMember(Value = "pavers"), Display(Name = "Pavers")]
    [Description("Laid brick or block.")]
    Pavers,

    [EnumMember(Value = "water"), Display(Name = "Water")]
    [Description("A pool or pond.")]
    Water,

    [EnumMember(Value = "snow"), Display(Name = "Snow")]
    [Description("Snow cover.")]
    Snow,

    [EnumMember(Value = "stairs"), Display(Name = "Stairs")]
    [Description("A stairwell, drawn as steps.")]
    Stairs,
}

public enum OpeningChoice
{
    [EnumMember(Value = "door"), Display(Name = "Door")]
    [Description("One hinged door. Swing and Flip set which way it opens.")]
    Door,

    [EnumMember(Value = "double-door"), Display(Name = "Double door")]
    [Description("Two hinged doors that meet in the middle.")]
    DoubleDoor,

    [EnumMember(Value = "sliding-door"), Display(Name = "Sliding door")]
    [Description("Slides along the wall, so it has no swing.")]
    SlidingDoor,

    [EnumMember(Value = "garage-door"), Display(Name = "Garage door")]
    [Description("An overhead door.")]
    GarageDoor,

    [EnumMember(Value = "window"), Display(Name = "Window")]
    [Description("Glass in the wall.")]
    Window,

    [EnumMember(Value = "opening"), Display(Name = "Opening")]
    [Description("A gap in the wall with no door.")]
    Opening,
}

public enum DoorSwing
{
    [EnumMember(Value = "left"), Display(Name = "Left")]
    [Description("Hinges at the left end.")]
    Left,

    [EnumMember(Value = "right"), Display(Name = "Right")]
    [Description("Hinges at the right end.")]
    Right,
}

public enum ConstraintChoice
{
    [EnumMember(Value = "coincident"), Display(Name = "Coincident")]
    [Description("Keeps two corners together, or a corner on a wall.")]
    Coincident,

    [EnumMember(Value = "colinear"), Display(Name = "Colinear")]
    [Description("Keeps two walls on one line.")]
    Colinear,

    [EnumMember(Value = "parallel"), Display(Name = "Parallel")]
    [Description("Keeps two walls at the same angle.")]
    Parallel,

    [EnumMember(Value = "perpendicular"), Display(Name = "Perpendicular")]
    [Description("Keeps two walls at 90°.")]
    Perpendicular,

    [EnumMember(Value = "horizontal"), Display(Name = "Horizontal")]
    [Description("Keeps a wall level across the plan.")]
    Horizontal,

    [EnumMember(Value = "vertical"), Display(Name = "Vertical")]
    [Description("Keeps a wall straight up and down the plan.")]
    Vertical,

    [EnumMember(Value = "angle"), Display(Name = "Angle")]
    [Description("Keeps a corner at the angle in Value.")]
    Angle,

    [EnumMember(Value = "length"), Display(Name = "Length")]
    [Description("Keeps a wall at the length in Value.")]
    Length,
}

public enum PlacementChoice
{
    [EnumMember(Value = "outlet"), Display(Name = "Outlet")]
    [Description("A wall or floor receptacle.")]
    Outlet,

    [EnumMember(Value = "switch"), Display(Name = "Switch")]
    [Description("A light switch. Its gangs say what it controls.")]
    Switch,

    [EnumMember(Value = "fixture"), Display(Name = "Light fixture")]
    [Description("A light.")]
    Fixture,

    [EnumMember(Value = "appliance"), Display(Name = "Appliance")]
    [Description("A washer, fridge, range or similar. Footprint sets how it is drawn.")]
    Appliance,

    [EnumMember(Value = "device"), Display(Name = "Device")]
    [Description("Anything else that plugs in, such as a server or TV.")]
    Device,

    [EnumMember(Value = "fan"), Display(Name = "Fan")]
    [Description("A ceiling or exhaust fan.")]
    Fan,

    [EnumMember(Value = "hvac"), Display(Name = "HVAC unit")]
    [Description("A furnace, air handler, condenser or mini split.")]
    HVAC,

    [EnumMember(Value = "ev-charger"), Display(Name = "EV charger")]
    [Description("A car charger.")]
    EVCharger,

    [EnumMember(Value = "junction"), Display(Name = "Junction box")]
    [Description("Where cables are joined.")]
    Junction,

    [EnumMember(Value = "panel"), Display(Name = "Electrical panel")]
    [Description("A breaker panel. Panel links it to its panel schedule.")]
    Panel,

    [EnumMember(Value = "meter"), Display(Name = "Utility meter")]
    [Description("The utility's electric meter.")]
    Meter,

    [EnumMember(Value = "pole"), Display(Name = "Utility pole")]
    [Description("Where the service comes from.")]
    Pole,

    [EnumMember(Value = "transformer"), Display(Name = "Transformer")]
    [Description("A utility or step-down transformer.")]
    Transformer,

    [EnumMember(Value = "solar"), Display(Name = "Solar array")]
    [Description("Solar panels.")]
    Solar,

    [EnumMember(Value = "battery"), Display(Name = "Battery")]
    [Description("Battery storage.")]
    Battery,

    [EnumMember(Value = "inverter"), Display(Name = "Inverter")]
    [Description("A solar, battery or hybrid inverter.")]
    Inverter,

    [EnumMember(Value = "generator"), Display(Name = "Generator")]
    [Description("A standby or portable generator.")]
    Generator,

    [EnumMember(Value = "jack"), Display(Name = "Network jack")]
    [Description("A network wall jack. Port says where its cable ends.")]
    Jack,

    [EnumMember(Value = "patch-panel"), Display(Name = "Patch panel")]
    [Description("Where network cables end. Ports sets its size.")]
    PatchPanel,

    [EnumMember(Value = "network-switch"), Display(Name = "Network switch")]
    [Description("A network switch. Ports sets its size.")]
    NetworkSwitch,
}
