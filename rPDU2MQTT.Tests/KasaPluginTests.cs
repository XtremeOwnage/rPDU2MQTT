using System.Net;
using System.Text.Json.Nodes;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Plugin.Kasa;

namespace rPDU2MQTT.Tests;

public class KasaPluginTests
{
    private const string SysInfo = """
        {"system":{"get_sysinfo":{"alias":"Rack","child_num":3,"err_code":0,"feature":"TIM:ENE","hw_ver":"2.0","mac":"C0:06:C3:00:00:01",
         "model":"HS300(US)","sw_ver":"1.0.12 Build 220121 Rel.175814","children":[
          {"alias":"NAS","id":"8006A0000000000000000000000000000000000000","state":1},
          {"alias":"Switch","id":"8006A0000000000000000000000000000000000001","state":0},
          {"alias":"","id":"8006A0000000000000000000000000000000000002","state":1}]}}}
        """;

    private static string Realtime(string id) => id.EndsWith('1')
        ? """{"emeter":{"get_realtime":{"current_ma":0,"err_code":0,"power_mw":0,"slot_id":1,"total_wh":62,"voltage_mv":120110}}}"""
        : """{"emeter":{"get_realtime":{"current_ma":544,"err_code":0,"power_mw":62430,"slot_id":0,"total_wh":26889,"voltage_mv":118389}}}""";

    private sealed class FakeStrip(bool refuse = false) : IKasaTransport
    {
        public readonly bool[] Relays = [true, false, true];
        public readonly string[] Aliases = ["NAS", "Switch", ""];
        public string Alias = "Rack";
        public readonly List<string> Sent = [];
        public string Name => "legacy";

        public Task<string> SendAsync(string json, CancellationToken ct)
        {
            if (refuse) throw new System.Net.Sockets.SocketException((int)System.Net.Sockets.SocketError.ConnectionRefused);
            Sent.Add(json);
            var req = JsonNode.Parse(json)!;
            var child = req["context"]?["child_ids"]?[0]?.GetValue<string>();
            if (req["system"]?["set_relay_state"] is { } set)
            {
                Relays[child![^1] - '0'] = set["state"]!.GetValue<int>() == 1;
                return Task.FromResult("""{"system":{"set_relay_state":{"err_code":0}}}""");
            }
            if (req["system"]?["set_dev_alias"] is { } name)
            {
                if (child is null) Alias = name["alias"]!.GetValue<string>(); else Aliases[child[^1] - '0'] = name["alias"]!.GetValue<string>();
                return Task.FromResult("""{"system":{"set_dev_alias":{"err_code":0}}}""");
            }
            if (req["emeter"] is not null) return Task.FromResult(Realtime(child!));
            var info = JsonNode.Parse(SysInfo)!;
            info["system"]!["get_sysinfo"]!["alias"] = Alias;
            var kids = info["system"]!["get_sysinfo"]!["children"]!.AsArray();
            for (var i = 0; i < kids.Count; i++) { kids[i]!["state"] = Relays[i] ? 1 : 0; kids[i]!["alias"] = Aliases[i]; }
            return Task.FromResult(info.ToJsonString());
        }

        public void Dispose() { }
    }

    private static Config Cfg(string protocol = "Auto", bool actions = true) => new()
    {
        Plugins = new Dictionary<string, object?>
        {
            ["kasa"] = new Dictionary<string, object?>
            {
                ["Enabled"] = true,
                ["Devices"] = new List<object?> { new Dictionary<string, object?> { ["Id"] = "rack-strip", ["Host"] = "10.0.0.5", ["Protocol"] = protocol, ["ActionsEnabled"] = actions } },
            },
        },
    };

    [Fact]
    public void XorFramingMatchesPythonKasa()
    {
        var framed = KasaWire.Encrypt(KasaWire.SysInfo);
        Assert.Equal("0000001dd0f281f88bff9af7d5ef94b6d1b4c09fec95e68fe187e8caf08bf68bf6", Convert.ToHexStringLower(framed));
        Assert.Equal(KasaWire.SysInfo, KasaWire.Decrypt(framed.AsSpan(4)));
    }

    [Fact]
    public void ParsesNewAndOldMeterUnits()
    {
        var mw = KasaWire.ParseRealtime(Realtime("x0"));
        Assert.Equal(62.43, mw.Watts!.Value, 3);
        Assert.Equal(0.544, mw.Amps!.Value, 3);
        Assert.Equal(118.389, mw.Volts!.Value, 3);
        Assert.Equal(26.889, mw.KWh!.Value, 3);

        var old = KasaWire.ParseRealtime("""{"emeter":{"get_realtime":{"current":0.5,"power":60.1,"total":1.279,"voltage":122.4,"err_code":0}}}""");
        Assert.Equal(60.1, old.Watts);
        Assert.Equal(1.279, old.KWh);
    }

    [Fact]
    public void AnErrorCodeIsNotAReading()
        => Assert.Throws<KasaException>(() => KasaWire.ParseRealtime("""{"emeter":{"get_realtime":{"err_code":-1,"err_msg":"module not support"}}}"""));

    [Fact]
    public async Task IPVersionFollowsTheApplicationSetting()
    {
        List<bool> asked = [];
        var plugin = new KasaPlugin((d, _) => { asked.Add(d.IPv6First); return new FakeStrip(); });
        var cfg = Cfg();
        await plugin.PollAsync(cfg, CancellationToken.None);
        cfg.Network.IPVersion = IPVersion.PreferIPv6;
        await plugin.PollAsync(cfg, CancellationToken.None);
        Assert.Equal([false, true], asked);
    }

    [Theory]
    [InlineData("PreferIPv6", PluginIPVersion.PreferIPv6)]
    [InlineData("preferipv4", PluginIPVersion.PreferIPv4)]
    [InlineData("Auto", PluginIPVersion.Inherit)]
    public void IPVersionIsReadByName(string saved, PluginIPVersion expected)
    {
        var sections = new Dictionary<string, object?> { ["kasa"] = JsonNode.Parse($$"""{"Devices":[{"Host":"a","IPVersion":"{{saved}}"}]}""") };
        var bound = (KasaSettings)PluginConfigBinder.Bind(new KasaPlugin(), "kasa", sections);
        Assert.Equal(expected, bound.Devices[0].IPVersion);
        Assert.Contains($"\"{expected}\"", PluginConfigBinder.ToNode(bound)!.ToString());
    }

    [Fact]
    public async Task PollReportsEachOutlet()
    {
        var strip = new FakeStrip();
        var plugin = new KasaPlugin((_, _) => strip);
        var data = await plugin.PollAsync(Cfg(), CancellationToken.None);

        var device = Assert.Single(data!.Devices);
        Assert.Equal("rack-strip", device.Key);
        Assert.Equal("rack_strip", device.Entity_Name);
        Assert.Equal("Rack", device.Entity_DisplayName);
        Assert.Equal("HS300(US)", device.Entity_Model);
        Assert.Equal("c0:06:c3:00:00:01", device.MacAddress);
        Assert.Equal("10.0.0.5", device.IpAddress);
        Assert.Equal("2.0", device.Hardware);
        Assert.Equal(3, device.Outlets.Count);
        Assert.Equal(["on", "off", "on"], device.Outlets.Select(o => o.State));
        Assert.Equal(["NAS", "Switch", "Outlet 3"], device.Outlets.Select(o => o.Entity_DisplayName));

        var nas = device.Outlets[0];
        Assert.Equal("62.43", nas.Measurements.Single(m => m.Type == "realPower").Value);
        Assert.Equal("26.889", nas.Measurements.Single(m => m.Type == "energy").Value);
        Assert.Equal("rack_strip_outlet_1_realpower", nas.Measurements.Single(m => m.Type == "realPower").Entity_Name);
        Assert.Equal("0", device.Outlets[1].Measurements.Single(m => m.Type == "realPower").Value);
    }

    private sealed class FakePlug(string sysinfo) : IKasaTransport
    {
        public readonly List<string> Sent = [];
        public string Name => "legacy";
        public Task<string> SendAsync(string json, CancellationToken ct)
        {
            Sent.Add(json);
            if (json.Contains("get_realtime"))
                return Task.FromResult("""{"emeter":{"get_realtime":{"current":0.5,"power":60.1,"total":1.279,"voltage":122.4,"err_code":0}}}""");
            if (json.Contains("set_relay_state")) return Task.FromResult("""{"system":{"set_relay_state":{"err_code":0}}}""");
            return Task.FromResult(sysinfo);
        }
        public void Dispose() { }
    }

    [Fact]
    public async Task AMeteredPlugIsOneOutlet()
    {
        var plug = new FakePlug("""{"system":{"get_sysinfo":{"alias":"Freezer","feature":"TIM:ENE","model":"HS110(US)","relay_state":1,"sw_ver":"1.2.6","hw_ver":"1.0","mac":"50:C7:BF:00:00:01","err_code":0}}}""");
        var plugin = new KasaPlugin((_, _) => plug);
        var device = Assert.Single((await plugin.PollAsync(Cfg(), CancellationToken.None))!.Devices);

        var outlet = Assert.Single(device.Outlets);
        Assert.Equal("on", outlet.State);
        Assert.Equal("Freezer", outlet.Entity_DisplayName);
        Assert.Equal("60.1", outlet.Measurements.Single(m => m.Type == "realPower").Value);
        Assert.DoesNotContain(plug.Sent, s => s.Contains("context"));

        Assert.Equal("on", await plugin.ControlOutletAsync(Cfg(), "rack-strip", 0, "on", CancellationToken.None));
        Assert.Contains("""{"system":{"set_relay_state":{"state":1}}}""", plug.Sent);
    }

    [Fact]
    public async Task APlugWithoutAMeterReportsStateOnly()
    {
        var plug = new FakePlug("""{"system":{"get_sysinfo":{"alias":"Lamp","feature":"TIM","model":"HS103(US)","relay_state":0,"err_code":0}}}""");
        var plugin = new KasaPlugin((_, _) => plug);
        var outlet = Assert.Single(Assert.Single((await plugin.PollAsync(Cfg(), CancellationToken.None))!.Devices).Outlets);

        Assert.Equal("off", outlet.State);
        Assert.Empty(outlet.Measurements);
        Assert.DoesNotContain(plug.Sent, s => s.Contains("emeter"));
    }

    [Fact]
    public async Task AutoFallsBackToKlapWhenLegacyIsClosed()
    {
        var klap = new FakeStrip();
        var asked = new List<string>();
        var plugin = new KasaPlugin((_, p) => { asked.Add(p); return p == "Legacy" ? new FakeStrip(refuse: true) : klap; });

        Assert.NotNull(await plugin.PollAsync(Cfg(), CancellationToken.None));
        Assert.NotNull(await plugin.PollAsync(Cfg(), CancellationToken.None));
        Assert.Equal(["Legacy", "Klap"], asked);
    }

    [Fact]
    public async Task AStripThatDoesNotAnswerThrowsRatherThanReportingZero()
    {
        var plugin = new KasaPlugin((_, _) => new FakeStrip(refuse: true));
        await Assert.ThrowsAnyAsync<Exception>(() => plugin.PollAsync(Cfg("Legacy"), CancellationToken.None));
        Assert.Equal(Core.Integrations.HealthLevel.Bad, plugin.Status(Cfg("Legacy")).Level);
    }

    [Fact]
    public async Task ControlReportsTheConfirmedState()
    {
        var strip = new FakeStrip();
        var plugin = new KasaPlugin((_, _) => strip);

        Assert.Equal("on", await plugin.ControlOutletAsync(Cfg(), "rack-strip", 1, "on", CancellationToken.None));
        Assert.True(strip.Relays[1]);
        Assert.Contains(strip.Sent, s => s.Contains("set_relay_state") && s.EndsWith("""{"state":1}}}""") && s.Contains("0000001"));
        Assert.Equal("off", await plugin.ControlOutletAsync(Cfg(), "rack_strip", 0, "off", CancellationToken.None));
        Assert.False(strip.Relays[0]);
        Assert.False(plugin.Supports("reboot"));
    }

    [Fact]
    public async Task MonitorOnlyRefusesControl()
    {
        var strip = new FakeStrip();
        var plugin = new KasaPlugin((_, _) => strip);

        var ex = await Assert.ThrowsAsync<KasaException>(() => plugin.ControlOutletAsync(Cfg(actions: false), "rack-strip", 1, "on", CancellationToken.None));
        Assert.Contains("Actions are off", ex.Message);
        Assert.False(strip.Relays[1]);
        Assert.False((await plugin.PollAsync(Cfg(actions: false), CancellationToken.None))!.Devices[0].Controllable);
    }

    [Fact]
    public async Task RenameWritesTheNameToTheOutletOrTheStrip()
    {
        var strip = new FakeStrip();
        var plugin = new KasaPlugin((_, _) => strip);

        Assert.Equal("Printer", await plugin.RenameAsync(Cfg(actions: false), "rack-strip", 2, " Printer ", CancellationToken.None));
        Assert.Contains(strip.Sent, s => s.Contains("set_dev_alias") && s.Contains("0000002") && s.Contains("\"Printer\""));
        Assert.Equal("Office rack", await plugin.RenameAsync(Cfg(), "rack-strip", null, "Office rack", CancellationToken.None));
        Assert.Contains("""{"system":{"set_dev_alias":{"alias":"Office rack"}}}""", strip.Sent);
        await Assert.ThrowsAsync<KasaException>(() => plugin.RenameAsync(Cfg(), "rack-strip", 0, " ", CancellationToken.None));

        var device = Assert.Single((await plugin.PollAsync(Cfg(), CancellationToken.None))!.Devices);
        Assert.Equal("Printer", device.Outlets[2].Label);
        Assert.Equal("Office rack", device.Label);
    }

    [Fact]
    public async Task DevicesListsEachOutletWithItsReading()
    {
        var plugin = new KasaPlugin((_, _) => new FakeStrip());
        await plugin.PollAsync(Cfg(), CancellationToken.None);
        var json = System.Text.Json.JsonSerializer.Serialize(plugin.Devices(Cfg()));
        var d = Assert.Single(JsonNode.Parse(json)!.AsArray())!;
        Assert.Equal("rack-strip", d["id"]!.GetValue<string>());
        Assert.Equal("pdu:rack_strip", d["node"]!.GetValue<string>());
        var outlets = d["outlets"]!.AsArray();
        Assert.Equal(3, outlets.Count);
        Assert.Equal("outlet:rack_strip:1", outlets[1]!["node"]!.GetValue<string>());
        Assert.Equal(62.43, outlets[0]!["watts"]!.GetValue<double>(), 3);
    }

    [Fact]
    public void AnOutletsOwnLocationOverridesItsStrips()
    {
        var device = new KasaDevice { Id = "rack-strip", Host = "10.0.0.5", Location = "office", Outlets = [new() { Outlet = 2, Location = "garage" }] };
        var data = new Models.PDU.PduData();
        data.Devices.Add(KasaPlugin.ToDevice(device, KasaWire.ParseSysInfo(SysInfo), [new(10, 0.1, 120, 1), new(5, 0.05, 120, 1), new(1, 0.01, 120, 1)]));

        var topology = Core.Flow.FlowTopology.For(data, new Models.Config.EnergyFlowConfig());
        Assert.Equal("garage", topology.Location("outlet:rack_strip:1"));
        Assert.Null(topology.Location("outlet:rack_strip:0"));
        Assert.Equal("office", topology.Location("pdu:rack_strip"));
    }

    [Fact]
    public void UpstreamAndLocationPlaceTheStrip()
    {
        var device = new KasaDevice { Id = "rack-strip", Host = "10.0.0.5", Upstream = "outlet:pdu_1:3", Location = "office" };
        var data = new Models.PDU.PduData();
        data.Devices.Add(KasaPlugin.ToDevice(device, KasaWire.ParseSysInfo(SysInfo), [new(10, 0.1, 120, 1), new(5, 0.05, 120, 1), new(1, 0.01, 120, 1)]));
        var pdu = new Models.PDU.Device { Key = "pdu_1", Entity_Name = "pdu_1", Entity_DisplayName = "PDU 1" };
        pdu.Outlets.Add(new Models.PDU.Outlet { Key = 3, Entity_Name = "outlet_4", Entity_DisplayName = "Outlet 4",
            Measurements = [new Models.PDU.Measurement { Type = "realPower", Units = "W", Value = "20" }] });
        data.Devices.Add(pdu);
        var flow = new Models.Config.EnergyFlowConfig();

        var topology = Core.Flow.FlowTopology.For(data, flow);
        Assert.Contains("outlet:pdu_1:3", topology.Feeders("pdu:rack_strip"));
        Assert.Equal("office", topology.Location("pdu:rack_strip"));

        var graph = Core.Flow.FlowGraphBuilder.Build(data, flow, Core.Flow.FlowGraphBuilder.DefaultMetric, null);
        Assert.Contains(graph.Links, l => l.Source == "outlet:pdu_1:3" && l.Target == "pdu:rack_strip");

        flow.Links.Add(new Models.Config.EnergyFlowLink { From = "elsewhere", To = "pdu:rack_strip" });
        Assert.DoesNotContain("outlet:pdu_1:3", Core.Flow.FlowTopology.For(data, flow).Feeders("pdu:rack_strip"));
    }

    [Fact]
    public void TheStripReadsItsOutletSumNotItsFeeder()
    {
        var device = new KasaDevice { Id = "rack-strip", Host = "10.0.0.5", Upstream = "breaker" };
        var data = new Models.PDU.PduData();
        data.Devices.Add(KasaPlugin.ToDevice(device, KasaWire.ParseSysInfo(SysInfo), [new(10, 0.1, 120, 1), new(5, 0.05, 120, 1), new(1, 0.01, 120, 1)]));
        data.Devices[0].Tags = ["kasa"];
        data.Devices[0].OutletTags = ["kasa_outlet"];
        var flow = new Models.Config.EnergyFlowConfig { Nodes = [new Models.Config.EnergyFlowNode { Id = "breaker", Value = 400 }] };

        var graph = Core.Flow.FlowGraphBuilder.Build(data, flow, Core.Flow.FlowGraphBuilder.DefaultMetric, null);

        var strip = graph.Nodes.Single(n => n.Id == "pdu:rack_strip");
        Assert.Equal(16, strip.Value!.Value, 3);
        Assert.Contains("kasa", strip.Tags!);
        Assert.Contains("kasa_outlet", graph.Nodes.Single(n => n.Id == "outlet:rack_strip:0").Tags!);
        Assert.DoesNotContain(graph.Nodes, n => n.Id.StartsWith("pdu:rack_strip#"));
    }

    [Fact]
    public async Task SavedSettingsApplyWithoutARestart()
    {
        var running = new Config();
        var plugin = new KasaPlugin((_, _) => new FakeStrip());
        Assert.Null(await plugin.PollAsync(running, CancellationToken.None));

        var saved = Cfg();
        Assert.Empty(Services.Gui.ConfigApply.NeedingRestart(running, saved, ["Plugins.kasa"]));
        running.Plugins = Services.Gui.ConfigApply.WithPluginSections(running.Plugins, saved.Plugins, ["kasa"]);

        Assert.Equal("rack-strip", Assert.Single((await plugin.PollAsync(running, CancellationToken.None))!.Devices).Key);
        Assert.Equal((true, "rack-strip: HS300(US) 1.0.12 Build 220121 Rel.175814 · legacy · 3 outlets"), await plugin.ProbeAsync(running, CancellationToken.None));
    }

    [Fact]
    public async Task TestRunsOnUnsavedSettingsWithABlankId()
    {
        var running = new Config();
        var plugin = new KasaPlugin((_, _) => new FakeStrip());
        var probe = Core.Integrations.IntegrationActions.For(plugin).Single(a => a.Name == "probe");
        var body = """{"settings":{"Enabled":false,"Devices":[{"Name":"Office Desk","Host":"kasa-office-desk.iot.example.com","Enabled":true}]}}""";

        var result = await probe.Handler(new Core.Integrations.IntegrationActionContext(running, new Dictionary<string, string?>(), body), CancellationToken.None);

        Assert.Contains("kasa-office-desk: HS300(US)", System.Text.Json.JsonSerializer.Serialize(result, new System.Text.Json.JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }));
        Assert.Empty(running.Plugins);
        Assert.Null(await plugin.PollAsync(running, CancellationToken.None));
        Assert.Equal("10-0-0-5", KasaPlugin.Key(new KasaDevice { Host = "10.0.0.5" }));
    }

    [Fact]
    public void KlapHashesMatchPythonKasa()
    {
        var local = Enumerable.Range(0, 16).Select(i => (byte)i).ToArray();
        var remote = Enumerable.Range(16, 16).Select(i => (byte)i).ToArray();
        var a1 = KlapVersion.V1.AuthHash("user@example.com", "pw");
        var a2 = KlapVersion.V2.AuthHash("user@example.com", "pw");
        Assert.Equal("9cfab4c73e1df39546a21f03d4827103", Convert.ToHexStringLower(a1));
        Assert.Equal("a45b570eb50ef2a8999a5e416a9976ab8617f96f90b51def7eaae530f9b717b9", Convert.ToHexStringLower(a2));
        Assert.Equal("37950c8bdd2e4c9d1f5de07ffca3b154c056c1fafd733d0709adbf7e1fa2274d", Convert.ToHexStringLower(KlapVersion.V1.Handshake1(local, remote, a1)));
        Assert.Equal("3990189d228bc922e54ea6029d894beb25e5efffc402bbf7b926a9f3b8c6a725", Convert.ToHexStringLower(KlapVersion.V2.Handshake1(local, remote, a2)));
        Assert.Equal("1dbd5ce56e48cff3d8ea34955f01dd394bbea982ca2f78bf3db309aa6d74994b", Convert.ToHexStringLower(KlapVersion.V1.Handshake2(local, remote, a1)));
        Assert.Equal("4fdaacf0f466e6e5ddffaff52e0cbc86e706d5c7b2933eb461d3f4ad6aee14ce", Convert.ToHexStringLower(KlapVersion.V2.Handshake2(local, remote, a2)));

        var (payload, seq) = new KlapSession(local, remote, a2).Encrypt("""{"system":{"get_sysinfo":{}}}"""u8.ToArray());
        Assert.Equal(-1233550575, seq);
        Assert.Equal("8af07b7197c88995f2373f780faa4ed6bbc8ec83d3107be6c1df133ac6905be7d75613de7f232d567e9e46495e324675dfd521ef68c6c19adb36988dba9183ab",
            Convert.ToHexStringLower(payload));
    }

    /// <summary>The device side of KLAP v2, keyed on one account.</summary>
    private sealed class KlapDevice(string user, string pass) : HttpMessageHandler
    {
        private readonly byte[] remote = Enumerable.Range(100, 16).Select(i => (byte)i).ToArray();
        private readonly byte[] auth = KlapVersion.V2.AuthHash(user, pass);
        private byte[] local = [];
        private KlapSession? session;
        public int Handshakes;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = await request.Content!.ReadAsByteArrayAsync(ct);
            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("handshake1"))
            {
                Handshakes++;
                local = body;
                var r = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([.. remote, .. KlapVersion.V2.Handshake1(local, remote, auth)]) };
                r.Headers.TryAddWithoutValidation("Set-Cookie", "TP_SESSIONID=ABC123;TIMEOUT=86400");
                return r;
            }
            if (!request.Headers.TryGetValues("Cookie", out var c) || !c.Single().Contains("TP_SESSIONID=ABC123"))
                return new HttpResponseMessage(HttpStatusCode.Forbidden);
            if (path.EndsWith("handshake2"))
            {
                if (!body.SequenceEqual(KlapVersion.V2.Handshake2(local, remote, auth))) return new HttpResponseMessage(HttpStatusCode.Forbidden);
                session = new KlapSession(local, remote, auth);
                return new HttpResponseMessage(HttpStatusCode.OK);
            }
            var seq = int.Parse(request.RequestUri.Query.Split('=')[1]);
            var json = session!.Decrypt(body, seq);
            Assert.Contains("get_sysinfo", json);
            var (answer, _) = session.Encrypt(System.Text.Encoding.UTF8.GetBytes(SysInfo));
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(answer) };
        }
    }

    [Fact]
    public async Task KlapTalksToAStripOnTheAccount()
    {
        var device = new KlapDevice("me@example.com", "secret");
        using var klap = new KasaKlapTransport("10.0.0.5", "me@example.com", "secret", device);

        var strip = KasaWire.ParseSysInfo(await klap.SendAsync(KasaWire.SysInfo, CancellationToken.None));
        Assert.Equal("HS300(US)", strip.Model);
        await klap.SendAsync(KasaWire.SysInfo, CancellationToken.None);
        Assert.Equal(1, device.Handshakes);
    }

    [Fact]
    public async Task KlapWithTheWrongAccountSaysSo()
    {
        using var klap = new KasaKlapTransport("10.0.0.5", "me@example.com", "wrong", new KlapDevice("me@example.com", "secret"));
        var ex = await Assert.ThrowsAsync<KasaException>(() => klap.SendAsync(KasaWire.SysInfo, CancellationToken.None));
        Assert.Contains("credentials", ex.Message);
    }
}
