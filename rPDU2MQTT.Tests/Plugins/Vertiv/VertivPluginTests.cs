using rPDU2MQTT.Classes;
using rPDU2MQTT.Core;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Plugin.Vertiv;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Vertiv;

public class VertivPluginTests
{
    [Fact]
    public void Attach_WithNoHost_HasNoInstances_AndIsOff()
    {
        var cfg = new Config();
        cfg.Pdus["default"] = new PduConfig();
        var plugin = new VertivPlugin();

        var instances = plugin.Attach(cfg, new SnapshotCache(new ChannelMessageBus()));

        Assert.Empty(instances.All);
        Assert.Null(instances.Primary);
        Assert.False(plugin.Enabled(cfg));
    }

    [Fact]
    public async Task Reconcile_AddsAnInstanceSavedLater()
    {
        var cfg = new Config();
        var plugin = new VertivPlugin();
        var instances = plugin.Attach(cfg, new SnapshotCache(new ChannelMessageBus()));

        var pdu = new PduConfig();
        pdu.Connection.Host = "pdu-a.example.com";
        cfg.Pdus["default"] = pdu;
        await instances.ReconcileAsync();

        Assert.Equal("default", instances.PrimaryId);
        Assert.NotNull(instances.Get("default"));
        Assert.True(plugin.Enabled(cfg));
    }

    [Fact]
    public void TheBridgeShipsThePlugin_AndTheLoaderFindsIt()
    {
        var bridge = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "rPDU2MQTT", "bin"));
        var built = Directory.Exists(bridge)
            ? Directory.EnumerateFiles(bridge, "rPDU2MQTT.Plugin.Vertiv.dll", SearchOption.AllDirectories).FirstOrDefault(f => f.Contains(Path.Combine("bundled-plugins", "vertiv")))
            : null;
        Assert.True(built is not null, "the bridge's build did not copy the Vertiv plugin into bundled-plugins/vertiv/");
        var loaded = rPDU2MQTT.Plugins.PluginLoader.Load(Path.GetDirectoryName(built));
        Assert.Contains(loaded.SelectMany(p => p.Integrations), i => i.Id == "vertiv");
    }

    [Fact]
    public void ADisabledPlugin_IsListed_ButNeverLoaded()
    {
        var bundled = Path.GetDirectoryName(Path.GetDirectoryName(BuiltPlugin()))!;
        var copy = Path.Combine(Path.GetTempPath(), "rpdu-plugins-" + Guid.NewGuid().ToString("N"));
        foreach (var dir in new[] { "vertiv", "tigo" })
        {
            Directory.CreateDirectory(Path.Combine(copy, dir));
            foreach (var f in Directory.EnumerateFiles(Path.Combine(bundled, dir)))
                File.Copy(f, Path.Combine(copy, dir, Path.GetFileName(f)));
        }
        try
        {
            var found = rPDU2MQTT.Plugins.PluginLoader.LoadAll(Path.Combine(copy, "none"), copy, ["Vertiv"], null);

            var vertiv = Assert.Single(found, p => p.Key == "vertiv");
            Assert.True(vertiv.Disabled);
            Assert.Empty(vertiv.Integrations);
            Assert.Contains(found, p => p.Key == "tigo" && !p.Disabled && p.Integrations.Count > 0);
            Assert.DoesNotContain(System.Runtime.Loader.AssemblyLoadContext.All.SelectMany(c => c.Assemblies),
                a => !a.IsDynamic && a.Location.StartsWith(Path.Combine(copy, "vertiv")));

            var listed = new rPDU2MQTT.Plugins.PluginCatalog(found).Plugins;
            var listedVertiv = Assert.Single(listed, p => p is { Key: "vertiv", Name: "Vertiv rPDU", Disabled: true, Bundled: true });
            Assert.Equal(["device", "control"], listedVertiv.Capabilities!);
            Assert.Contains(listed, p => p is { Key: "tigo", Name: "Tigo TAP", Disabled: false });
        }
        finally { try { Directory.Delete(copy, true); } catch { } }
    }

    [Fact]
    public void ADefaultOffPlugin_LoadsOnlyWhenEnabled()
    {
        var bundled = Path.GetDirectoryName(Path.GetDirectoryName(BuiltPlugin()))!;
        Assert.True(File.Exists(Path.Combine(bundled, "kasa", rPDU2MQTT.Plugins.PluginLoader.DefaultOffMarker)));
        Assert.False(File.Exists(Path.Combine(bundled, "vertiv", rPDU2MQTT.Plugins.PluginLoader.DefaultOffMarker)));

        var copy = Path.Combine(Path.GetTempPath(), "rpdu-plugins-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path.Combine(copy, "kasa"));
        foreach (var f in Directory.EnumerateFiles(Path.Combine(bundled, "kasa")))
            File.Copy(f, Path.Combine(copy, "kasa", Path.GetFileName(f)));
        try
        {
            var off = Assert.Single(rPDU2MQTT.Plugins.PluginLoader.LoadAll(Path.Combine(copy, "none"), copy, [], null));
            Assert.True(off is { Disabled: true, DefaultOff: true });
            Assert.Empty(off.Integrations);
            var listedOff = Assert.Single(new rPDU2MQTT.Plugins.PluginCatalog([off]).Plugins);
            Assert.True(listedOff.DefaultOff);

            var on = Assert.Single(rPDU2MQTT.Plugins.PluginLoader.LoadAll(Path.Combine(copy, "none"), copy, [], null, ["Kasa"]), p => p.Integrations.Count > 0);
            Assert.False(on.Disabled);
            Assert.Contains(on.Integrations, i => i.Id == "kasa");
            Assert.Equal(Assert.Single(new rPDU2MQTT.Plugins.PluginCatalog([on]).Plugins).Capabilities!, listedOff.Capabilities!);

            Assert.True(Assert.Single(rPDU2MQTT.Plugins.PluginLoader.LoadAll(Path.Combine(copy, "none"), copy, ["kasa"], null, ["kasa"])).Disabled);
        }
        finally { try { Directory.Delete(copy, true); } catch { } }
    }

    [Fact]
    public async Task EachPdu_IsPolledAndSwitched_ThroughTheDeviceInterfaces()
    {
        using var a = new FakePDU("dev-a");
        using var b = new FakePDU("dev-b");
        var cfg = new Config();
        cfg.Pdus["default"] = a.Config(actions: true, interval: 7);
        cfg.Pdus["rack-b"] = b.Config(actions: false, interval: 30);
        var snapshots = new Polled();
        var plugin = new VertivPlugin();
        var pdus = plugin.Attach(cfg, snapshots);
        var reader = new PluginDeviceReader([plugin]);

        Assert.Equal(["default", "rack-b"], reader.InstanceIds(cfg).Order());
        Assert.Equal(TimeSpan.FromSeconds(30), reader.Interval("rack-b", cfg));
        foreach (var id in reader.InstanceIds(cfg))
            snapshots.Add(new PduSnapshot(id, DateTime.UtcNow, (await reader.ReadAsync(id, cfg, default))!));
        Assert.Equal("dev-b", Assert.Single(snapshots.Get("rack-b")!.Data.Devices).Key);

        var control = new Services.DeviceOutletControl(pdus, snapshots, integrations: new IntegrationRegistry([plugin]), cfg: cfg);
        Assert.True((await control.Control("dev-a", 1, "off")).Ok);
        Assert.True((await control.Control("dev-a", 1, "resetStats")).Ok);
        Assert.Contains("POST /api/dev/dev-a/outlet/1 control off", a.Commands);
        Assert.Contains("POST /api/dev/dev-a/outlet/1 reset energy", a.Commands);
        Assert.Equal("off", pdus.Get("default")!.ResolveOutletState("dev-a", 1, "on"));

        await Assert.ThrowsAsync<InvalidOperationException>(() => control.Control("dev-b", 1, "off"));
        Assert.Equal("", await control.SetOutletConfig("dev-b", 1, "onDelay", "5", isDelay: true));
        Assert.Empty(b.Commands);
    }

    private sealed class Polled : ISnapshotCache
    {
        private readonly List<PduSnapshot> all = [];
        public PduSnapshot? Latest => all.LastOrDefault();
        public PduSnapshot? Get(string instanceId) => all.FirstOrDefault(s => s.InstanceId == instanceId);
        public IReadOnlyCollection<PduSnapshot> All => all;
        public void Add(PduSnapshot s) => all.Add(s);
    }

    /// <summary>A PDU with one device and one outlet, answering on loopback.</summary>
    private sealed class FakePDU : IDisposable
    {
        private readonly System.Net.HttpListener listener = new();
        private readonly int port;
        private readonly string device;
        public readonly System.Collections.Concurrent.ConcurrentQueue<string> Commands = new();

        public FakePDU(string device)
        {
            this.device = device;
            using (var free = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0))
            {
                free.Start();
                port = ((System.Net.IPEndPoint)free.LocalEndpoint).Port;
            }
            listener.Prefixes.Add($"http://127.0.0.1:{port}/");
            listener.Start();
            _ = Task.Run(Serve);
        }

        public PduConfig Config(bool actions, int interval)
        {
            var c = new PduConfig { ActionsEnabled = actions, PollInterval = interval };
            c.Connection.Host = "127.0.0.1";
            c.Connection.Port = port;
            c.Connection.Scheme = "http";
            c.Credentials = new() { Username = "admin", Password = "x" };
            return c;
        }

        private async Task Serve()
        {
            while (listener.IsListening)
            {
                System.Net.HttpListenerContext ctx;
                try { ctx = await listener.GetContextAsync(); } catch { return; }
                var path = ctx.Request.Url!.AbsolutePath;
                var data = path switch
                {
                    "/api/conf/oneview/enabled" => "false",
                    "/oneview" => """{"host":{},"group":{}}""",
                    "/api/auth/admin" => """{"token":"t"}""",
                    "/api" => "{\"sys\":{\"name\":\"fake\",\"label\":\"fake\"},\"dev\":{\"" + device
                        + "\":{\"name\":\"" + device + "\",\"label\":\"" + device
                        + "\",\"state\":\"normal\",\"outlet\":{\"1\":{\"name\":\"o1\",\"label\":\"o1\",\"state\":\"on\",\"measurement\":{}}},\"entity\":{}}}}",
                    _ => "{}",
                };
                if (path.StartsWith("/api/dev/"))
                {
                    var body = await System.Text.Json.JsonDocument.ParseAsync(ctx.Request.InputStream);
                    var sent = body.RootElement.GetProperty("data");
                    var what = sent.TryGetProperty("action", out var act) ? act : sent.GetProperty("target");
                    Commands.Enqueue($"{ctx.Request.HttpMethod} {path} {body.RootElement.GetProperty("cmd").GetString()} {what.GetString()}");
                }
                ctx.Response.ContentType = "application/json";
                await ctx.Response.OutputStream.WriteAsync(System.Text.Encoding.UTF8.GetBytes($$"""{"retCode":0,"retMsg":"","data":{{data}}}"""));
                ctx.Response.Close();
            }
        }

        public void Dispose() => listener.Close();
    }

    private static string BuiltPlugin()
    {
        var bridge = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "rPDU2MQTT", "bin"));
        return Directory.EnumerateFiles(bridge, "rPDU2MQTT.Plugin.Vertiv.dll", SearchOption.AllDirectories)
                        .First(f => f.Contains(Path.Combine("bundled-plugins", "vertiv")));
    }
}
