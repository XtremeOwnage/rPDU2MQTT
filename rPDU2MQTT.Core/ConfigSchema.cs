using System.Collections;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Models.Config;
using YamlDotNet.Serialization;

namespace rPDU2MQTT.Services.Gui;

/// <summary>One configuration field.</summary>
public sealed class SchemaNode
{
    public string Key { get; set; } = "";
    public string Label { get; set; } = "";
    public string? Description { get; set; }
    public string Type { get; set; } = "string";
    public bool Required { get; set; }
    public object? Default { get; set; }
    public double? Min { get; set; }
    public double? Max { get; set; }
    public string[]? EnumValues { get; set; }

    /// <summary>Choices come from the running host; omitted from the CRD.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool DynamicChoices { get; set; }

    /// <summary>Why the GUI shows this setting read-only; null when editable.</summary>
    public string? NotEditableReason { get; set; }

    /// <summary>See <c>HiddenInGuiAttribute</c>.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Hidden { get; set; }

    /// <summary>Shown on the Features page; see <c>FeatureToggleAttribute</c>.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool IsFeatureToggle { get; set; }

    /// <summary>See <c>VisibleWhenAttribute</c>. Null when it always applies.</summary>
    public VisibleWhenRule? VisibleWhen { get; set; }
    /// <summary>See <c>TagChoicesAttribute</c>.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool TagChoices { get; set; }

    /// <summary>Names each entry of a fixed list.</summary>
    public string? FixedListKey { get; set; }

    /// <summary>A description per <see cref="EnumValues"/> entry.</summary>
    public string[]? EnumDescriptions { get; set; }

    /// <summary>A display name per <see cref="EnumValues"/> entry, where it differs.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public Dictionary<string, string>? EnumLabels { get; set; }

    /// <summary>A value outside <see cref="EnumValues"/> can be typed; see <c>SuggestedChoicesAttribute</c>.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool CustomValue { get; set; }

    /// <summary>See <c>SettingPageAttribute</c>.</summary>
    public string? Page { get; set; }

    /// <summary>Show the choices as radios rather than a dropdown.</summary>
    public bool Radio { get; set; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Resettable { get; set; }

    /// <summary>Stored under <c>Config.Plugins</c>.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool IsPlugin { get; set; }

    /// <summary>Nav group; null for built-in sections.</summary>
    public string? Group { get; set; }

    /// <summary>Entity kind that holds plugin settings; see <c>ExtensionPointAttribute</c>.</summary>
    public string? ExtensionOf { get; set; }

    /// <summary>Plugin settings on this kind of entity, keyed by plugin id.</summary>
    public List<SchemaNode>? Extensions { get; set; }

    /// <summary>See <c>ChoicesFromAttribute</c>.</summary>
    public string? ChoicesFrom { get; set; }

    public string[]? TemplateVars { get; set; }
    public List<SchemaNode>? Properties { get; set; }
    public SchemaNode? ValueSchema { get; set; }
    public string? KeyType { get; set; }

    /// <summary>Dictionary column headings and an example; see <c>MapColumnsAttribute</c>.</summary>
    public string? KeyLabel { get; set; }
    public string? ValueLabel { get; set; }
    public string? MapExample { get; set; }
}

/// <summary>The sibling property and values this setting applies to.</summary>
public class VisibleWhenRule
{
    public string Key { get; set; } = "";
    public string[] Values { get; set; } = [];
}

/// <summary>Schema and JSON/YAML conversion for the configuration GUI.</summary>
public static class ConfigSchema
{
    // Schema and status payloads (camelCase keys).
    public static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Converters = { new JsonStringEnumConverter() },
    };

    /// <summary>Options for the config payload (model property names).</summary>
    public static JsonSerializerOptions ConfigJsonOptions => ConfigJson;

    private static readonly JsonSerializerOptions ConfigJson = new()
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        PropertyNameCaseInsensitive = true,
        Converters = { new JsonStringEnumConverter() },
    };

    /// <summary>The metrics a live source may be bound to.</summary>
    private static readonly string[] BindableMetrics = Core.Flow.FlowUnits.Bindable;

    /// <summary>Source types contributed by plugins; not part of the CRD.</summary>
    public static IReadOnlyList<(string Type, string Label)> PluginSourceTypes { get; set; } = [];

    /// <summary>Initialisms kept upper case.</summary>
    private static readonly HashSet<string> Initialisms = new(StringComparer.OrdinalIgnoreCase)
    {
        "URL", "URI", "API", "ID", "IP", "TLS", "SSL", "TCP", "UDP", "HTTP", "HTTPS", "MQTT", "PDU", "GUI",
        "HA", "CRD", "CR", "JSON", "YAML", "CSV", "S3", "CT", "SOC", "PV", "AC", "DC", "VA", "UPS", "OIDC", "DNS",
        "MCP", "GFCI", "HVAC", "RTU", "KLAP", "TAP", "MPPT", "EV", "UI", "SSO", "MAC", "USB", "HTML", "PDF",
    };

    /// <summary>"PrometheusUrl" to "Prometheus URL".</summary>
    public static string Spaced(string name)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Contains(' ')) return name;
        var words = System.Text.RegularExpressions.Regex
            .Matches(name, @"[A-Z]+(?![a-z])|[A-Z][a-z0-9]*|[a-z0-9]+")
            .Select(m => m.Value)
            .Where(w => w.Length > 0)
            .Select(w => Initialisms.Contains(w) ? w.ToUpperInvariant() : char.ToUpperInvariant(w[0]) + w[1..])
            .ToList();
        if (words.Count == 0) return name;
        return string.Join(' ', words)
            .Replace("Emon Cms", "EmonCMS").Replace("Emon CMS", "EmonCMS")
            .Replace("Oneview", "OneView").Replace("One View", "OneView")
            .Replace(" Ms", " (ms)");
    }

    public static List<SchemaNode> Build() => BuildObject(typeof(Config));

    /// <summary>The schema plus a section per plugin.</summary>
    public static List<SchemaNode> Build(IEnumerable<(string Id, string Label, Type ConfigType, string? Group)> plugins)
        => Build(plugins, []);

    /// <summary>The schema plus plugin sections and per-entity plugin settings.</summary>
    public static List<SchemaNode> Build(IEnumerable<(string Id, string Label, Type ConfigType, string? Group)> plugins,
        IEnumerable<Core.Integrations.EntityExtension> extensions)
    {
        var schema = BuildWithPlugins(plugins);
        var byEntity = extensions.GroupBy(e => e.Entity).ToDictionary(g => g.Key, g => g.ToList());
        if (byEntity.Count > 0) DescribeExtensions(schema, byEntity);
        return schema;
    }

    private static void DescribeExtensions(IEnumerable<SchemaNode> nodes, IReadOnlyDictionary<string, List<Core.Integrations.EntityExtension>> byEntity)
    {
        foreach (var n in nodes)
        {
            if (n.ExtensionOf is { } entity && byEntity.TryGetValue(entity, out var list))
                n.Extensions = list.Select(e => new SchemaNode
                {
                    Key = e.PluginId,
                    Label = e.Label,
                    Type = "object",
                    Properties = BuildObject(e.ConfigType),
                    IsPlugin = true,
                }).ToList();
            if (n.Properties is { } props) DescribeExtensions(props, byEntity);
            if (n.ValueSchema is { } vs) DescribeExtensions([vs], byEntity);
        }
    }

    private static List<SchemaNode> BuildWithPlugins(IEnumerable<(string Id, string Label, Type ConfigType, string? Group)> plugins)
    {
        var schema = BuildObject(typeof(Config));
        foreach (var (id, label, type, group) in plugins)
        {
            var node = new SchemaNode
            {
                Key = id,
                Label = label,
                Type = "object",
                Description = "Settings for the " + label + " plugin.",
                Properties = BuildObject(type),
                IsPlugin = true,
                Group = group,
            };
            schema.Add(node);
        }
        return schema;
    }

    private static List<SchemaNode> BuildObject(Type type)
    {
        var nodes = new List<SchemaNode>();
        foreach (var prop in type.GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            if (!prop.CanRead || !prop.CanWrite)
                continue;

            if (prop.GetCustomAttribute<JsonIgnoreAttribute>() is not null)
                continue;

            if (prop.GetCustomAttribute<BrowsableAttribute>() is { Browsable: false })
                continue;

            nodes.Add(BuildNode(prop));
        }
        return nodes;
    }

    private static SchemaNode BuildNode(PropertyInfo prop)
    {
        var type = Nullable.GetUnderlyingType(prop.PropertyType) ?? prop.PropertyType;

        var node = new SchemaNode
        {
            Key = prop.GetCustomAttribute<JsonPropertyNameAttribute>()?.Name ?? prop.Name,
            Label = prop.GetCustomAttribute<DisplayAttribute>()?.Name
                ?? Spaced(prop.GetCustomAttribute<YamlMemberAttribute>()?.Alias ?? prop.Name),
            Description = ResolveDescription(prop),
            Required = prop.GetCustomAttribute<RequiredAttribute>() is not null,
        };

        if (prop.GetCustomAttribute<RangeAttribute>() is { } range)
        {
            node.Min = ToDouble(range.Minimum);
            node.Max = ToDouble(range.Maximum);
        }

        if (prop.GetCustomAttribute<DefaultValueAttribute>()?.Value is { } dv)
            node.Default = dv;

        if (prop.GetCustomAttribute<TemplateVariablesAttribute>() is { } tv)
            node.TemplateVars = tv.Names;

        if (prop.GetCustomAttribute<ExtensionPointAttribute>() is { } ext)
            node.ExtensionOf = ext.Entity;

        if (prop.GetCustomAttribute<ChoicesFromAttribute>() is { } from)
            node.ChoicesFrom = from.Path;

        if (prop.GetCustomAttribute<NotEditableInGuiAttribute>() is { } locked)
            node.NotEditableReason = locked.Reason;

        node.Hidden = prop.GetCustomAttribute<HiddenInGuiAttribute>() is not null;

        if (prop.GetCustomAttribute<FeatureToggleAttribute>() is not null)
            node.IsFeatureToggle = true;

        if (prop.GetCustomAttribute<VisibleWhenAttribute>() is { } vis)
            node.VisibleWhen = new VisibleWhenRule { Key = vis.Key, Values = vis.Values };

        if (prop.GetCustomAttribute<SettingGroupAttribute>() is { } box) node.Group = box.Group;

        if (prop.GetCustomAttribute<SettingPageAttribute>() is { } page) node.Page = page.Page;

        if (type == typeof(string) && prop.GetCustomAttribute<SuggestedChoicesAttribute>() is { } suggested)
        {
            node.EnumValues = [.. Choice.Values(suggested.Choices).Cast<string>()];
            Explain(node, suggested.Choices);
            node.CustomValue = node.DynamicChoices = true;
            node.Type = "enum";
            return node;
        }

        // Dynamic, so the CRD does not reject plugin source types.
        if (type == typeof(string) && prop.DeclaringType == typeof(EnergyFlowSource)
            && prop.Name == nameof(EnergyFlowSource.Type)
            && prop.GetCustomAttribute<AllowedValuesAttribute>() is { } declared)
        {
            node.EnumValues = declared.Values.Select(v => v?.ToString() ?? "")
                .Concat(PluginSourceTypes.Select(p => p.Type))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
            Explain(node, typeof(SourceType));
            foreach (var p in PluginSourceTypes)
            {
                (node.EnumLabels ??= []).TryAdd(p.Type, p.Label);
                if (Array.IndexOf(node.EnumValues, p.Type) is >= 0 and var i && node.EnumDescriptions![i].Length == 0)
                    node.EnumDescriptions[i] = "From a plugin. Pick the device and the reading.";
            }
            node.DynamicChoices = true;
            node.Type = "enum";
            return node;
        }

        // An optional choice keeps a leading blank so it can be cleared.
        if (type == typeof(string) && prop.GetCustomAttribute<AllowedValuesAttribute>() is { } allowed)
        {
            var values = allowed.Values.Select(v => v?.ToString() ?? string.Empty);
            node.EnumValues = (node.Required ? values : values.Prepend(string.Empty)).Distinct().ToArray();
            node.Type = "enum";
            if (allowed is ChoicesAttribute { Choices: var choices }) Explain(node, choices);
            return node;
        }

        if (type == typeof(string) && prop.GetCustomAttribute<MetricChoicesAttribute>() is not null)
        {
            var metrics = Core.Flow.FlowUnits.Bindable.AsEnumerable();
            node.EnumValues = (node.Required ? metrics : metrics.Prepend(string.Empty)).ToArray();
            Explain(node, typeof(FlowMetric));
            node.DynamicChoices = true;
            node.Type = "enum";
            return node;
        }

        if (type == typeof(string) && prop.GetCustomAttribute<TimeZoneChoicesAttribute>() is not null)
        {
            node.EnumValues = Core.Flow.EnergyPeriod.AvailableZones().Prepend(string.Empty).ToArray();
            node.DynamicChoices = true;
            node.Type = "enum";
            return node;
        }

        if (prop.GetCustomAttribute<NavGroupAttribute>() is { } nav) node.Group = nav.Group;

        node.Type = ClassifyAndPopulate(type, prop.Name, node);

        if (prop.GetCustomAttribute<FixedListAttribute>() is { } fixedList) node.FixedListKey = fixedList.KeyProperty;
        if (prop.GetCustomAttribute<ResettableAttribute>() is not null) node.Resettable = true;

        if (prop.GetCustomAttribute<RadioChoicesAttribute>() is not null)
            node.Radio = true;
        if (prop.GetCustomAttribute<ChoiceHelpAttribute>() is { } help) Explain(node, help.Choices);

        if (prop.GetCustomAttribute<MapColumnsAttribute>() is { } cols)
        {
            node.KeyLabel = cols.KeyLabel;
            node.ValueLabel = cols.ValueLabel;
            node.MapExample = cols.Example;
        }

        if (node.ValueSchema is { } vs)
        {
            if (prop.GetCustomAttribute<ItemAllowedValuesAttribute>() is { } items)
            {
                vs.EnumValues = [.. Choice.Values(items.Choices).Cast<string>()];
                vs.Type = "enum";
                Explain(vs, items.Choices);
            }
            else if (prop.GetCustomAttribute<MetricItemChoicesAttribute>() is not null)
            {
                vs.EnumValues = [.. BindableMetrics, Core.Flow.EnergyPeriod.Metric];
                vs.Type = "enum";
                Explain(vs, typeof(FlowMetric));
            }
            else if (prop.GetCustomAttribute<TagChoicesAttribute>() is not null)
            {
                node.TagChoices = true;
            }
        }
        return node;
    }

    /// <summary>Adds the name and help of each choice.</summary>
    private static void Explain(SchemaNode node, Type choices)
    {
        if (node.EnumValues is not { } values) return;
        var help = Choice.Help(choices);
        if (help.Count > 0) node.EnumDescriptions = [.. values.Select(v => help.GetValueOrDefault(v, string.Empty))];
        var labels = Choice.Labels(choices).Where(l => values.Contains(l.Key)).ToDictionary(StringComparer.OrdinalIgnoreCase);
        if (labels.Count > 0) node.EnumLabels = labels;
    }

    private static string ClassifyAndPopulate(Type type, string name, SchemaNode node)
    {
        // Masked in the GUI. Matches whole words, so NodeKey is not masked.
        if (type == typeof(string))
        {
            var lower = name.ToLowerInvariant();
            var secret = lower.Contains("password") || lower.Contains("secret")
                      || lower.Contains("token") || lower.Contains("apikey");
            return secret ? "password" : "string";
        }

        if (type == typeof(bool)) return "bool";
        if (type == typeof(int) || type == typeof(long) || type == typeof(short)) return "int";
        if (type == typeof(double) || type == typeof(float) || type == typeof(decimal)) return "double";

        if (type.IsEnum)
        {
            node.EnumValues = Enum.GetNames(type);
            Explain(node, type);
            return "enum";
        }

        var dict = type.GetInterfaces().Concat([type])
            .FirstOrDefault(i => i.IsGenericType && i.GetGenericTypeDefinition() == typeof(IDictionary<,>));
        if (dict is not null)
        {
            var args = dict.GetGenericArguments();
            node.KeyType = args[0] == typeof(string) ? "string" : "int";
            node.ValueSchema = BuildValueSchema(args[1]);
            return "dictionary";
        }

        if (type != typeof(string) && typeof(IEnumerable).IsAssignableFrom(type))
        {
            var elem = type.IsArray ? type.GetElementType()! : type.GetGenericArguments().FirstOrDefault();
            if (elem is not null)
            {
                node.ValueSchema = BuildValueSchema(elem);
                return "list";
            }
        }

        node.Properties = BuildObject(type);
        return "object";
    }

    private static SchemaNode BuildValueSchema(Type type)
    {
        type = Nullable.GetUnderlyingType(type) ?? type;
        var node = new SchemaNode { Key = "", Label = "" };
        node.Type = ClassifyAndPopulate(type, "", node);
        return node;
    }

    private static string? ResolveDescription(PropertyInfo prop)
        => prop.GetCustomAttribute<YamlMemberAttribute>()?.Description
        ?? prop.GetCustomAttribute<DisplayAttribute>()?.Description
        ?? prop.GetCustomAttribute<DescriptionAttribute>()?.Description;

    private static double? ToDouble(object? value)
        => value is null ? null : Convert.ToDouble(value);

    /// <summary>The config as JSON.</summary>
    public static string ToJson(Config config) => JsonSerializer.Serialize(config, ConfigJson);

    /// <summary>The config as JSON, with typed plugin settings.</summary>
    public static string ToJson(Config config, PluginSchemaSections? plugins)
        => plugins is null ? ToJson(config) : ToTypedNode(config, plugins).ToJsonString(ConfigJson);

    private static JsonObject ToTypedNode(Config config, PluginSchemaSections? plugins)
    {
        var root = JsonSerializer.SerializeToNode(config, ConfigJson)!.AsObject();
        if (plugins is null) return root;

        if (root["Plugins"] is JsonObject sections)
            foreach (var section in plugins.Sections)
                Core.Integrations.PluginConfigBinder.Typed(sections[section.Id], section.ConfigType);

        void Extend(JsonNode? entity, string kind)
        {
            if (entity?["Ext"] is not JsonObject ext) return;
            foreach (var e in plugins.Extensions.Where(e => e.Entity == kind))
                Core.Integrations.PluginConfigBinder.Typed(ext[e.PluginId], e.ConfigType);
        }
        foreach (var node in root["EnergyFlow"]?["Nodes"] as JsonArray ?? []) Extend(node, EntityKind.Node);
        foreach (var panel in root["EnergyFlow"]?["Panels"] as JsonArray ?? [])
        {
            Extend(panel, EntityKind.Panel);
            foreach (var breaker in panel?["Breakers"] as JsonArray ?? []) Extend(breaker, EntityKind.Breaker);
        }
        return root;
    }

    /// <summary>Range errors for the numbers in a form's JSON.</summary>
    public static List<string> RangeErrors(IEnumerable<SchemaNode> schema, string json)
    {
        var errors = new List<string>();
        void Walk(SchemaNode node, JsonNode? value, string label)
        {
            if (value is JsonObject item && node.Type == "object")
                foreach (var p in node.Properties ?? []) Walk(p, item[p.Key], p.Label);
            else if (value is JsonObject map && node.Type == "dictionary" && node.ValueSchema is { } entry)
                foreach (var (_, v) in map) Walk(entry, v, label);
            else if (value is JsonArray list && node.ValueSchema is { } element)
                foreach (var v in list) Walk(element, v, label);
            else if (value is JsonValue number && node.Type is "int" or "double" && number.TryGetValue<double>(out var n))
            {
                if (n < node.Min) errors.Add(FormattableString.Invariant($"{label} must be at least {node.Min}."));
                else if (n > node.Max) errors.Add(FormattableString.Invariant($"{label} must be {node.Max} or less."));
            }
        }

        var root = JsonNode.Parse(json, new JsonNodeOptions { PropertyNameCaseInsensitive = true });
        foreach (var node in schema) Walk(node, node.IsPlugin ? root?["Plugins"]?[node.Key] : root?[node.Key], node.Label);
        return errors;
    }

    /// <summary>Deserialize the form's JSON back into a config object.</summary>
    public static Config FromJson(string json)
        => JsonSerializer.Deserialize<Config>(json, ConfigJson) ?? throw new Exception("Configuration payload was empty.");

    /// <summary>A copy without secrets.</summary>
    public static Config RedactSecrets(Config config)
    {
        var clone = FromJson(ToJson(config));
        clone.MQTT.Credentials = null;
        foreach (var instance in clone.Pdus.Values)
            instance.Credentials = null;
        clone.EmonCMS.ApiKey = null;
        clone.Gui.Password = null;
        if (clone.Gui.Oidc is not null)
            clone.Gui.Oidc.ClientSecret = null;
        clone.Api.ApiKey = null;
        clone.HASS.Token = null;
        clone.HASS.EnergyDashboard.LegacyToken = null;
        clone.Cache.Password = null;
        clone.PlanStorage.ObjectStore.SecretAccessKey = null;
        return clone;
    }

    private static readonly string[] SecretNameEndings = ["password", "secret", "token", "apikey", "secretaccesskey", "credentials"];

    /// <summary>The config as JSON without credentials, plugin settings included.</summary>
    public static string ToViewerJson(Config config, PluginSchemaSections? plugins = null)
    {
        var root = ToTypedNode(RedactSecrets(config), plugins);
        StripSecrets(root);
        return root.ToJsonString(ConfigJson);
    }

    private static void StripSecrets(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var name in obj.Select(p => p.Key).ToList())
                {
                    if (SecretNameEndings.Any(s => name.EndsWith(s, StringComparison.OrdinalIgnoreCase))) obj.Remove(name);
                    else StripSecrets(obj[name]);
                }
                break;
            case JsonArray arr:
                foreach (var item in arr) StripSecrets(item);
                break;
        }
    }

    /// <summary>The config as YAML.</summary>
    public static string ToYaml(Config config)
    {
        var serializer = new SerializerBuilder()
            .ConfigureDefaultValuesHandling(DefaultValuesHandling.OmitNull)
            .WithQuotingNecessaryStrings()
            .WithTypeConverter(new JsonYamlConverter())
            .Build();
        return serializer.Serialize(config);
    }
}
