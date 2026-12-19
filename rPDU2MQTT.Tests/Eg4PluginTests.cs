using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Plugin.Eg4;
using Xunit;

namespace rPDU2MQTT.Tests;

public class Eg4PluginTests
{
    private static readonly DateTime Now = new(2026, 12, 19, 16, 0, 0, DateTimeKind.Utc);

    private sealed class FakeInverter(Dictionary<int, ushort> registers) : IEg4Transport
    {
        public readonly List<(int Start, int Count)> Reads = [];
        public Exception? Fail;
        public DateTime Clock = TimeZoneInfo.ConvertTimeFromUtc(Now, EnergyPeriod.Resolve(new Config().EnergyFlow.Aggregation.PeriodTimeZone));

        public Task<ushort[]> ReadHoldingsAsync(int start, int count, CancellationToken ct)
        {
            if (Fail is not null) throw Fail;
            Assert.Equal((12, 3), (start, count));
            return Task.FromResult(new[]
            {
                (ushort)(Clock.Month << 8 | Clock.Year - 2000), (ushort)(Clock.Hour << 8 | Clock.Day), (ushort)(Clock.Second << 8 | Clock.Minute),
            });
        }

        public Task<ushort[]> ReadInputsAsync(int start, int count, CancellationToken ct)
        {
            if (Fail is not null) throw Fail;
            Reads.Add((start, count));
            return Task.FromResult(Enumerable.Range(start, count).Select(r => registers.GetValueOrDefault(r)).ToArray());
        }

        public void Dispose() { }
    }

    private static Eg4Settings Settings(params string[] ids) => new()
    {
        Enabled = true,
        Inverters = [.. ids.Select(id => new Eg4Inverter { Id = id, Host = $"{id}.local" })],
    };

    private static EnergyFlowSource Bind(string field, string metric = "realpower", string? direction = null, string accumulation = "lifetime")
    {
        var s = new EnergyFlowSource { Type = "eg4", Metric = metric, Accumulation = accumulation, Settings = { ["Field"] = field } };
        if (direction is not null) s.Direction = direction;
        return s;
    }

    private static (Eg4Plugin Plugin, FakeInverter Inverter) Plugin(Dictionary<int, ushort> registers, params (string Node, EnergyFlowSource Source)[] bindings)
    {
        var inverter = new FakeInverter(registers);
        var plugin = new Eg4Plugin(_ => inverter);
        plugin.Bind([.. bindings.Select(b => new SourceBinding(b.Node, b.Source.Metric, b.Source))]);
        return (plugin, inverter);
    }

    private static readonly Dictionary<int, ushort> Sample = new()
    {
        [1] = 3805, [4] = 532, [5] = 0x6449, [7] = 2140, [8] = 1800, [9] = 0,
        [10] = 850, [11] = 0, [26] = 300, [27] = 0, [28] = 184,
        [40] = 0x5678, [41] = 0x0001, [170] = 1200, [232] = 15,
    };

    [Fact]
    public void ReadRequest_IsStandardModbusRtu()
    {
        Assert.Equal(Convert.FromHexString("01040000000131CA"), Eg4Wire.RtuReadInputs(1, 0, 1));
    }

    [Fact]
    public void RtuReply_IsParsedBigEndian_AndChecked()
    {
        byte[] body = [0x01, 0x04, 0x04, 0x08, 0x5C, 0x00, 0x2A];
        var crc = Eg4Wire.Crc16(body);
        byte[] frame = [.. body, (byte)crc, (byte)(crc >> 8)];
        Assert.Equal(frame.Length, Eg4Wire.RtuFrameLength(frame, 1));
        Assert.Equal(new ushort[] { 2140, 42 }, Eg4Wire.ParseRtu(frame, 1, 2));

        frame[3] ^= 0xFF;
        Assert.Throws<Eg4Exception>(() => Eg4Wire.ParseRtu(frame, 1, 2));
    }

    [Fact]
    public void RtuException_IsReported()
    {
        byte[] body = [0x01, 0x84, 0x02];
        var crc = Eg4Wire.Crc16(body);
        byte[] frame = [.. body, (byte)crc, (byte)(crc >> 8)];
        Assert.Equal(5, Eg4Wire.RtuFrameLength(frame, 1));
        Assert.Contains("exception 2", Assert.Throws<Eg4Exception>(() => Eg4Wire.ParseRtu(frame, 1, 2)).Message);
    }

    [Fact]
    public void TcpReply_MatchesItsTransaction()
    {
        Assert.Equal(Convert.FromHexString("000700000006010400070003"), Eg4Wire.TcpReadInputs(7, 1, 7, 3));
        var reply = Convert.FromHexString("00070000000701040408" + "5C002A");
        Assert.Equal(reply.Length, Eg4Wire.TcpFrameLength(reply));
        Assert.Equal(new ushort[] { 2140, 42 }, Eg4Wire.ParseTcp(reply, 7, 2));
        Assert.Null(Eg4Wire.ParseTcp(reply, 8, 2));
    }

    [Fact]
    public void Reads_NeverCrossA40RegisterBlock()
    {
        Assert.Equal([(0, 12), (40, 2), (160, 11), (200, 33)], Eg4Fields.Blocks([7, 11, 40, 41, 170, 232, 0]));
    }

    [Fact]
    public async Task Fields_AreDecodedFromTheRegisterMap()
    {
        var (plugin, inverter) = Plugin(Sample,
            ("pv1", Bind("pv1_power")), ("pv", Bind("pv_power")), ("pvv", Bind("pv1_voltage", "voltage")),
            ("soc", Bind("battery_soc", "soc")), ("bat", Bind("battery_voltage", "voltage")),
            ("load", Bind("load_power")), ("total", Bind("pv1_energy_total", "energy")),
            ("today", Bind("pv1_energy_today", "energy", accumulation: "period")), ("smart", Bind("smart_load_power")));

        await plugin.PollAsync(Settings("flexboss"), Now, CancellationToken.None);

        Assert.True(plugin.TryGetValue("pv1", "realpower", Now, out var pv1)); Assert.Equal(2140, pv1);
        Assert.True(plugin.TryGetValue("pv", "realpower", Now, out var pv)); Assert.Equal(3940, pv);
        Assert.True(plugin.TryGetValue("pvv", "voltage", Now, out var pvv)); Assert.Equal(380.5, pvv, 3);
        Assert.True(plugin.TryGetValue("soc", "soc", Now, out var soc)); Assert.Equal(0x49, soc);
        Assert.True(plugin.TryGetValue("bat", "voltage", Now, out var bat)); Assert.Equal(53.2, bat, 3);
        Assert.True(plugin.TryGetValue("load", "realpower", Now, out var load)); Assert.Equal(1200, load);
        Assert.True(plugin.TryGetValue("total", "energy", Now, out var total)); Assert.Equal((0x10000 + 0x5678) / 10.0, total, 3);
        Assert.True(plugin.TryGetValue("today", FlowMetricKey.ForAccumulation("energy", "period"), Now, out var today)); Assert.Equal(18.4, today, 3);
        Assert.True(plugin.TryGetValue("smart", "realpower", Now, out var smart)); Assert.Equal(15, smart);
        Assert.All(inverter.Reads, r => Assert.Equal(r.Start / 40, (r.Start + r.Count - 1) / 40));
        Assert.Empty(plugin.Withheld);
    }

    [Fact]
    public async Task SignedBatteryAndGridPower_SplitIntoBothDirections()
    {
        var (plugin, _) = Plugin(Sample, ("battery", Bind("battery_power", direction: "split")), ("grid", Bind("grid_power", direction: "split")));

        await plugin.PollAsync(Settings("flexboss"), Now, CancellationToken.None);

        Assert.True(plugin.TryGetValue("battery", FlowMetricKey.For("realpower", "in"), Now, out var charging)); Assert.Equal(850, charging);
        Assert.True(plugin.TryGetValue("battery", "realpower", Now, out var discharging)); Assert.Equal(0, discharging);
        Assert.True(plugin.TryGetValue("grid", FlowMetricKey.For("realpower", "in"), Now, out var export)); Assert.Equal(300, export);
    }

    [Theory]
    [InlineData("pv1_power", "voltage", "lifetime", "is realpower")]
    [InlineData("pv1_energy_today", "energy", "lifetime", "set Accumulation to period")]
    [InlineData("pv1_energy_total", "energy", "period", "set Accumulation to lifetime")]
    [InlineData("nope", "realpower", "lifetime", "not an EG4 field")]
    public async Task AMismatchedBinding_IsWithheld_NotGuessed(string field, string metric, string accumulation, string why)
    {
        var (plugin, _) = Plugin(Sample, ("n", Bind(field, metric, accumulation: accumulation)));

        await plugin.PollAsync(Settings("flexboss"), Now, CancellationToken.None);

        Assert.Empty(plugin.ReportedKeys);
        Assert.Contains(why, Assert.Single(plugin.Withheld).Reason);
    }

    [Fact]
    public async Task SeveralInverters_NeedDevice()
    {
        var (plugin, _) = Plugin(Sample, ("n", Bind("pv1_power")));

        await plugin.PollAsync(Settings("a", "b"), Now, CancellationToken.None);

        Assert.Contains("Settings.Device", Assert.Single(plugin.Withheld).Reason);
    }

    [Fact]
    public async Task AFailedRead_WithholdsEveryBinding_AndReportsBad()
    {
        var (plugin, inverter) = Plugin(Sample, ("n", Bind("pv1_power")));
        inverter.Fail = new IOException("Connection refused");
        var cfg = new Config { Plugins = new() { ["eg4"] = PluginConfigBinder.ToNode(Settings("flexboss")) } };

        await plugin.ReconcileAsync(cfg, [new SourceBinding("n", "realpower", Bind("pv1_power"))], CancellationToken.None);

        Assert.Empty(plugin.ReportedKeys);
        Assert.Contains("Connection refused", Assert.Single(plugin.Withheld).Reason);
        Assert.Equal(HealthLevel.Bad, plugin.Status(cfg).Level);
    }
    [Fact]
    public async Task FieldsAction_ReturnsEveryFieldAndTheRawRegisters()
    {
        var (plugin, _) = Plugin(Sample);
        var cfg = new Config { Plugins = new() { ["eg4"] = PluginConfigBinder.ToNode(Settings("flexboss")) } };
        var action = Assert.Single(plugin.Actions, a => a.Name == "fields");

        var result = await action.Handler(new IntegrationActionContext(cfg, new Dictionary<string, string?>(), null), CancellationToken.None);
        var json = System.Text.Json.JsonSerializer.SerializeToElement(result);
        var device = Assert.Single(json.GetProperty("devices").EnumerateArray().ToList());

        Assert.True(device.GetProperty("ok").GetBoolean());
        Assert.Equal(Eg4Fields.All.Count, device.GetProperty("fields").GetArrayLength());
        Assert.Equal(3805, device.GetProperty("registers").GetProperty("1").GetInt32());
    }

    [Fact]
    public void InverterPage_IsEmbedded()
    {
        var plugin = new Eg4Plugin();
        var page = Assert.Single(plugin.Pages);
        Assert.EndsWith("return mount;\n", plugin.PageAsset(page.Id + ".js"));
        Assert.Contains(".eg4-card", plugin.PageAsset(page.Id + ".css"));
    }

    [Fact]
    public void Clock_DecodesHoldingRegisters()
    {
        Assert.Equal(new DateTime(2026, 12, 20, 4, 58, 16), Eg4Plugin.DecodeClock(0x0C1A, 0x0414, 0x103A));
        Assert.Null(Eg4Plugin.DecodeClock(0, 0, 0));
    }

    [Fact]
    public async Task DailyCounters_AreWithheldWhenTheInverterClockIsOff()
    {
        var (plugin, inverter) = Plugin(Sample,
            ("today", Bind("pv1_energy_today", "energy", accumulation: "period")), ("pv1", Bind("pv1_power")));
        inverter.Clock = inverter.Clock.AddHours(12);

        await plugin.PollAsync(Settings("flexboss"), Now, CancellationToken.None);

        Assert.False(plugin.TryGetValue("today", FlowMetricKey.ForAccumulation("energy", "period"), Now, out _));
        Assert.True(plugin.TryGetValue("pv1", "realpower", Now, out _));
        Assert.Contains(plugin.Withheld, w => w.Node == "today" && w.Reason.Contains("clock"));
    }

    [Fact]
    public async Task DisablingThePlugin_DropsItsValues()
    {
        var (plugin, _) = Plugin(Sample);
        var bound = new[] { new SourceBinding("n", "realpower", Bind("pv1_power")) };
        var on = new Config { Plugins = new() { ["eg4"] = PluginConfigBinder.ToNode(Settings("flexboss")) } };
        await plugin.ReconcileAsync(on, bound, CancellationToken.None);
        Assert.NotEmpty(plugin.ReportedKeys);

        var settings = Settings("flexboss");
        settings.Enabled = false;
        await plugin.ReconcileAsync(new Config { Plugins = new() { ["eg4"] = PluginConfigBinder.ToNode(settings) } }, bound, CancellationToken.None);

        Assert.Empty(plugin.ReportedKeys);
    }

    [Fact]
    public async Task DailyExport_IsStoredOnTheReturnLane()
    {
        var (plugin, _) = Plugin(new() { [36] = 280, [37] = 5 },
            ("grid", Bind("grid_import_energy_today", "energy", accumulation: "period")),
            ("grid", Bind("grid_export_energy_today", "energy", "in", accumulation: "period")));

        await plugin.PollAsync(Settings("flexboss"), Now, CancellationToken.None);

        var daily = FlowMetricKey.ForAccumulation("energy", "period");
        Assert.True(plugin.TryGetValue("grid", daily, Now, out var import)); Assert.Equal(0.5, import, 3);
        Assert.True(plugin.TryGetValue("grid", daily + FlowMetricKey.InSuffix, Now, out var export)); Assert.Equal(28.0, export, 3);
    }
}
