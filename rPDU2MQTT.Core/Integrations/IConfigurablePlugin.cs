using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace rPDU2MQTT.Core.Integrations;

/// <summary>An integration that carries its own configuration section, stored under <c>Config.Plugins[id]</c>.</summary>
public interface IConfigurablePlugin
{
    /// <summary>The plugin's settings class.</summary>
    Type ConfigType { get; }

    /// <summary>Applies settings bound to <see cref="ConfigType"/>; called on load and on every config save.</summary>
    void ApplyConfig(object settings);
}

/// <summary>Binds <c>Config.Plugins</c> sections to each plugin's settings class.</summary>
/// <summary>Rebinds from <c>Plugins.{id}</c> on the running config, so a saved change applies without a restart.</summary>
public interface ILivePluginSettings { }

/// <summary>Its Test can run on unsaved settings: <see cref="IIntegration.ProbeAsync"/> is given them in <c>Plugins.{id}</c> and keeps none of them.</summary>
public interface IProbesUnsavedSettings { }

public static class PluginConfigBinder
{
    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = false,
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString,
        Converters = { new LenientStringConverter(), new LenientEnumConverter() },
    };

    /// <summary>Binds the plugin's section, falling back to defaults when missing or unreadable.</summary>
    public static object Bind(
        IConfigurablePlugin plugin, string id, IDictionary<string, object?> sections, Action<string>? warn = null)
    {
        var settings = Activator.CreateInstance(plugin.ConfigType)
                       ?? throw new InvalidOperationException($"Plugin '{id}' config type {plugin.ConfigType.Name} has no parameterless constructor.");

        if (sections.TryGetValue(id, out var raw) && raw is not null)
        {
            try
            {
                settings = JsonSerializer.Deserialize(ToJson(raw)?.ToJsonString() ?? "{}", plugin.ConfigType, Options) ?? settings;
            }
            catch (Exception ex)
            {
                warn?.Invoke($"Plugin '{id}': its configuration could not be read ({ex.Message}); using defaults. "
                           + "The stored section is left untouched so nothing is lost by this.");
            }
        }

        plugin.ApplyConfig(settings);
        return settings;
    }

    /// <summary>Serialises settings to a storable node.</summary>
    public static object? ToNode(object settings)
        => JsonNode.Parse(JsonSerializer.Serialize(settings, settings.GetType(), Options));

    /// <summary>Converts scalars to the types <paramref name="type"/> declares; anything it does not declare is unchanged.</summary>
    public static JsonNode? Typed(JsonNode? node, Type type)
    {
        type = Nullable.GetUnderlyingType(type) ?? type;
        switch (node)
        {
            case JsonObject obj:
            {
                if (ValueTypeOf(type) is { } valueType)
                {
                    foreach (var key in obj.Select(p => p.Key).ToList()) Replace(obj, key, valueType);
                    return obj;
                }
                var props = type.GetProperties(BindingFlags.Public | BindingFlags.Instance);
                foreach (var key in obj.Select(p => p.Key).ToList())
                    if (props.FirstOrDefault(p => string.Equals(p.GetCustomAttribute<JsonPropertyNameAttribute>()?.Name ?? p.Name, key, StringComparison.OrdinalIgnoreCase)) is { } prop)
                        Replace(obj, key, prop.PropertyType);
                return obj;
            }
            case JsonArray arr when ItemTypeOf(type) is { } itemType:
                for (var i = 0; i < arr.Count; i++)
                {
                    var typed = Typed(arr[i], itemType);
                    if (!ReferenceEquals(typed, arr[i])) arr[i] = typed;
                }
                return arr;
            case JsonValue value when value.GetValueKind() == JsonValueKind.String:
            {
                var text = value.GetValue<string>();
                if (type.IsEnum && Enum.GetNames(type).FirstOrDefault(n => string.Equals(n, text, StringComparison.OrdinalIgnoreCase)) is { } name) return JsonValue.Create(name);
                if (type != typeof(bool) && !IsNumber(type)) return node;
                if (text.Length == 0) return null;
                if (type == typeof(bool)) return bool.TryParse(text, out var b) ? JsonValue.Create(b) : node;
                if (long.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out var i)) return JsonValue.Create(i);
                return double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) && double.IsFinite(d) ? JsonValue.Create(d) : node;
            }
            case JsonValue value when type == typeof(string):
                return JsonValue.Create(value.ToJsonString());
            default: return node;
        }
    }

    private static void Replace(JsonObject obj, string key, Type type)
    {
        var typed = Typed(obj[key], type);
        if (!ReferenceEquals(typed, obj[key])) obj[key] = typed;
    }

    private static bool IsNumber(Type type) => !type.IsEnum && Type.GetTypeCode(type) is >= TypeCode.SByte and <= TypeCode.Decimal;

    private static Type? ValueTypeOf(Type type) => GenericArguments(type, typeof(IDictionary<,>))?[1];

    private static Type? ItemTypeOf(Type type) => type == typeof(string) ? null : GenericArguments(type, typeof(IEnumerable<>))?[0];

    private static Type[]? GenericArguments(Type type, Type definition) => type.GetInterfaces().Append(type)
        .FirstOrDefault(i => i.IsGenericType && i.GetGenericTypeDefinition() == definition)?.GetGenericArguments();

    /// <summary>Converts YAML loader output (nested dictionaries, lists, scalars) to JSON.</summary>
    public static JsonNode? ToJson(object? value)
    {
        switch (value)
        {
            case null: return null;
            case JsonNode node: return ToJson(JsonSerializer.SerializeToElement(node));
            case JsonElement el:
                switch (el.ValueKind)
                {
                    case JsonValueKind.Object:
                    {
                        var obj = new JsonObject();
                        foreach (var p in el.EnumerateObject())
                            if (ToJson(p.Value) is { } v) obj[p.Name] = v;
                        return obj;
                    }
                    case JsonValueKind.Array:
                    {
                        var arr = new JsonArray();
                        foreach (var item in el.EnumerateArray()) arr.Add(ToJson(item));
                        return arr;
                    }
                    case JsonValueKind.String: return ToJson(el.GetString());
                    case JsonValueKind.Number: return el.TryGetInt64(out var n) ? JsonValue.Create(n) : JsonValue.Create(el.GetDouble());
                    case JsonValueKind.True: return JsonValue.Create(true);
                    case JsonValueKind.False: return JsonValue.Create(false);
                    default: return null;
                }
            case System.Collections.IDictionary map:
            {
                var obj = new JsonObject();
                // Blank fields are skipped so defaults apply.
                foreach (System.Collections.DictionaryEntry e in map)
                    if (e.Key?.ToString() is { } key && ToJson(e.Value) is { } v) obj[key] = v;
                return obj;
            }
            // YAML scalars arrive as strings; recover bools and numbers.
            case string s:
                if (s.Length == 0) return null;
                if (bool.TryParse(s, out var b)) return JsonValue.Create(b);
                if (long.TryParse(s, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var i)) return JsonValue.Create(i);
                if (double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d)) return JsonValue.Create(d);
                return JsonValue.Create(s);
            case System.Collections.IEnumerable list:
            {
                var arr = new JsonArray();
                foreach (var item in list) arr.Add(ToJson(item));
                return arr;
            }
            case bool flag: return JsonValue.Create(flag);
            case int or long or short or byte or uint or ulong or ushort or sbyte:
                return JsonValue.Create(Convert.ToInt64(value, System.Globalization.CultureInfo.InvariantCulture));
            case double or float or decimal:
                return JsonValue.Create(Convert.ToDouble(value, System.Globalization.CultureInfo.InvariantCulture));
            default: return JsonValue.Create(value.ToString());
        }
    }
}
