using System.Text.Json;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Core.Integrations;

namespace rPDU2MQTT.Plugin.Eg4;

/// <summary>
/// EG4 / LuxPower inverters read over Modbus. A node binds
/// <c>{ Type: eg4, Metric: realpower, Settings: { Field: pv1_power } }</c>, plus <c>Device</c> when more than
/// one inverter is configured.
/// </summary>
public sealed class Eg4Plugin
    : IIntegration, IConfigurablePlugin, ILivePluginSettings, IProbesUnsavedSettings, IValueSourcePlugin, IIntegrationApi,
      IStatusProvider, IFlowValueDiagnostics, IWithheldSources, IPluginHostUser, IGuiPageProvider
{
    private const string LabelPrefix = "EG4 '";

    private readonly Func<Eg4Inverter, IEg4Transport> connect;
    private Eg4Settings settings = new();
    private (string Print, Eg4Settings Settings) parsed = ("", new());
    private Config cfg = new();
    private Func<IPeriodAuditor?> auditorOf = () => null;
    private IPeriodAuditor? auditor => auditorOf();

    private readonly FlowValueCache latest = new();
    private readonly Dictionary<string, InverterState> inverters = new(StringComparer.OrdinalIgnoreCase);
    private IReadOnlyList<SourceBinding> bindings = [];
    private volatile WithheldSource[] unresolved = [];
    private int resolved;

    private sealed class InverterState
    {
        public string Signature = "";
        public IEg4Transport? Transport;
        public DateTime LastReadUtc = DateTime.MinValue;
        public string? Error;
        public DateTime? Clock;
    }

    public Eg4Plugin() : this(null) { }

    /// <param name="connect">Makes the transport for an inverter; tests supply fakes.</param>
    public Eg4Plugin(Func<Eg4Inverter, IEg4Transport>? connect, IPeriodAuditor? auditor = null)
    {
        this.connect = connect ?? (i => i.IsDongle
            ? new Eg4DongleTransport(i.Host.Trim(), i.EffectivePort, i.DongleSerial, i.DeviceSerial, i.Encrypted)
            : new Eg4ModbusTransport(i.Host.Trim(), i.EffectivePort, i.UnitId,
                !string.Equals(i.Framing, "Tcp", StringComparison.OrdinalIgnoreCase)));
        auditorOf = () => auditor;
    }

    public void UseHost(IPluginHost host)
    {
        cfg = host.Config;
        auditorOf = () => host.Auditor;
    }

    public string Id => "eg4";
    public string DisplayName => "EG4 / LuxPower";
    public IntegrationGroup Group => IntegrationGroup.Sources;

    public IReadOnlyList<GuiPage> Pages { get; } = [new("eg4-inverter", "EG4 Inverter", "Sources", "⚡", "Plugins.eg4.Inverters")];
    public string? PageAsset(string file) => GuiPageAssets.Read(typeof(Eg4Plugin).Assembly, file);

    public string SourceType => "eg4";
    public string SourceTypeLabel => "EG4 / LuxPower inverter";

    public Type ConfigType => typeof(Eg4Settings);
    public void ApplyConfig(object s) => settings = (Eg4Settings)s;

    public int RefreshSeconds => Math.Clamp(settings.PollIntervalSeconds, 5, 3600);

    public bool Enabled(Config c) => Current(c).Enabled;

    public string? Misconfigured(Config c)
    {
        var s = Current(c);
        if (!s.Enabled) return null;
        if (s.Inverters.Any(i => i.Enabled && string.IsNullOrWhiteSpace(i.Id))) return "A device has no id.";
        if (s.Inverters.Any(i => i.Enabled && string.IsNullOrWhiteSpace(i.Host))) return "A device has no host.";
        if (Active(s).FirstOrDefault(i => i.IsDongle && string.IsNullOrWhiteSpace(i.DongleSerial)) is { } d)
            return $"'{d.Id}' reads through a dongle: set its dongle serial.";
        if (!Active(s).Any()) return "No device is configured: add one with its gateway or dongle host.";
        var dup = Active(s).GroupBy(i => i.Id.Trim(), StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
        return dup is not null ? $"Two devices share the id '{dup.Key}'." : null;
    }

    private Eg4Settings Current(Config c)
    {
        if (c.Plugins is null || !c.Plugins.TryGetValue(Id, out var raw) || raw is null) return settings;
        var print = raw is string str ? str : JsonSerializer.Serialize(raw);
        var seen = parsed;
        if (seen.Print == print) return seen.Settings;
        var next = (Eg4Settings)PluginConfigBinder.Bind(new Eg4Plugin(connect), Id, c.Plugins);
        parsed = (print, next);
        return next;
    }

    private static IEnumerable<Eg4Inverter> Active(Eg4Settings s)
        => s.Inverters.Where(i => i.Enabled && !string.IsNullOrWhiteSpace(i.Id) && !string.IsNullOrWhiteSpace(i.Host));

    private static string Signature(Eg4Inverter i)
        => $"{i.Host.Trim()}|{i.EffectivePort}|{i.UnitId}|{i.Framing}|{i.Model}|{i.DongleSerial.Trim()}|{i.DeviceSerial.Trim()}|{i.Encrypted}";

    private InverterState State(Eg4Inverter i)
    {
        lock (inverters)
        {
            if (!inverters.TryGetValue(i.Id.Trim(), out var state)) inverters[i.Id.Trim()] = state = new();
            if (state.Signature != Signature(i))
            {
                state.Transport?.Dispose();
                state.Transport = null;
                state.Signature = Signature(i);
                state.Error = null;
            }
            return state;
        }
    }

    public IntegrationHealth Status(Config c)
    {
        var s = Current(c);
        if (!s.Enabled) return new(HealthLevel.Off, "Disabled");
        if (Misconfigured(c) is { } fault) return new(HealthLevel.Bad, "Misconfigured", fault);
        if (bindings.Count == 0) return new(HealthLevel.Warn, "Nothing bound", "No node binds an EG4 field.");

        var states = Active(s).Where(i => bindings.Any(b => Reads(s, b, i)))
            .Select(i => (i.Id, State: inverters.GetValueOrDefault(i.Id.Trim()))).ToList();
        var failing = states.Where(x => x.State?.Error is not null).Select(x => $"{x.Id}: {x.State!.Error}").ToList();
        if (failing.Count > 0) return new(HealthLevel.Bad, "Cannot read", string.Join("; ", failing));
        if (states.Any(x => x.State is null || x.State.LastReadUtc == DateTime.MinValue))
            return new(HealthLevel.Warn, "No data yet", $"{bindings.Count} binding(s), not yet read");

        var missing = unresolved.Length;
        return missing > 0
            ? new(HealthLevel.Warn, "Some fields not read", $"{missing} of {bindings.Count} binding(s) cannot be read")
            : new(HealthLevel.Good, "Reading", $"{resolved} of {bindings.Count} binding(s) · {states.Count} device(s) read");
    }

    // --- Values ---------------------------------------------------------------------------------------

    public bool TryGetValue(string nodeId, string metric, out double value) => latest.TryGetValue(nodeId, metric, out value);

    public bool TryGetValue(string nodeId, string metric, DateTime nowUtc, out double value)
        => latest.TryGetValue(nodeId, metric, nowUtc, out value);

    public IReadOnlyCollection<(string Node, string Metric)> ReportedKeys => latest.Keys;

    public bool TryDescribe(string nodeId, string metric, out FlowReading reading) => latest.TryDescribe(nodeId, metric, out reading);

    public IReadOnlyCollection<WithheldSource> Withheld =>
        [.. unresolved, .. ((IWithheldSources)latest).Withheld,
         .. (auditor?.Withheld ?? []).Where(w => w.Source.StartsWith(LabelPrefix, StringComparison.Ordinal)
                && bindings.Any(b => string.Equals(b.NodeId, w.Node, StringComparison.OrdinalIgnoreCase)))];

    public async Task ReconcileAsync(Config c, IReadOnlyList<SourceBinding> bound, CancellationToken ct)
    {
        cfg = c;
        var s = Current(c);
        Bind(bound);
        if (!s.Enabled || Misconfigured(c) is not null)
        {
            foreach (var key in latest.Keys) latest.Remove(key.Node, key.Metric);
            return;
        }
        await PollAsync(s, DateTime.UtcNow, ct);
    }

    /// <summary>Take up these bindings without polling.</summary>
    public void Bind(IReadOnlyList<SourceBinding> bound) => bindings = bound;

    /// <summary>One read of every inverter. Public so a test can drive a pass at a fixed time.</summary>
    public async Task PollAsync(Eg4Settings s, DateTime nowUtc, CancellationToken ct)
    {
        var active = Active(s).GroupBy(i => i.Id.Trim(), StringComparer.OrdinalIgnoreCase).Select(g => g.First()).ToList();
        var missing = new List<WithheldSource>();
        var found = 0;

        var live = bindings
            .SelectMany(b => FlowMetricKey.Keys(FlowMetricKey.ForAccumulation(b.Source.Metric, b.Source.Accumulation), b.Source.Direction)
                .Select(k => (b.NodeId, Key: k)))
            .ToHashSet();
        foreach (var stale in latest.Keys.Where(k => !live.Contains((k.Node, k.Metric))).ToList())
            latest.Remove(stale.Node, stale.Metric);

        var byInverter = new Dictionary<string, List<(SourceBinding Binding, Eg4Field Field)>>(StringComparer.OrdinalIgnoreCase);
        foreach (var b in bindings)
        {
            var named = b.Setting("Device")?.Trim();
            var inverter = DeviceFor(active, b);
            if (inverter is null)
            {
                Forget(b);
                missing.Add(new(b.NodeId, "eg4", b.Metric, string.IsNullOrEmpty(named)
                    ? $"{active.Count} devices are configured; set Settings.Device to say which one this reads."
                    : $"No enabled device has the id '{named}'."));
                continue;
            }
            var label = $"{LabelPrefix}{inverter.Id.Trim()}' field '{b.Setting("Field")}'";
            if (Check(b, inverter.IsGridBoss) is { } why) { Forget(b); missing.Add(new(b.NodeId, label, b.Metric, why)); continue; }
            if (!byInverter.TryGetValue(inverter.Id.Trim(), out var list)) byInverter[inverter.Id.Trim()] = list = [];
            list.Add((b, Eg4Fields.Find(inverter.IsGridBoss, b.Setting("Field"))!));
        }

        foreach (var inverter in active)
        {
            if (!byInverter.TryGetValue(inverter.Id.Trim(), out var mine)) continue;
            var state = State(inverter);
            var regs = await ReadAsync(s, inverter, state, mine.SelectMany(m => m.Field.Registers), ct);
            if (regs is null)
            {
                foreach (var (b, f) in mine)
                    missing.Add(new(b.NodeId, $"{LabelPrefix}{inverter.Id.Trim()}' field '{f.Name}'", b.Metric, state.Error ?? "Not read."));
                continue;
            }
            var clockFault = !inverter.IsGridBoss && mine.Any(m => m.Field.Period) ? await ClockFaultAsync(s, inverter, state, nowUtc, ct) : null;
            foreach (var (b, f) in mine)
            {
                if (f.Period && clockFault is not null)
                {
                    missing.Add(new(b.NodeId, $"{LabelPrefix}{inverter.Id.Trim()}' field '{f.Name}'", b.Metric, clockFault));
                    Forget(b);
                    continue;
                }
                if (Set(b, inverter, f, f.Read(r => regs[r]), nowUtc)) found++;
            }
        }

        resolved = found;
        unresolved = [.. missing];
    }

    /// <summary>The device a binding reads: the one it names, else the only device, else the only inverter.</summary>
    private static Eg4Inverter? DeviceFor(IReadOnlyList<Eg4Inverter> active, SourceBinding b)
    {
        var named = b.Setting("Device")?.Trim();
        return string.IsNullOrEmpty(named)
            ? active.Count == 1 ? active[0] : active.Count(i => !i.IsGridBoss) == 1 ? active.First(i => !i.IsGridBoss) : null
            : active.FirstOrDefault(i => string.Equals(i.Id.Trim(), named, StringComparison.OrdinalIgnoreCase));
    }

    private static bool Reads(Eg4Settings s, SourceBinding b, Eg4Inverter device)
        => DeviceFor([.. Active(s)], b) is { } d && string.Equals(d.Id.Trim(), device.Id.Trim(), StringComparison.OrdinalIgnoreCase);

    private void Forget(SourceBinding b)
    {
        foreach (var key in FlowMetricKey.Keys(FlowMetricKey.ForAccumulation(b.Source.Metric, b.Source.Accumulation), b.Source.Direction))
            latest.Remove(b.NodeId, key);
    }

    internal const int MaxClockSkewMinutes = 10;

    /// <summary>The inverter clock from holding registers 12-14, or null when it is not a valid date.</summary>
    internal static DateTime? DecodeClock(ushort r12, ushort r13, ushort r14)
    {
        try { return new DateTime(2000 + (r12 & 0xFF), r12 >> 8, r13 & 0xFF, r13 >> 8, r14 & 0xFF, r14 >> 8, DateTimeKind.Unspecified); }
        catch (ArgumentOutOfRangeException) { return null; }
    }

    /// <summary>Why the inverter's daily counters cannot be trusted, or null when its clock matches local time.</summary>
    private async Task<string?> ClockFaultAsync(Eg4Settings s, Eg4Inverter inverter, InverterState state, DateTime nowUtc, CancellationToken ct)
    {
        DateTime? clock;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(s.TimeoutSeconds, 1, 60)));
            state.Transport ??= connect(inverter);
            var r = await state.Transport.ReadHoldingsAsync(12, 3, timeout.Token);
            clock = DecodeClock(r[0], r[1], r[2]);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex) { return $"Could not read the inverter clock: {ex.Message}"; }
        state.Clock = clock;
        if (clock is not { } at) return "The inverter clock is not set.";

        var agg = cfg.EnergyFlow.Aggregation;
        var local = TimeZoneInfo.ConvertTimeFromUtc(nowUtc, EnergyPeriod.Resolve(agg.PeriodTimeZone));
        var skew = at - local;
        return Math.Abs(skew.TotalMinutes) > MaxClockSkewMinutes
            ? $"Inverter clock reads {at:yyyy-MM-dd HH:mm}, local time is {local:yyyy-MM-dd HH:mm}; its daily counters reset at the wrong time. Set the inverter's clock."
            : null;
    }

    /// <summary>Why a binding cannot be served, or null when it can.</summary>
    internal static string? Check(SourceBinding b, bool gridBoss = false)
    {
        var name = b.Setting("Field")?.Trim();
        if (string.IsNullOrEmpty(name)) return "Set Settings.Field to the value to read.";
        if (Eg4Fields.Find(gridBoss, name) is not { } f) return gridBoss ? $"'{name}' is not a GridBOSS field." : $"'{name}' is not an EG4 inverter field.";
        if (!string.Equals(f.Metric, FlowLegs.Base(b.Source.Metric), StringComparison.OrdinalIgnoreCase))
            return $"'{f.Name}' is {f.Metric}, not {b.Source.Metric}.";
        if (f.Metric == "energy" && f.Period != FlowMetricKey.IsPeriod(b.Source.Accumulation))
            return f.Period ? $"'{f.Name}' resets each day: set Accumulation to period." : $"'{f.Name}' is a lifetime counter: set Accumulation to lifetime.";
        return null;
    }

    /// <summary>The registers asked for, by address, or null with the state's error set.</summary>
    private async Task<Dictionary<int, int>?> ReadAsync(Eg4Settings s, Eg4Inverter inverter, InverterState state,
        IEnumerable<int> registers, CancellationToken ct)
    {
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(s.TimeoutSeconds, 1, 60)));
            state.Transport ??= connect(inverter);
            var values = new Dictionary<int, int>();
            foreach (var (start, count) in Eg4Fields.Blocks(registers))
            {
                var block = await state.Transport.ReadInputsAsync(start, count, timeout.Token);
                for (var i = 0; i < block.Length; i++) values[start + i] = block[i];
            }
            state.Error = null;
            state.LastReadUtc = DateTime.UtcNow;
            return values;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (OperationCanceledException) { state.Error = $"{inverter.Host.Trim()}:{inverter.EffectivePort}: no answer within {s.TimeoutSeconds}s"; }
        catch (Exception ex) { state.Error = $"{inverter.Host.Trim()}:{inverter.EffectivePort}: {ex.Message}"; }
        Log.Debug($"EG4 '{inverter.Id}': {state.Error}");
        return null;
    }

    private bool Set(SourceBinding b, Eg4Inverter inverter, Eg4Field field, double raw, DateTime nowUtc)
    {
        var value = raw * FlowUnits.ToCanonicalFactor(b.Source.Metric, field.Unit) * b.Source.Scale;

        if (auditor is not null && PeriodCounterAudit.Applies(b.Source))
        {
            var agg = cfg.EnergyFlow.Aggregation;
            var periodKey = EnergyPeriod.KeyFor(nowUtc, EnergyPeriod.Resolve(agg.PeriodTimeZone), agg.PeriodStartHour);
            bool allowed;
            try { allowed = auditor.Allow(b.NodeId, $"{LabelPrefix}{inverter.Id.Trim()}' field '{field.Name}'", b.Source.Direction, periodKey, value); }
            catch (Exception ex)
            {
                Log.Debug($"EG4: could not consult the period audit ({ex.Message}).");
                allowed = true;
            }
            if (!allowed) return false;
        }

        foreach (var (key, x) in FlowMetricKey.Fan(
                     FlowMetricKey.ForAccumulation(b.Source.Metric, b.Source.Accumulation), b.Source.Direction, value))
            latest.Set(b.NodeId, key, x, b.Source.StaleAfterSeconds, nowUtc);
        return true;
    }

    // --- Actions --------------------------------------------------------------------------------------

    public IReadOnlyList<IntegrationAction> Actions =>
    [
        new("fields", "List fields",
            "Read every field from each inverter; the EG4 Inverter page (Sources) shows them live.",
            ActionEffect.Read,
            async (ctx, ct) =>
            {
                var s = Current(ctx.Config);
                var result = new List<object>();
                foreach (var inverter in Active(s))
                {
                    var state = State(inverter);
                    var fields = Eg4Fields.For(inverter.IsGridBoss);
                    var regs = await ReadAsync(s, inverter, state, fields.SelectMany(f => f.Registers), ct);
                    result.Add(new
                    {
                        device = inverter.Id.Trim(), ok = regs is not null, message = state.Error,
                        clock = state.Clock?.ToString("yyyy-MM-dd HH:mm:ss"),
                        model = inverter.IsGridBoss ? "GridBOSS" : "Inverter",
                        serial = (state.Transport as Eg4DongleTransport)?.DeviceSerial,
                        fields = fields.Select(f => new
                        {
                            name = f.Name, label = f.Label, metric = f.Metric, unit = f.Unit, period = f.Period,
                            value = regs is null ? (double?)null : Math.Round(f.Read(r => regs[r]), 3),
                        }),
                        registers = regs?.OrderBy(r => r.Key).ToDictionary(r => r.Key.ToString(), r => r.Value),
                    });
                }
                return new { ok = result.Count > 0, message = result.Count == 0 ? "No inverter is configured." : null, devices = result };
            }),
    ];

    public async Task<(bool Ok, string Detail)> ProbeAsync(Config c, CancellationToken ct)
    {
        var s = Current(c);
        var active = Active(s).ToList();
        if (active.Count == 0) return (false, "no device configured");

        var ok = true;
        var lines = new List<string>();
        foreach (var inverter in active)
        {
            var state = State(inverter);
            var regs = await ReadAsync(s, inverter, state, inverter.IsGridBoss ? [1, 26, 27] : [0, 5, 7, 8, 9], ct);
            if (regs is null) { ok = false; lines.Add($"{inverter.Id}: {state.Error}"); continue; }
            lines.Add(inverter.IsGridBoss
                ? $"{inverter.Id} · grid {regs[1] / 10.0:0.0} V · {(short)regs[26] + (short)regs[27]} W"
                : $"{inverter.Id} · status {regs[0]} · SOC {regs[5] & 0xFF}% · PV {regs[7] + regs[8] + regs[9]} W");
        }
        return (ok, string.Join("; ", lines));
    }
}
