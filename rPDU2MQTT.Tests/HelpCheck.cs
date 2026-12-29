using System.Text.RegularExpressions;
using rPDU2MQTT.Services.Gui;
using Xunit;

namespace rPDU2MQTT.Tests;

/// <summary>Help text and acronym checks over a settings schema.</summary>
public static partial class HelpCheck
{
    public static List<SchemaNode> Plugin(string id, Type settings) => ConfigSchema.Build([(id, id, settings, null)]).Where(n => n.IsPlugin).ToList();

    public static IEnumerable<(string Path, SchemaNode Node)> Walk(IEnumerable<SchemaNode> nodes, string path = "")
    {
        foreach (var n in nodes)
        {
            var here = path.Length == 0 ? n.Key : n.Key.Length == 0 ? path : $"{path}.{n.Key}";
            yield return (here, n);
            foreach (var x in Walk(n.Properties ?? [], here)) yield return x;
            if (n.ValueSchema is { } v) foreach (var x in Walk([v], here + "[]")) yield return x;
        }
    }

    public static IEnumerable<string> Saved(List<SchemaNode> schema, string path)
        => Walk(schema).First(x => x.Path == path && x.Node.EnumValues is not null).Node.EnumValues!.Where(v => v.Length > 0);

    /// <summary>Every setting and option has help, and acronyms are upper case.</summary>
    public static void Complete(List<SchemaNode> schema)
    {
        var all = Walk(schema).ToList();
        Assert.Empty(all.Where(x => x.Node.Key.Length > 0 && string.IsNullOrWhiteSpace(x.Node.Description)).Select(x => $"{x.Path} has no description"));
        // Time zones and other lists read from the host have no per-choice help.
        Assert.Empty(all.Where(x => x.Node.EnumValues is { Length: < 60 })
            .SelectMany(x => x.Node.EnumValues!.Select((v, i) => (x.Path, Value: v, Help: x.Node.EnumDescriptions?.ElementAtOrDefault(i))))
            .Where(x => x.Value.Length > 0 && string.IsNullOrWhiteSpace(x.Help))
            .Select(x => $"{x.Path} = {x.Value} has no description"));
        Assert.Empty(all.SelectMany(x => new[] { x.Node.Label, x.Node.Description }
                .Concat(x.Node.EnumLabels?.Values.AsEnumerable() ?? []).Concat(x.Node.EnumDescriptions ?? [])
                .Where(t => t is not null && Miscased(t)).Select(t => $"{x.Path}: {t}")));
    }

    public static bool Miscased(string text) => MiscasedWord().IsMatch(text);

    // Dotted setting paths such as Prometheus.Url keep the saved spelling.
    [GeneratedRegex(@"(?<![\w./{:'\-])(Ip|Pdus?|Tcp|Udp|Http|Mqtt|Url|Api|Tls|Ssl|Gui|Emon ?Cms|Oneview|Dns|Json|Yaml|Crd|Gfci|Mcp|Hvac|Rtu|Klap|Oidc|Ids?|ids?|Ups|Usb|Mac(?= address))(?!\.\w|[\w:/}=\-])")]
    private static partial Regex MiscasedWord();
}
