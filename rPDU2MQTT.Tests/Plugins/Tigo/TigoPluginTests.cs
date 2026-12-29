using System.Net;
using System.Net.Sockets;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Plugin.Tigo;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Tigo;

/// <summary>Tigo TAP protocol, bus state and plugin end to end.</summary>
public class TigoPluginTests
{
    private static readonly DateTime T0 = new(2026, 10, 1, 12, 0, 0, DateTimeKind.Utc);
    private const ushort Gw = 0x1209;

    [Fact]
    public void TheCrcMatchesOpenTapToX()
        // Regression vector from openTAPtoX.
        => Assert.Equal(0x1A06, TAPFrames.Crc(Convert.FromHexString("00000014372492661235")));

    [Fact]
    public void AFrameSurvivesTheRoundTrip_WithEveryEscapedByteInIt()
    {
        byte[] payload = [0x7E, 0x24, 0x23, 0x25, 0xA4, 0xA3, 0xA5, 0x00, 0x08, 0x07];
        var wire = TAPFrames.Encode(Gw, TAPFrames.PollResponse, payload, fromTap: true);
        Assert.Equal([0x00, 0xFF, 0xFF, 0x7E, 0x07], wire[..5]);
        Assert.Equal([0x7E, 0x08], wire[^2..]);
        // No unescaped 0x7E between the markers.
        var inner = wire[5..^2];
        for (var i = 0; i < inner.Length; i++)
            if (inner[i] == 0x7E) { Assert.InRange(inner[i + 1], 0, 6); i++; }

        var frame = Assert.Single(new TAPFramer().Push(wire));
        Assert.True(frame.FromTap);
        Assert.Equal(Gw, frame.GatewayId);
        Assert.Equal(TAPFrames.PollResponse, frame.Type);
        Assert.Equal(payload, frame.Payload);
    }

    [Fact]
    public void TheFramer_JoinsSplitReads_DropsAHalfFrameAndRejectsABadCrc()
    {
        var a = TAPFrames.Encode(Gw, TAPFrames.Poll, TAPPackets.PollPayload(0x1234));
        var b = TAPFrames.Encode(Gw, TAPFrames.PollResponse, [0xFF, 0xFF, 0x01, 0x00, 0x05], fromTap: true);
        var bad = TAPFrames.Encode(Gw, TAPFrames.Poll, TAPPackets.PollPayload(1));
        bad[^4] ^= 0x01;   // corrupt the CRC

        var framer = new TAPFramer();
        var stream = a[7..].Concat(a).Concat(bad).Concat(b).ToArray();   // joined mid-frame, then three frames
        var got = new List<TAPFrame>();
        foreach (var chunk in stream.Chunk(3)) got.AddRange(framer.Push(chunk));

        Assert.Equal([TAPFrames.Poll, TAPFrames.PollResponse], got.Select(f => f.Type));
        Assert.True(framer.Rejected >= 1);
    }

    /// <summary>A 0x31 power report from raw counts.</summary>
    private static byte[] PowerData(int vin, int vout, int duty, int iin, int temp, int rssi = 180, int slot = 7) =>
    [
        (byte)(vin >> 4), (byte)(((vin & 0xF) << 4) | (vout >> 8)), (byte)vout, (byte)duty,
        (byte)(iin >> 4), (byte)(((iin & 0xF) << 4) | (temp >> 8)), (byte)temp,
        0, 0, 0, (byte)(slot >> 8), (byte)slot, (byte)rssi,
    ];

    [Fact]
    public void APowerReportDecodes_InputPowerFromInputVoltsAndAmps()
    {
        // 38.2 V in, 40.1 V out, 8.12 A in (1450 counts × 0.0056), 41.7 °C.
        var r = TAPPackets.Power(PowerData(764, 401, 128, 1450, 417))!;
        Assert.Equal(38.2, r.VoltsIn, 3);
        Assert.Equal(40.1, r.VoltsOut, 3);
        Assert.Equal(8.12, r.AmpsIn, 3);
        Assert.Equal(41.7, r.TemperatureC, 3);
        Assert.Equal(38.2 * 8.12, r.Watts, 2);
        Assert.Equal(180, r.Rssi);
        Assert.Null(TAPPackets.Power(new byte[12]));
    }

    [Fact]
    public void AnAnswerIsReadOnlyWhenItsPacketsAddUp()
    {
        var packet = Packet(0x31, 5, PowerData(700, 700, 100, 1000, 300));
        Assert.Single(TAPPackets.Split(packet)!);
        Assert.Null(TAPPackets.Split([.. packet, 0x31, 0x00]));   // torn tail
    }

    private static byte[] Packet(byte type, ushort node, byte[] data) =>
        [type, (byte)(node >> 8), (byte)node, 0x00, 0x05, 0x01, (byte)data.Length, .. data];

    private static byte[] NodeTable(ushort start, params (string Serial, ushort Node)[] entries)
    {
        var d = new List<byte> { (byte)(start >> 8), (byte)start, (byte)(entries.Length >> 8), (byte)entries.Length };
        foreach (var (serial, node) in entries) { d.AddRange(Convert.FromHexString(serial)); d.Add((byte)(node >> 8)); d.Add((byte)node); }
        return [.. d];
    }

    /// <summary>A 0x0149 answer with only the counter, then the packets.</summary>
    private static byte[] Answer(ushort echoed, params byte[][] packets)
        => [0x00, 0x0F, (byte)(echoed >> 8), (byte)echoed, 0x00, 0x10, .. packets.SelectMany(p => p)];

    private static TAPFrame FromTap(ushort type, byte[] payload) => new(true, Gw, type, payload);

    [Fact]
    public void Listening_NamesEachOptimizerBySerial_EvenWhenItReportedBeforeTheTableArrived()
    {
        var bus = new TigoBus(TigoMode.Listen, startedUtc: T0);
        bus.OnFrame(new TAPFrame(false, Gw, TAPFrames.Poll, TAPPackets.PollPayload(0x10)), T0);   // the CCA polling
        bus.OnFrame(FromTap(TAPFrames.PollResponse, Answer(0x10, Packet(0x31, 5, PowerData(764, 401, 128, 1450, 417)))), T0);
        Assert.Equal(TigoBus.Unnamed(Gw, 5), Assert.Single(bus.Optimizers).Serial);

        bus.OnFrame(FromTap(TAPFrames.PollResponse, Answer(0x11, Packet(0x27, 0, NodeTable(0, ("04C05B4000ABCDEF", 5), ("04C05B4000ABCD00", 6))))), T0);
        var named = Assert.Single(bus.Optimizers);
        Assert.Equal("04C05B4000ABCDEF", named.Serial);
        Assert.Equal(38.2 * 8.12, named.Report.Watts, 2);
        Assert.Equal(Gw, bus.GatewayId);
        Assert.Null(bus.NextTransmit(T0.AddMinutes(1), TimeSpan.FromSeconds(1)));
    }

    [Fact]
    public void Listening_IgnoresEnumerationFrames_WhenLearningTheGatewayId()
    {
        var bus = new TigoBus(TigoMode.Listen, startedUtc: T0);
        bus.OnFrame(new TAPFrame(false, 0, 0x0014, [0x37]), T0);   // the CCA enumerating gateways
        bus.OnFrame(new TAPFrame(true, 0, 0x0015, []), T0);
        bus.OnFrame(FromTap(TAPFrames.PollResponse, Answer(0x10, Packet(0x31, 5, PowerData(764, 401, 128, 1450, 417)))), T0);
        Assert.Equal(Gw, bus.GatewayId);
        Assert.Single(bus.Optimizers);
        Assert.NotNull(bus.LastAnswerUtc);
    }

    [Fact]
    public void Polling_ListensFirst_ReadsTheNodeTable_ThenPollsAndFollowsTheTapsCursor()
    {
        var bus = new TigoBus(TigoMode.Poll, gatewayId: Gw, startedUtc: T0);
        Assert.Null(bus.NextTransmit(T0.AddSeconds(1), TimeSpan.FromSeconds(1)));

        var t = T0 + TigoBus.ListenFirst;
        var first = Assert.Single(new TAPFramer().Push(bus.NextTransmit(t, TimeSpan.FromSeconds(1))!));
        Assert.Equal(TAPFrames.Command, first.Type);
        Assert.Equal(0x0026, TAPPackets.Command(first.Payload)!.Value.Subcommand);

        // Node table (0x0B10, sub-command 0x27): one page, then an empty one.
        var dsn = TAPPackets.Command(first.Payload)!.Value.Dsn;
        bus.OnFrame(FromTap(TAPFrames.CommandResponse, [0x00, 0x05, 0x00, 0x27, dsn, .. NodeTable(0, ("04C05B4000ABCDEF", 5))]), t);
        var page2 = Assert.Single(new TAPFramer().Push(bus.NextTransmit(t, TimeSpan.FromSeconds(1))!));
        Assert.Equal(TAPFrames.Command, page2.Type);
        bus.OnFrame(FromTap(TAPFrames.CommandResponse, [0x00, 0x05, 0x00, 0x27, 2, .. NodeTable(1)]), t);

        // Receive queue: two packets at 0x0040, so the next poll asks for 0x0042.
        var poll = Assert.Single(new TAPFramer().Push(bus.NextTransmit(t, TimeSpan.FromSeconds(1))!));
        Assert.Equal(TAPFrames.Poll, poll.Type);
        Assert.Equal(TAPPackets.PollPayload(0), poll.Payload);
        bus.OnFrame(FromTap(TAPFrames.PollResponse, Answer(0x0040,
            Packet(0x31, 5, PowerData(764, 401, 128, 1450, 417)), Packet(0x18, 5, new byte[3]))), t);
        Assert.Equal("04C05B4000ABCDEF", Assert.Single(bus.Optimizers).Serial);

        var next = Assert.Single(new TAPFramer().Push(bus.NextTransmit(t.AddSeconds(1), TimeSpan.FromSeconds(1))!));
        Assert.Equal(TAPPackets.PollPayload(0x0042), next.Payload);

        // No answer: times out, is counted, then polled again.
        Assert.Null(bus.NextTransmit(t.AddSeconds(1.5), TimeSpan.FromSeconds(1)));
        Assert.NotNull(bus.NextTransmit(t.AddSeconds(3), TimeSpan.FromSeconds(1)));
        Assert.Equal(1, bus.Unanswered);
    }

    [Fact]
    public void Polling_StandsDown_WhenItHearsAnotherController()
    {
        var bus = new TigoBus(TigoMode.Poll, gatewayId: Gw, startedUtc: T0);
        bus.OnFrame(new TAPFrame(false, Gw, TAPFrames.Poll, TAPPackets.PollPayload(0x99)), T0.AddSeconds(2));
        Assert.True(bus.OtherController);
        Assert.Null(bus.NextTransmit(T0.AddSeconds(20), TimeSpan.FromSeconds(1)));
    }

    [Fact]
    public void Polling_TakesOver_WhereTheOtherControllerStopped()
    {
        var bus = new TigoBus(TigoMode.Poll, gatewayId: Gw, startedUtc: T0);
        bus.OnFrame(new TAPFrame(false, Gw, TAPFrames.Poll, TAPPackets.PollPayload(0x99)), T0.AddSeconds(2));
        bus.OnFrame(FromTap(TAPFrames.PollResponse, Answer(0x0099, Packet(0x31, 5, PowerData(764, 401, 128, 1450, 417)))), T0.AddSeconds(2));
        Assert.Null(bus.NextTransmit(T0.AddSeconds(20), TimeSpan.FromSeconds(1)));

        var t = T0.AddSeconds(2) + TigoBus.ControllerGone;
        var first = Assert.Single(new TAPFramer().Push(bus.NextTransmit(t, TimeSpan.FromSeconds(1))!));
        Assert.False(bus.OtherController);
        Assert.Equal(TAPFrames.Command, first.Type);   // the node table first
        bus.OnFrame(FromTap(TAPFrames.CommandResponse, [0x00, 0x05, 0x00, 0x27, TAPPackets.Command(first.Payload)!.Value.Dsn, .. NodeTable(0)]), t);
        var poll = Assert.Single(new TAPFramer().Push(bus.NextTransmit(t, TimeSpan.FromSeconds(1))!));
        Assert.Equal(TAPPackets.PollPayload(0x009A), poll.Payload);
    }

    /// <summary>A bus polling from packet 0x4000, and the time of its next poll.</summary>
    private static (TigoBus Bus, DateTime At) PollingFrom0x4000()
    {
        var bus = new TigoBus(TigoMode.Poll, gatewayId: Gw, startedUtc: T0);
        var t = T0 + TigoBus.ListenFirst;
        bus.NextTransmit(t, TimeSpan.FromSeconds(1));
        bus.OnFrame(FromTap(TAPFrames.CommandResponse, [0x00, 0x05, 0x00, 0x27, 1, .. NodeTable(0)]), t);
        bus.NextTransmit(t, TimeSpan.FromSeconds(1));
        bus.OnFrame(FromTap(TAPFrames.PollResponse, Answer(0x4000)), t);
        return (bus, t.AddSeconds(1));
    }

    [Fact]
    public void Polling_FollowsTheTap_AfterItsPacketCounterRestarts()
    {
        var (bus, t) = PollingFrom0x4000();
        var report = Packet(0x31, 5, PowerData(764, 401, 128, 1450, 417));
        for (var i = 1; i <= TigoBus.ResyncAfter; i++, t = t.AddSeconds(1))
        {
            Assert.Equal(TAPPackets.PollPayload(0x4000), Assert.Single(new TAPFramer().Push(bus.NextTransmit(t, TimeSpan.FromSeconds(1))!)).Payload);
            bus.OnFrame(FromTap(TAPFrames.PollResponse, Answer(0x0010, report)), t);
            Assert.Equal(i == TigoBus.ResyncAfter ? 1 : 0, bus.PowerReports);
        }
        Assert.Equal(TAPPackets.PollPayload(0x0011), Assert.Single(new TAPFramer().Push(bus.NextTransmit(t, TimeSpan.FromSeconds(1))!)).Payload);
    }

    [Fact]
    public void Polling_StandsDown_WhenAControllerReturnsBetweenItsOwnPolls()
    {
        var (bus, t) = PollingFrom0x4000();
        var own = Assert.Single(new TAPFramer().Push(bus.NextTransmit(t, TimeSpan.FromSeconds(1))!));
        bus.OnFrame(own, t);   // echoed by the gateway
        Assert.False(bus.OtherController);
        bus.OnFrame(new TAPFrame(false, Gw, TAPFrames.Poll, TAPPackets.PollPayload(0x4000)), t.AddMilliseconds(100));
        Assert.True(bus.OtherController);
        Assert.Null(bus.NextTransmit(t.AddSeconds(2), TimeSpan.FromSeconds(1)));
    }

    [Fact]
    public void Polling_WithoutAGatewayId_ProbesForTheTap()
    {
        var bus = new TigoBus(TigoMode.Poll, startedUtc: T0);
        var t = T0 + TigoBus.ListenFirst;
        var probe = Assert.Single(new TAPFramer().Push(bus.NextTransmit(t, TimeSpan.FromSeconds(1))!));
        Assert.Equal(TAPFrames.Probe, probe.Type);
        Assert.Equal(TigoBus.ProbeIds[0], probe.GatewayId);

        // No answer on the first id: the next poll interval tries the second.
        Assert.Null(bus.NextTransmit(t.AddSeconds(0.9), TimeSpan.FromSeconds(1)));
        var second = Assert.Single(new TAPFramer().Push(bus.NextTransmit(t.AddSeconds(1), TimeSpan.FromSeconds(1))!));
        Assert.Equal(TigoBus.ProbeIds[1], second.GatewayId);
        bus.OnFrame(new TAPFrame(true, TigoBus.ProbeIds[1], TAPFrames.ProbeResponse, []), t.AddSeconds(1.1));
        Assert.Equal(TigoBus.ProbeIds[1], bus.GatewayId);

        var next = Assert.Single(new TAPFramer().Push(bus.NextTransmit(t.AddSeconds(1.2), TimeSpan.FromSeconds(1))!));
        Assert.Equal(TigoBus.ProbeIds[1], next.GatewayId);
        Assert.NotEqual(TAPFrames.Probe, next.Type);
    }

    [Fact]
    public void Polling_UsesTheGatewayIdLearnedBeforeARestart()
    {
        var bus = new TigoBus(TigoMode.Poll, startedUtc: T0);
        bus.Restore([], [], Gw);
        var first = Assert.Single(new TAPFramer().Push(bus.NextTransmit(T0 + TigoBus.ListenFirst, TimeSpan.FromSeconds(1))!));
        Assert.Equal(Gw, first.GatewayId);
        Assert.Equal(TAPFrames.Command, first.Type);
    }

    /// <summary>Status, Test, Optimizers and the page agree on the bus state.</summary>
    private static void AllSay(TigoPlugin plugin, Config cfg, (bool Ok, string Detail) test, string summary)
    {
        var snapshot = System.Text.Json.JsonSerializer.SerializeToElement(plugin.Snapshot(DateTime.UtcNow));
        Assert.Contains(summary, plugin.Status(cfg).Summary);
        Assert.Contains(summary, plugin.Status(cfg).Detail);
        Assert.Contains(summary, test.Detail);
        Assert.Contains(summary, snapshot.GetProperty("message").GetString());
        Assert.Equal(summary, snapshot.GetProperty("connections")[0].GetProperty("state").GetProperty("summary").GetString());
    }

    [Theory]
    [InlineData("04C05B4000DFA5A5", true)]
    [InlineData("4-DFA5A5Y", true)]
    [InlineData("4-dfa5a5y", true)]
    [InlineData("3-DFA5A5Y", false)]
    [InlineData("4-DFA5A6Y", false)]
    public void AnOptimizer_IsFoundByItsSerial_OrItsLabel(string configured, bool same)
        => Assert.Equal(same, TigoPlugin.SameOptimizer(configured, "04C05B4000DFA5A5"));

    [Fact]
    public async Task ThePlugin_ReadsAGateway_AndSuppliesBoundNodes()
    {
        using var gateway = new TcpListener(IPAddress.Loopback, 0);
        gateway.Start();
        var port = ((IPEndPoint)gateway.LocalEndpoint).Port;

        var cfg = new Config();
        cfg.Plugins["tigo"] = new Dictionary<string, object?>
        {
            ["Enabled"] = true,
            ["Connections"] = new List<object?> { new Dictionary<string, object?> { ["Id"] = "roof", ["Host"] = "127.0.0.1", ["Port"] = port } },
        };
        var plugin = new TigoPlugin();
        Assert.True(plugin.Enabled(cfg));
        Assert.Null(plugin.Misconfigured(cfg));

        var source = new EnergyFlowSource { Type = "tigo", Metric = "realpower", Settings = new() { ["Optimizer"] = "04C05B4000ABCDEF" } };
        var volts = new EnergyFlowSource { Type = "tigo", Metric = "voltage", Settings = new() { ["Optimizer"] = "04C05B4000ABCDEF" } };
        await plugin.ReconcileAsync(cfg, [new SourceBinding("panel_a1", "realpower", source), new SourceBinding("panel_a1", "voltage", volts)], default);

        using var accepted = await gateway.AcceptTcpClientAsync().WaitAsync(TimeSpan.FromSeconds(10));
        var connecting = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < connecting && plugin.Status(cfg).Summary == "Not connected") await Task.Delay(20);
        Assert.False((await plugin.ProbeAsync(cfg, default)).Ok);   // reachable, but the TAP has not answered
        AllSay(plugin, cfg, await plugin.ProbeAsync(cfg, default), "Waiting for data");
        var wire = accepted.GetStream();
        await wire.WriteAsync(TAPFrames.Encode(Gw, TAPFrames.PollResponse,
            Answer(1, Packet(0x27, 0, NodeTable(0, ("04C05B4000ABCDEF", 5))), Packet(0x31, 5, PowerData(764, 401, 128, 1450, 417))), fromTap: true));

        var deadline = DateTime.UtcNow.AddSeconds(10);
        double watts = 0;
        while (DateTime.UtcNow < deadline && !plugin.TryGetValue("panel_a1", "realpower", out watts)) await Task.Delay(50);
        Assert.Equal(38.2 * 8.12, watts, 2);
        Assert.True(plugin.TryGetValue("panel_a1", "voltage", out var v));
        Assert.Equal(38.2, v, 3);
        Assert.False(plugin.TryGetValue("panel_a2", "realpower", out _));

        var found = Assert.Single(await plugin.DiscoverAsync(cfg, null, default));
        Assert.Equal("04C05B4000ABCDEF", found.Key);
        Assert.Equal(HealthLevel.Good, plugin.Status(cfg).Level);
        Assert.True((await plugin.ProbeAsync(cfg, default)).Ok);
        AllSay(plugin, cfg, await plugin.ProbeAsync(cfg, default), "TAP answering");

        ((Dictionary<string, object?>)cfg.Plugins["tigo"]!)["Enabled"] = false;
        await plugin.ReconcileAsync(cfg, [], default);
        Assert.Equal(HealthLevel.Off, plugin.Status(cfg).Level);
    }

    private sealed class MemoryStore : IPluginStore
    {
        public readonly Dictionary<string, Dictionary<string, string>> Hashes = new();
        public IReadOnlyDictionary<string, string> Read(string name) => Hashes.TryGetValue(name, out var h) ? h : new();
        public void Write(string name, IReadOnlyDictionary<string, string> fields)
        {
            if (!Hashes.TryGetValue(name, out var h)) Hashes[name] = h = new();
            foreach (var (k, v) in fields) h[k] = v;
        }
    }

    [Fact]
    public async Task NamesAndReadings_SurviveARestart()
    {
        using var gateway = new TcpListener(IPAddress.Loopback, 0);
        gateway.Start();
        var cfg = new Config();
        cfg.Plugins["tigo"] = new Dictionary<string, object?>
        {
            ["Enabled"] = true,
            ["Connections"] = new List<object?> { new Dictionary<string, object?> { ["Id"] = "roof", ["Host"] = "127.0.0.1", ["Port"] = ((IPEndPoint)gateway.LocalEndpoint).Port } },
        };
        var store = new MemoryStore();
        var first = new TigoPlugin();
        first.UseStore(store);
        await first.ReconcileAsync(cfg, [], default);
        using (var accepted = await gateway.AcceptTcpClientAsync().WaitAsync(TimeSpan.FromSeconds(10)))
        {
            await accepted.GetStream().WriteAsync(TAPFrames.Encode(Gw, TAPFrames.PollResponse,
                Answer(1, Packet(0x27, 0, NodeTable(0, ("04C05B4000ABCDEF", 5))), Packet(0x31, 5, PowerData(764, 401, 128, 1450, 417))), fromTap: true));
            var deadline = DateTime.UtcNow.AddSeconds(10);
            while (DateTime.UtcNow < deadline && !System.Text.Json.JsonSerializer.Serialize(first.Snapshot(DateTime.UtcNow)).Contains("04C05B4000ABCDEF"))
                await Task.Delay(50);
            first.Save();
        }
        await first.ReconcileAsync(new Config(), [], default);

        var second = new TigoPlugin();
        second.UseStore(store);
        var source = new EnergyFlowSource { Type = "tigo", Metric = "realpower", Settings = new() { ["Optimizer"] = "04C05B4000ABCDEF" } };
        await second.ReconcileAsync(cfg, [new SourceBinding("panel_a1", "realpower", source)], default);
        var json = System.Text.Json.JsonSerializer.Serialize(second.Snapshot(DateTime.UtcNow));
        Assert.Contains("04C05B4000ABCDEF", json);
        Assert.Contains("\"named\":true", json);
        Assert.Equal("1209", store.Read("gateway:roof")["id"]);
        await second.ReconcileAsync(new Config(), [], default);
    }

    [Fact]
    public void AnOldUnnamedReading_DoesNotReplaceANewerNamedOne()
    {
        var report = TAPPackets.Power(PowerData(764, 401, 128, 1450, 417))!;
        var bus = new TigoBus(TigoMode.Poll, startedUtc: T0);
        bus.Restore([(Gw, 5, "04C05B4000ABCDEF")],
        [
            new OptimizerReading("04C05B4000ABCDEF", Gw, 5, report, T0, 9),
            new OptimizerReading(TigoBus.Unnamed(Gw, 5), Gw, 5, report, T0.AddDays(-60), 1),
        ]);
        Assert.Equal(T0, Assert.Single(bus.Optimizers).AtUtc);
    }

    [Theory]
    [InlineData(12, true)]
    [InlineData(20, false)]
    public async Task ASilentOptimizer_ReadsZeroOvernight_AndNothingAfterThat(int hours, bool zero)
    {
        using var gateway = new TcpListener(IPAddress.Loopback, 0);
        gateway.Start();
        var cfg = new Config();
        cfg.Plugins["tigo"] = new Dictionary<string, object?>
        {
            ["Enabled"] = true,
            ["Connections"] = new List<object?> { new Dictionary<string, object?> { ["Id"] = "roof", ["Host"] = "127.0.0.1", ["Port"] = ((IPEndPoint)gateway.LocalEndpoint).Port } },
        };
        var reading = new OptimizerReading("04C05B4000ABCDEF", Gw, 5, TAPPackets.Power(PowerData(764, 401, 128, 1450, 417))!, DateTime.UtcNow.AddHours(-hours), 1);
        var store = new MemoryStore();
        store.Write("readings:roof", new Dictionary<string, string> { [reading.Serial] = System.Text.Json.JsonSerializer.Serialize(reading) });
        var plugin = new TigoPlugin();
        plugin.UseStore(store);
        var source = new EnergyFlowSource { Type = "tigo", Metric = "realpower", Settings = new() { ["Optimizer"] = reading.Serial } };
        await plugin.ReconcileAsync(cfg, [new SourceBinding("panel_a1", "realpower", source)], default);

        using var accepted = await gateway.AcceptTcpClientAsync().WaitAsync(TimeSpan.FromSeconds(10));
        await accepted.GetStream().WriteAsync(TAPFrames.Encode(Gw, TAPFrames.PollResponse, Answer(1), fromTap: true));
        var expected = zero ? "TAP answering · 0/1 reporting" : "No optimizers reporting";
        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < deadline && plugin.Status(cfg).Summary != expected) await Task.Delay(20);
        Assert.Equal(expected, plugin.Status(cfg).Summary);
        Assert.Equal(zero ? HealthLevel.Good : HealthLevel.Warn, plugin.Status(cfg).Level);
        Assert.Equal(zero, plugin.TryGetValue("panel_a1", "realpower", out var watts));
        Assert.Equal(0, watts);
        await plugin.ReconcileAsync(new Config(), [], default);
    }

    [Fact]
    public async Task AModeChange_AppliesWithoutARestart()
    {
        Config WithMode(string mode)
        {
            var c = new Config();
            c.Plugins["tigo"] = System.Text.Json.JsonSerializer.SerializeToElement(new { Enabled = true, Connections = new[] { new { Id = "roof", Host = "127.0.0.1", Port = 1, Mode = mode } } });
            return c;
        }
        var plugin = new TigoPlugin();
        Assert.IsAssignableFrom<ILivePluginSettings>(plugin);
        var running = WithMode("Poll");
        await plugin.ReconcileAsync(running, [], default);
        Assert.Contains("\"mode\":\"poll\"", System.Text.Json.JsonSerializer.Serialize(plugin.Snapshot(DateTime.UtcNow)));

        running.Plugins = rPDU2MQTT.Services.Gui.ConfigApply.WithPluginSections(running.Plugins, WithMode("Listen").Plugins, [plugin.Id]);
        await plugin.ReconcileAsync(running, [], default);
        Assert.Contains("\"mode\":\"listen\"", System.Text.Json.JsonSerializer.Serialize(plugin.Snapshot(DateTime.UtcNow)));
        await plugin.ReconcileAsync(new Config(), [], default);
    }

    private sealed class Owner : ISingleOwnerLease
    {
        public async Task<bool> RunIfOwnerAsync(string key, Func<CancellationToken, Task> work, CancellationToken ct) { await work(ct); return true; }
    }

    [Fact]
    public async Task ASilentGateway_StaysConnected_AndIsReportedAsSilent()
    {
        using var gateway = new TcpListener(IPAddress.Loopback, 0);
        gateway.Start();
        var runner = new TigoConnectionRunner(new TigoConnection { Id = "roof", Host = "127.0.0.1", Port = ((IPEndPoint)gateway.LocalEndpoint).Port });
        runner.Start(new Owner());
        using var accepted = await gateway.AcceptTcpClientAsync().WaitAsync(TimeSpan.FromSeconds(10));

        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < deadline && !runner.Connected) await Task.Delay(20);
        Assert.True(runner.Connected);
        Assert.Null(runner.SilentSeconds(DateTime.UtcNow));
        Assert.NotNull(runner.SilentSeconds(DateTime.UtcNow.AddMinutes(2)));

        await accepted.GetStream().WriteAsync(new byte[] { 0x7E, 0x07 });
        deadline = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < deadline && runner.BytesReceived == 0) await Task.Delay(20);
        Assert.Equal(2, runner.BytesReceived);
        Assert.True(runner.Connected);
        await runner.StopAsync();
    }

    private sealed class LeaderLater : ISingleOwnerLease
    {
        public volatile bool Leader;
        public async Task<bool> RunIfOwnerAsync(string key, Func<CancellationToken, Task> work, CancellationToken ct)
        {
            if (!Leader) return false;
            await work(ct);
            return true;
        }
    }

    [Fact]
    public async Task AStandbyThatBecomesLeader_IsNotStandbyWhileItReads()
    {
        using var gateway = new TcpListener(IPAddress.Loopback, 0);
        gateway.Start();
        var lease = new LeaderLater();
        var runner = new TigoConnectionRunner(new TigoConnection { Id = "roof", Host = "127.0.0.1", Port = ((IPEndPoint)gateway.LocalEndpoint).Port });
        runner.Start(lease);

        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < deadline && !runner.Standby) await Task.Delay(20);
        Assert.True(runner.Standby);

        lease.Leader = true;
        using var accepted = await gateway.AcceptTcpClientAsync().WaitAsync(TimeSpan.FromSeconds(10));
        deadline = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < deadline && !runner.Connected) await Task.Delay(20);
        Assert.True(runner.Connected);
        Assert.False(runner.Standby);
        await runner.StopAsync();
    }

    private sealed class SomeoneElse : ISingleOwnerLease
    {
        public int Asked;
        public Task<bool> RunIfOwnerAsync(string key, Func<CancellationToken, Task> work, CancellationToken ct) { Asked++; return Task.FromResult(false); }
    }

    [Fact]
    public async Task AGatewayOwnedByAnotherProcess_IsNotOpenedHere()
    {
        using var gateway = new TcpListener(IPAddress.Loopback, 0);
        gateway.Start();
        var cfg = new Config();
        cfg.Plugins["tigo"] = new Dictionary<string, object?>
        {
            ["Enabled"] = "true",
            ["Connections"] = new List<object?> { new Dictionary<string, object?> { ["Id"] = "roof", ["Host"] = "127.0.0.1", ["Port"] = ((IPEndPoint)gateway.LocalEndpoint).Port.ToString(), ["Mode"] = "Poll" } },
        };
        var lease = new SomeoneElse();
        var plugin = new TigoPlugin();
        plugin.UseLease(lease);
        await plugin.ReconcileAsync(cfg, [], default);

        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < deadline && plugin.Status(cfg).Summary != "Standby") await Task.Delay(50);
        Assert.Equal("Standby", plugin.Status(cfg).Summary);
        Assert.True(lease.Asked > 0);
        Assert.False(gateway.Pending());

        ((Dictionary<string, object?>)cfg.Plugins["tigo"]!)["Enabled"] = "false";
        await plugin.ReconcileAsync(cfg, [], default);
    }

    [Fact]
    public void TheBridgeShipsThePlugin_AndTheLoaderFindsIt()
    {
        var bridge = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "rPDU2MQTT", "bin"));
        var built = Directory.Exists(bridge)
            ? Directory.EnumerateFiles(bridge, "rPDU2MQTT.Plugin.Tigo.dll", SearchOption.AllDirectories).FirstOrDefault(f => f.Contains(Path.Combine("bundled-plugins", "tigo")))
            : null;
        Assert.True(built is not null, "the bridge's build did not copy the Tigo plugin into bundled-plugins/tigo/");
        var loaded = rPDU2MQTT.Plugins.PluginLoader.Load(Path.GetDirectoryName(built));
        Assert.Contains(loaded.SelectMany(p => p.Integrations), i => i.Id == "tigo");
    }
}

/// <summary>The settings schema generated from the settings class.</summary>
public class TigoSettingsSchemaTests
{
    [Fact]
    public void TheSettingsPage_HasConnections_WithAModePicker_AndNoComputedFields()
    {
        var plugin = new rPDU2MQTT.Plugin.Tigo.TigoPlugin();
        var schema = rPDU2MQTT.Services.Gui.ConfigSchema.Build([(plugin.Id, plugin.DisplayName, plugin.ConfigType, "Sources")]);
        var section = Assert.Single(schema, n => n.Key == "tigo");
        var connections = Assert.Single(section.Properties!, p => p.Key == "Connections");
        Assert.Equal("list", connections.Type);
        var fields = connections.ValueSchema!.Properties!;
        var mode = Assert.Single(fields, p => p.Key == "Mode");
        Assert.Equal(["Listen", "Poll"], mode.EnumValues!);
        Assert.DoesNotContain(fields, p => p.Key is "Kind" or "Gateway");
        Assert.Contains(fields, p => p.Key == "Host");
    }

    [Fact]
    public void ShipsItsPages()
    {
        var plugin = new TigoPlugin();
        Assert.Equal(["solar-array", "panel-types"], plugin.Pages.Select(p => p.Id));
        Assert.Contains("return mount;", plugin.PageAsset("solar-array.js"));
        Assert.Contains("return mount;", plugin.PageAsset("panel-types.js"));
        Assert.Contains(".sa-panel", plugin.PageAsset("solar-array.css"));
        Assert.Null(plugin.PageAsset("../solar-array.js"));
    }
}
