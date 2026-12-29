using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Reflection;
using System.Runtime.Serialization;

namespace rPDU2MQTT.Models.Config;

/// <summary>The values of a string setting, from an enum. <c>[EnumMember]</c> gives the saved text.</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class ChoicesAttribute(Type choices, params string[] only) : AllowedValuesAttribute(only.Length > 0 ? only : Choice.Values(choices))
{
    public Type Choices { get; } = choices;
}

/// <summary>Help for a setting whose values come from another type.</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class ChoiceHelpAttribute(Type choices) : Attribute
{
    public Type Choices { get; } = choices;
}

/// <summary>Dropdown choices for a string that also takes a typed value.</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class SuggestedChoicesAttribute(Type choices) : Attribute
{
    public Type Choices { get; } = choices;
}

/// <summary>Reads the saved text, name and help of an enum's values.</summary>
public static class Choice
{
    private static IEnumerable<FieldInfo> Fields(Type type) => Enum.GetNames(type).Select(n => type.GetField(n)!);

    private static string Value(FieldInfo f) => f.GetCustomAttribute<EnumMemberAttribute>()?.Value ?? f.Name;

    public static object[] Values(Type type) => [.. Fields(type).Select(Value)];

    public static Dictionary<string, string> Labels(Type type) => Fields(type)
        .Where(f => f.GetCustomAttribute<DisplayAttribute>()?.Name is not null)
        .ToDictionary(Value, f => f.GetCustomAttribute<DisplayAttribute>()!.Name!);

    public static Dictionary<string, string> Help(Type type) => Fields(type)
        .Where(f => f.GetCustomAttribute<DescriptionAttribute>() is not null)
        .ToDictionary(Value, f => f.GetCustomAttribute<DescriptionAttribute>()!.Description);
}
