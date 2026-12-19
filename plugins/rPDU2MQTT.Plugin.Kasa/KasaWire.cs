using System.Buffers.Binary;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace rPDU2MQTT.Plugin.Kasa;

public sealed record KasaOutlet(int Index, string ChildId, string Alias, bool On);

/// <summary>A plug or strip. A single plug has one outlet with a blank child id.</summary>
public sealed record KasaStrip(string Model, string Alias, string Mac, string Firmware, string Hardware, bool HasMeter, IReadOnlyList<KasaOutlet> Outlets);

/// <summary>One outlet's meter, in W, A, V and kWh.</summary>
public readonly record struct KasaMeter(double? Watts, double? Amps, double? Volts, double? KWh);

public sealed class KasaException(string message) : Exception(message);

/// <summary>Requests, responses and the legacy XOR framing of TP-Link's IOT protocol.</summary>
public static class KasaWire
{
    private const byte XorKey = 171;

    public static string SysInfo => """{"system":{"get_sysinfo":{}}}""";

    public static string Realtime(string childId) => Child(childId, "emeter", "get_realtime", new JsonObject());

    public static string SetRelay(string childId, bool on)
        => Child(childId, "system", "set_relay_state", new JsonObject { ["state"] = on ? 1 : 0 });

    /// <summary>Renames the plug, or one outlet of a strip when <paramref name="childId"/> is set.</summary>
    public static string SetAlias(string childId, string alias)
        => Child(childId, "system", "set_dev_alias", new JsonObject { ["alias"] = alias });

    private static string Child(string childId, string module, string method, JsonObject args)
    {
        var request = new JsonObject();
        if (childId.Length > 0) request["context"] = new JsonObject { ["child_ids"] = new JsonArray(childId) };
        request[module] = new JsonObject { [method] = args };
        return request.ToJsonString();
    }

    public static byte[] Encrypt(string json)
    {
        var plain = Encoding.UTF8.GetBytes(json);
        var framed = new byte[4 + plain.Length];
        BinaryPrimitives.WriteUInt32BigEndian(framed, (uint)plain.Length);
        byte key = XorKey;
        for (var i = 0; i < plain.Length; i++)
            framed[4 + i] = key = (byte)(key ^ plain[i]);
        return framed;
    }

    /// <summary>Decrypts a payload without its length prefix.</summary>
    public static string Decrypt(ReadOnlySpan<byte> cipher)
    {
        var plain = new byte[cipher.Length];
        byte key = XorKey;
        for (var i = 0; i < cipher.Length; i++)
        {
            plain[i] = (byte)(key ^ cipher[i]);
            key = cipher[i];
        }
        return Encoding.UTF8.GetString(plain);
    }

    public static KasaStrip ParseSysInfo(string json)
    {
        var info = Result(json, "system", "get_sysinfo");
        var children = info.TryGetProperty("children", out var c) && c.ValueKind == JsonValueKind.Array
            ? c.EnumerateArray().ToList() : [];
        List<KasaOutlet> outlets;
        if (children.Count > 0)
            outlets = children.Select((x, i) => new KasaOutlet(i, Text(x, "id"), Text(x, "alias"), Flag(x, "state"))).ToList();
        else if (info.TryGetProperty("relay_state", out _))
            outlets = [new KasaOutlet(0, "", Text(info, "alias"), Flag(info, "relay_state"))];
        else
            throw new KasaException($"{Text(info, "model")} is not a plug or power strip.");

        return new KasaStrip(Text(info, "model"), Text(info, "alias"),
            Text(info, "mac").Length > 0 ? Text(info, "mac") : Text(info, "mic_mac"),
            Text(info, "sw_ver"), Text(info, "hw_ver"),
            Text(info, "feature").Split(':').Contains("ENE"), outlets);
    }

    /// <summary>Newer firmware answers in mW/mA/mV/Wh; older in W/A/V/kWh.</summary>
    public static KasaMeter ParseRealtime(string json)
    {
        var rt = Result(json, "emeter", "get_realtime");
        return new KasaMeter(
            Number(rt, "power_mw", 0.001) ?? Number(rt, "power", 1),
            Number(rt, "current_ma", 0.001) ?? Number(rt, "current", 1),
            Number(rt, "voltage_mv", 0.001) ?? Number(rt, "voltage", 1),
            Number(rt, "total_wh", 0.001) ?? Number(rt, "total", 1));
    }

    public static void EnsureOk(string json, string module, string method) => Result(json, module, method);

    private static JsonElement Result(string json, string module, string method)
    {
        JsonElement root;
        try { using var doc = JsonDocument.Parse(json); root = doc.RootElement.Clone(); }
        catch (JsonException ex) { throw new KasaException($"unreadable answer ({ex.Message})"); }

        if (root.TryGetProperty("err_code", out var top) && top.ValueKind == JsonValueKind.Number && top.GetInt32() != 0)
            throw new KasaException($"error {top.GetInt32()}{Message(root)}");
        if (!root.TryGetProperty(module, out var m) || !m.TryGetProperty(method, out var r) || r.ValueKind != JsonValueKind.Object)
            throw new KasaException($"no {module}.{method} in the answer");
        if (r.TryGetProperty("err_code", out var code) && code.ValueKind == JsonValueKind.Number && code.GetInt32() != 0)
            throw new KasaException($"{module}.{method}: error {code.GetInt32()}{Message(r)}");
        return r;
    }

    private static bool Flag(JsonElement e, string name)
        => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.GetInt32() == 1;

    private static string Message(JsonElement e) => e.TryGetProperty("err_msg", out var m) ? $" ({m})" : "";

    private static string Text(JsonElement e, string name)
        => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

    private static double? Number(JsonElement e, string name, double scale)
    {
        if (!e.TryGetProperty(name, out var v)) return null;
        return v.ValueKind switch
        {
            JsonValueKind.Number => v.GetDouble() * scale,
            JsonValueKind.String when double.TryParse(v.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) => d * scale,
            _ => null,
        };
    }
}
