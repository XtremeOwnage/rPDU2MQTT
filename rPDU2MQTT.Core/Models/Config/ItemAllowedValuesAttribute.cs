namespace rPDU2MQTT.Models.Config;

/// <summary>
/// The values the <i>items</i> of a list or dictionary may take — <c>[AllowedValues]</c> for a collection.
/// </summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class ItemAllowedValuesAttribute : Attribute
{
    public ItemAllowedValuesAttribute(Type choices) => Choices = choices;

    public Type Choices { get; }
}

/// <summary>
/// What a dictionary's two columns hold, so a map of scalars can head its rows instead of leaving the
/// reader to infer which side is which from the values in them.
/// </summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class MapColumnsAttribute : Attribute
{
    public MapColumnsAttribute(string keyLabel, string valueLabel, string? example = null)
    {
        KeyLabel = keyLabel;
        ValueLabel = valueLabel;
        Example = example;
    }

    /// <summary>Heading over the key column.</summary>
    public string KeyLabel { get; }

    /// <summary>Heading over the value column.</summary>
    public string ValueLabel { get; }

    /// <summary>A worked entry, shown with the description — the fastest way to say what a row is.</summary>
    public string? Example { get; }
}

/// <summary>
/// The items of this collection are metric names, whichever ones this build understands.
/// </summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class MetricItemChoicesAttribute : Attribute
{
}

/// <summary>
/// The items of this collection are energy-flow tag names, so the GUI offers the tags the configuration
/// already defines rather than a free-text box per entry.
///
/// <para>
/// Not an <c>[AllowedValues]</c> and deliberately not a validated set: the vocabulary is whatever the
/// operator invented, it lives in the same document, and the server has no say in it. This only marks the
/// field as naming tags — a reference to something defined elsewhere, where a typo silently matches nothing.
/// </para>
/// </summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class TagChoicesAttribute : Attribute
{
}

/// <summary>
/// Which nav group a config section belongs to, declared where the section is.
///
/// <para>
/// The client used to hold this list. Keeping the grouping in two places meant a new section could be
/// registered, rendered and reachable while sitting in the wrong group — or in System, the catch-all —
/// with nothing to say it had been forgotten.
/// </para>
/// </summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class NavGroupAttribute : Attribute
{
    public NavGroupAttribute(string group) => Group = group;

    public string Group { get; }
}

/// <summary>Settings that belong together on a page, drawn in one bordered box under this name.</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class SettingGroupAttribute : Attribute
{
    public SettingGroupAttribute(string group) => Group = group;

    public string Group { get; }
}

/// <summary>Shown on its own page under the section's page.</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class SettingPageAttribute(string page) : Attribute
{
    public string Page { get; } = page;
}

/// <summary>The entries of this list are a fixed set, identified by <paramref name="KeyProperty"/>.</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class FixedListAttribute : Attribute
{
    public FixedListAttribute(string keyProperty) => KeyProperty = keyProperty;

    /// <summary>The property naming each entry, shown as its heading instead of being edited.</summary>
    public string KeyProperty { get; }
}

/// <summary>Render this enum as a radio group, each choice carrying its own description as a tooltip.</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class RadioChoicesAttribute : Attribute
{
}

[AttributeUsage(AttributeTargets.Property)]
public sealed class ResettableAttribute : Attribute
{
}
