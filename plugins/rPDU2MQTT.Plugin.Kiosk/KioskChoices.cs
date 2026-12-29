using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Runtime.Serialization;

namespace rPDU2MQTT.Plugin.Kiosk;

public enum KioskViewType
{
    [EnumMember(Value = "overview"), Display(Name = "Overview")]
    [Description("Solar, grid, battery and home power, with today's totals and the largest loads.")]
    Overview,

    [EnumMember(Value = "sankey"), Display(Name = "Sankey")]
    [Description("Flow's ribbons, from sources to loads.")]
    Sankey,

    [EnumMember(Value = "sunburst"), Display(Name = "Sunburst")]
    [Description("Rings: each ring is fed by the one inside it.")]
    Sunburst,

    [EnumMember(Value = "treemap"), Display(Name = "Treemap")]
    [Description("Boxes sized by power.")]
    Treemap,

    [EnumMember(Value = "map"), Display(Name = "Map")]
    [Description("Flow's wiring map, as boxes and lines.")]
    Map,

    [EnumMember(Value = "solar"), Display(Name = "Solar Array")]
    [Description("Panels by string. Needs the Tigo TAP plugin.")]
    Solar,

    [EnumMember(Value = "floor-plan"), Display(Name = "Floor Plan")]
    [Description("One floor, shaded by power or energy. Needs the Locations plugin.")]
    FloorPlan,
}

public enum KioskTheme
{
    [EnumMember(Value = "dark"), Display(Name = "Dark")]
    [Description("Always dark.")]
    Dark,

    [EnumMember(Value = "light"), Display(Name = "Light")]
    [Description("Always light.")]
    Light,
}

public enum KioskMetric
{
    [EnumMember(Value = "realpower"), Display(Name = "Power")]
    [Description("The power in use now, in watts.")]
    RealPower,

    [EnumMember(Value = "energy_d"), Display(Name = "Energy today")]
    [Description("Energy since the start of the day, in kWh.")]
    EnergyDaily,

    [EnumMember(Value = "cost_d"), Display(Name = "Cost today")]
    [Description("Energy today times the price set under System > GUI.")]
    CostDaily,

    [EnumMember(Value = "apparentpower"), Display(Name = "Apparent power")]
    [Description("Volts times amps, in VA.")]
    ApparentPower,

    [EnumMember(Value = "current"), Display(Name = "Current")]
    [Description("In amps.")]
    Current,
}

public enum KioskRouting
{
    [EnumMember(Value = "curved"), Display(Name = "Curved")]
    [Description("Smooth ribbons.")]
    Curved,

    [EnumMember(Value = "ortho"), Display(Name = "Wiring")]
    [Description("Ribbons with square corners.")]
    Wiring,

    [EnumMember(Value = "ortho-round"), Display(Name = "Wiring, rounded")]
    [Description("Square routes with rounded corners.")]
    WiringRounded,
}

public enum KioskDirection
{
    [EnumMember(Value = "auto"), Display(Name = "Auto")]
    [Description("Whichever draws larger on the display.")]
    Auto,

    [EnumMember(Value = "down"), Display(Name = "Vertical")]
    [Description("Sources at the top, loads below.")]
    Down,

    [EnumMember(Value = "across"), Display(Name = "Horizontal")]
    [Description("Sources on the left, loads to the right.")]
    Across,
}

public enum KioskReading
{
    [EnumMember(Value = "power"), Display(Name = "Power")]
    [Description("Each panel's power now.")]
    Power,

    [EnumMember(Value = "vin"), Display(Name = "Volts")]
    [Description("Each panel's voltage.")]
    Volts,

    [EnumMember(Value = "iin"), Display(Name = "Amps")]
    [Description("Each panel's current.")]
    Amps,

    [EnumMember(Value = "temp"), Display(Name = "Temperature")]
    [Description("Each panel's optimizer temperature.")]
    Temperature,

    [EnumMember(Value = "dev"), Display(Name = "Deviation")]
    [Description("How far each panel is above or below its string's average power.")]
    Deviation,

    [EnumMember(Value = "rated"), Display(Name = "% of rated")]
    [Description("Each panel's power as a percent of the Pmax set on its panel type.")]
    Rated,
}

public enum KioskPeriod
{
    [EnumMember(Value = "now"), Display(Name = "Power now")]
    [Description("Shades rooms by the power they use now.")]
    Now,

    [EnumMember(Value = "today"), Display(Name = "Today")]
    [Description("Shades rooms by the energy they used today.")]
    Today,

    [EnumMember(Value = "week"), Display(Name = "This week")]
    [Description("Shades rooms by the energy they used this week.")]
    Week,

    [EnumMember(Value = "circuits"), Display(Name = "Circuits")]
    [Description("Colors items by the breaker that feeds them.")]
    Circuits,
}

public enum KioskItem
{
    [EnumMember(Value = "outlets"), Display(Name = "Outlets and switches")]
    [Description("Outlets, light switches and junction boxes.")]
    Outlets,

    [EnumMember(Value = "lights"), Display(Name = "Lights and fans")]
    [Description("Light fixtures and fans.")]
    Lights,

    [EnumMember(Value = "appliances"), Display(Name = "Appliances and devices")]
    [Description("Appliances, HVAC units, EV chargers and devices.")]
    Appliances,

    [EnumMember(Value = "power"), Display(Name = "Panels and power")]
    [Description("Panels, meters, solar, batteries, inverters and generators.")]
    Power,

    [EnumMember(Value = "network"), Display(Name = "Network")]
    [Description("Network jacks, patch panels and switches.")]
    Network,
}
