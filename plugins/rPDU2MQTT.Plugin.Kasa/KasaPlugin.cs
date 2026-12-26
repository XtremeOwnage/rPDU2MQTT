using System.Collections.Concurrent;
using System.Globalization;
using System.Net.Sockets;
using System.Text.Json;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Helpers;
using rPDU2MQTT.Models.PDU;

namespace rPDU2MQTT.Plugin.Kasa;

/// <summary>TP-Link Kasa plugs and power strips as devices with switchable outlets, metered where the hardware has a meter.</summary>
public sealed class KasaPlugin : IIntegration, IConfigurablePlugin, ILivePluginSettings, IProbesUnsavedSettings, IDeviceSourcePlugin, IDeviceControlPlugin, IStatusProvider,
    IIntegrationApi, IGuiPageProvider
{
    private KasaSettings settings = new();
    private readonly Func<KasaDevice, string, IKasaTransport> connect;
    private readonly ConcurrentDictionary<string, StripState> strips = new(StringComparer.OrdinalIgnoreCase);

    private sealed class StripState
    {
        public string Signature = "";
        public IKasaTransport? Transport;
        public KasaStrip? Strip;
        public IReadOnlyList<KasaMeter> Meters = [];
        public DateTime LastReadUtc = DateTime.MinValue;
        public string? Error;
    }

    public KasaPlugin() : this(null) { }

    /// <param name="connect">Makes a transport for a strip and protocol ("Legacy" or "Klap"); tests supply fakes.</param>
    public KasaPlugin(Func<KasaDevice, string, IKasaTransport>? connect)
        => this.connect = connect ?? ((d, protocol) => protocol == "Klap"
            ? new KasaKlapTransport(d.Host.Trim(), d.Username, d.Password)
            : new KasaXorTransport(d.Host.Trim()));

    public string Id => "kasa";
    public string DisplayName => "TP-Link Kasa";
    public IntegrationGroup Group => IntegrationGroup.Sources;
    public string InstanceId => "kasa";

    public Type ConfigType => typeof(KasaSettings);
    public void ApplyConfig(object s) => settings = (KasaSettings)s;

    public bool Enabled(Config cfg) => Current(cfg).Enabled;

    public TimeSpan PollInterval(Config cfg) => TimeSpan.FromSeconds(Math.Clamp(Current(cfg).PollIntervalSeconds, 2, 3600));

    public string? Misconfigured(Config cfg)
    {
        var s = Current(cfg);
        if (!s.Enabled) return null;
        if (s.Devices.Any(d => d.Enabled && string.IsNullOrWhiteSpace(d.Host))) return "A device has no host.";
        if (!Active(s).Any()) return "No device is configured: add one with its host.";
        var dup = Active(s).GroupBy(Key, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
        return dup is not null ? $"Two devices share the id '{dup.Key}'." : null;
    }

    /// <summary>Settings from <paramref name="c"/>, parsed once per distinct section; never changes another config's.</summary>
    private KasaSettings Current(Config c)
    {
        if (c.Plugins is null || !c.Plugins.TryGetValue(Id, out var raw) || raw is null) return settings;
        var print = raw is string str ? str : JsonSerializer.Serialize(raw);
        var seen = parsed;
        if (seen.Print == print) return seen.Settings;
        var next = (KasaSettings)PluginConfigBinder.Bind(new KasaPlugin(connect), Id, c.Plugins);
        parsed = (print, next);
        return next;
    }

    private (string Print, KasaSettings Settings) parsed = ("", new());

    private static IEnumerable<KasaDevice> Active(KasaSettings s)
        => s.Devices.Where(d => d.Enabled && !string.IsNullOrWhiteSpace(d.Host));

    /// <summary>The device's id, or one made from its host when blank.</summary>
    internal static string Key(KasaDevice d)
    {
        if (!string.IsNullOrWhiteSpace(d.Id)) return d.Id.Trim();
        var host = d.Host.Trim();
        return System.Net.IPAddress.TryParse(host, out _) ? host.Replace('.', '-').Replace(':', '-') : host.Split('.')[0];
    }

    // --- Polling --------------------------------------------------------------------------------------

    public async Task<PduData?> PollAsync(Config cfg, CancellationToken ct)
    {
        var s = Current(cfg);
        if (!s.Enabled || Misconfigured(cfg) is not null) return null;

        var active = Active(s).ToList();
        var read = await Task.WhenAll(active.Select(d => ReadStripAsync(s, d, ct)));
        if (read.All(r => r is null))
            throw new KasaException(string.Join("; ", active.Select(d => $"{Key(d)}: {State(d).Error}")));

        var data = new PduData();
        data.Devices.AddRange(read.OfType<Device>());
        return data;
    }

    private async Task<Device?> ReadStripAsync(KasaSettings s, KasaDevice d, CancellationToken ct)
    {
        var state = State(d);
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(s.TimeoutSeconds, 1, 60)));
            var (strip, meters) = await WithTransportAsync(d, state, async t =>
            {
                var info = KasaWire.ParseSysInfo(await t.SendAsync(KasaWire.SysInfo, timeout.Token));
                var m = new List<KasaMeter>();
                foreach (var o in info.Outlets)
                    m.Add(info.HasMeter ? KasaWire.ParseRealtime(await t.SendAsync(KasaWire.Realtime(o.ChildId), timeout.Token)) : default);
                return (info, m);
            }, timeout.Token);

            state.Strip = strip;
            state.Meters = meters;
            state.LastReadUtc = DateTime.UtcNow;
            state.Error = null;
            var device = ToDevice(d, strip, meters);
            device.IpAddress = await AddressAsync(d.Host.Trim(), timeout.Token);
            device.Tags = Clean(s.DeviceTags);
            device.OutletTags = Clean(s.OutletTags);
            return device;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex)
        {
            state.Error = Describe(d, ex, s.TimeoutSeconds, state);
            Log.Debug($"Kasa '{Key(d)}': {state.Error}");
            return null;
        }
    }

    /// <summary>The IP address behind <paramref name="host"/>, or null when it does not resolve.</summary>
    private static async Task<string?> AddressAsync(string host, CancellationToken ct)
    {
        if (System.Net.IPAddress.TryParse(host, out var ip)) return ip.ToString();
        try
        {
            var found = await System.Net.Dns.GetHostAddressesAsync(host, ct);
            return (found.FirstOrDefault(a => a.AddressFamily == AddressFamily.InterNetwork) ?? found.FirstOrDefault())?.ToString();
        }
        catch (SocketException) { return null; }
    }

    internal static Device ToDevice(KasaDevice d, KasaStrip strip, IReadOnlyList<KasaMeter> meters)
    {
        var name = EntityName(Key(d));
        var display = strip.Alias.Length > 0 ? strip.Alias : Key(d);
        var device = new Device
        {
            Key = Key(d), Name = display, Label = display, State = "normal", Type = strip.Model,
            Entity_Name = name, Entity_DisplayName = display, Entity_Make = "TP-Link", Entity_Model = strip.Model,
            Upstream = Blank(d.Upstream), Location = Blank(d.Location), Controllable = d.ActionsEnabled,
            MacAddress = strip.Mac, Firmware = Blank(strip.Firmware), Hardware = Blank(strip.Hardware),
        };
        foreach (var o in strip.Outlets)
        {
            var outletName = $"outlet_{o.Index + 1}";
            var own = d.Outlets.LastOrDefault(x => x.Outlet == o.Index + 1);
            var label = o.Alias.Length > 0 ? o.Alias : $"Outlet {o.Index + 1}";
            var outlet = new Outlet
            {
                Key = o.Index, Name = label, Label = label, State = o.On ? "on" : "off",
                Entity_Name = outletName, Entity_DisplayName = label, Location = Blank(own?.Location),
            };
            var m = meters[o.Index];
            Add(outlet, name, "realPower", m.Watts, "W");
            Add(outlet, name, "current", m.Amps, "A");
            Add(outlet, name, "voltage", m.Volts, "V");
            Add(outlet, name, "energy", m.KWh, "kWh");
            device.Outlets.Add(outlet);
        }
        if (strip.HasMeter && meters.Count > 0)
        {
            var total = new Entity { Key = "total", Name = "Total", Label = "Total", Entity_Name = "total", Entity_DisplayName = $"{display} Total" };
            AddTotal(total, name, "realPower", meters.Select(m => m.Watts), "W");
            AddTotal(total, name, "current", meters.Select(m => m.Amps), "A");
            AddTotal(total, name, "energy", meters.Select(m => m.KWh), "kWh");
            device.Entity.Add(total);
            device.Layout = new Dictionary<int, string[]> { [0] = ["entity/total"] };
        }
        return device;
    }

    private static void Add(Outlet outlet, string device, string type, double? value, string units)
    {
        if (value is not { } v) return;
        outlet.Measurements.Add(new Measurement
        {
            Type = type, Units = units, Value = v.ToString("0.###", CultureInfo.InvariantCulture),
            Entity_Name = $"{device}_{outlet.Entity_Name}_{type}".FormatName(),
            Entity_DisplayName = $"{outlet.Entity_DisplayName} {Label(type)}",
        });
    }

    /// <summary>The strip's own reading: the sum of its outlets, or nothing when any outlet is unread.</summary>
    private static void AddTotal(Entity total, string device, string type, IEnumerable<double?> values, string units)
    {
        var list = values.ToList();
        if (list.Any(v => v is null)) return;
        total.Measurements.Add(new Measurement
        {
            Type = type, Units = units, Value = list.Sum(v => v!.Value).ToString("0.###", CultureInfo.InvariantCulture),
            Entity_Name = $"{device}_total_{type}".FormatName(),
            Entity_DisplayName = $"{total.Entity_DisplayName} {Label(type)}",
        });
    }

    private static string Label(string type) => type switch
    {
        "realPower" => "Power",
        "current" => "Current",
        "voltage" => "Voltage",
        _ => "Energy",
    };

    private static string[] Clean(IEnumerable<string>? tags)
        => (tags ?? []).Select(t => t?.Trim() ?? "").Where(t => t.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();

    private static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    private static string EntityName(string id) => id.Trim().Replace('-', '_').Replace('.', '_').FormatName();

    // --- Transport ------------------------------------------------------------------------------------

    private StripState State(KasaDevice d) => strips.GetOrAdd(Key(d), _ => new StripState());

    private static string Signature(KasaDevice d) => $"{d.Host.Trim()}|{d.Protocol}|{d.Username}|{d.Password}";

    private static string Protocol(KasaDevice d) => d.Protocol?.Trim().ToLowerInvariant() switch
    {
        "legacy" => "Legacy",
        "klap" => "Klap",
        _ => "Auto",
    };

    /// <summary>Runs <paramref name="work"/> on the strip's transport; Auto tries legacy, then KLAP, and keeps whichever answered.</summary>
    private async Task<T> WithTransportAsync<T>(KasaDevice d, StripState state, Func<IKasaTransport, Task<T>> work, CancellationToken ct)
    {
        var sig = Signature(d);
        if (state.Signature != sig)
        {
            state.Transport?.Dispose();
            state.Transport = null;
            state.Signature = sig;
        }
        if (state.Transport is { } known)
        {
            try { return await work(known); }
            catch (Exception) when (Protocol(d) == "Auto" && !ct.IsCancellationRequested)
            {
                known.Dispose();
                state.Transport = null;
                throw;
            }
        }

        var protocol = Protocol(d);
        if (protocol != "Auto")
        {
            state.Transport = connect(d, protocol);
            return await work(state.Transport);
        }

        var legacy = connect(d, "Legacy");
        try
        {
            var result = await work(legacy);
            state.Transport = legacy;
            return result;
        }
        catch (Exception ex) when ((ex is SocketException || ex is IOException) && !ct.IsCancellationRequested)
        {
            legacy.Dispose();
        }
        var klap = connect(d, "Klap");
        var answer = await work(klap);
        state.Transport = klap;
        return answer;
    }

    private static string Describe(KasaDevice d, Exception ex, int timeoutSeconds, StripState? state = null) => ex switch
    {
        OperationCanceledException => $"{d.Host}: no answer within {timeoutSeconds}s"
            + (state?.Transport is KasaXorTransport { Stage.Length: > 0 } x ? $" ({x.Stage})" : ""),
        KasaException k => $"{d.Host}: {k.Message}",
        _ => $"{d.Host}: {ex.Message}",
    };

    // --- Control --------------------------------------------------------------------------------------

    public bool Supports(string action) => action is "on" or "off";

    public async Task<string> ControlOutletAsync(Config cfg, string deviceId, int outletIndex, string action, CancellationToken ct)
    {
        var s = Current(cfg);
        var d = Find(s, deviceId);
        if (!d.ActionsEnabled) throw new KasaException($"Actions are off for '{Key(d)}'.");
        if (action is not ("on" or "off")) throw new KasaException($"Kasa outlets support on and off, not '{action}'.");

        var state = State(d);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(s.TimeoutSeconds, 1, 60) * 2));
        var confirmed = await WithTransportAsync(d, state, async t =>
        {
            var before = KasaWire.ParseSysInfo(await t.SendAsync(KasaWire.SysInfo, timeout.Token));
            var outlet = before.Outlets.FirstOrDefault(o => o.Index == outletIndex)
                         ?? throw new KasaException($"'{Key(d)}' has no outlet {outletIndex}.");
            KasaWire.EnsureOk(await t.SendAsync(KasaWire.SetRelay(outlet.ChildId, action == "on"), timeout.Token), "system", "set_relay_state");
            var after = KasaWire.ParseSysInfo(await t.SendAsync(KasaWire.SysInfo, timeout.Token));
            state.Strip = after;
            return after.Outlets.First(o => o.Index == outletIndex).On ? "on" : "off";
        }, timeout.Token);

        Log.Information($"Kasa '{Key(d)}' outlet {outletIndex + 1}: {confirmed}.");
        return confirmed;
    }

    // --- Page -----------------------------------------------------------------------------------------

    public IReadOnlyList<GuiPage> Pages { get; } = [new("kasa-devices", "Kasa Devices", "Sources", "⏻", "Plugins.kasa.Devices,EnergyFlow.AutoTags")];

    public string? PageAsset(string file) => GuiPageAssets.Read(typeof(KasaPlugin).Assembly, file);

    public IReadOnlyList<IntegrationAction> Actions =>
    [
        new("devices", "Devices", "Every configured device with its outlets and latest readings.", ActionEffect.Read,
            (ctx, ct) => Task.FromResult<object?>(Devices(ctx.Config)), Listed: false),
        new("rename", "Rename", "Sets the name stored on a plug or outlet.", ActionEffect.Write,
            async (ctx, ct) => await RenameAsync(ctx.Config, ctx.Arg("device") ?? "", string.IsNullOrEmpty(ctx.Arg("outlet")) ? null : ctx.Int("outlet", -1), ctx.Arg("alias") ?? "", ct), Listed: false),
        new("switch", "Switch", "Turns an outlet on or off.", ActionEffect.Write,
            async (ctx, ct) => await ControlOutletAsync(ctx.Config, ctx.Arg("device") ?? "", ctx.Int("outlet", -1), ctx.Arg("action") ?? "", ct), Listed: false),
    ];

    internal object Devices(Config cfg)
    {
        var s = Current(cfg);
        return s.Devices.Where(d => !string.IsNullOrWhiteSpace(d.Host)).Select(d =>
        {
            var st = State(d);
            var strip = st.Strip;
            var entity = EntityName(Key(d));
            return new
            {
                id = Key(d), alias = strip?.Alias, host = d.Host.Trim(), enabled = d.Enabled,
                model = strip?.Model, firmware = strip?.Firmware, hardware = strip?.Hardware, transport = st.Transport?.Name,
                error = st.Error, readAt = st.LastReadUtc == DateTime.MinValue ? (DateTime?)null : st.LastReadUtc,
                actions = d.ActionsEnabled, upstream = Blank(d.Upstream), location = Blank(d.Location),
                metered = strip?.HasMeter ?? false, node = FlowNodeId.ForPdu(entity),
                outlets = (strip?.Outlets ?? []).Select(o =>
                {
                    var m = o.Index < st.Meters.Count ? st.Meters[o.Index] : default;
                    return new
                    {
                        index = o.Index, alias = o.Alias, on = o.On, watts = m.Watts, amps = m.Amps, volts = m.Volts, kwh = m.KWh,
                        location = Blank(d.Outlets.LastOrDefault(x => x.Outlet == o.Index + 1)?.Location),
                        node = FlowNodeId.ForOutlet(entity, o.Index),
                    };
                }).ToList(),
            };
        }).ToList();
    }

    /// <summary>Writes <paramref name="alias"/> to the plug, or to outlet <paramref name="outlet"/> (from 0) of a strip.</summary>
    internal async Task<string> RenameAsync(Config cfg, string deviceId, int? outlet, string alias, CancellationToken ct)
    {
        alias = alias.Trim();
        if (alias.Length == 0) throw new KasaException("The name is blank.");
        var s = Current(cfg);
        var d = Find(s, deviceId);
        var state = State(d);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(s.TimeoutSeconds, 1, 60) * 2));
        var named = await WithTransportAsync(d, state, async t =>
        {
            var before = KasaWire.ParseSysInfo(await t.SendAsync(KasaWire.SysInfo, timeout.Token));
            var child = "";
            if (outlet is { } i)
            {
                var o = before.Outlets.FirstOrDefault(x => x.Index == i) ?? throw new KasaException($"'{Key(d)}' has no outlet {i + 1}.");
                child = o.ChildId;
            }
            KasaWire.EnsureOk(await t.SendAsync(KasaWire.SetAlias(child, alias), timeout.Token), "system", "set_dev_alias");
            var after = KasaWire.ParseSysInfo(await t.SendAsync(KasaWire.SysInfo, timeout.Token));
            state.Strip = after;
            return outlet is { } j ? after.Outlets.First(x => x.Index == j).Alias : after.Alias;
        }, timeout.Token);

        Log.Information($"Kasa '{Key(d)}'{(outlet is { } n ? $" outlet {n + 1}" : "")} renamed to '{named}'.");
        return named;
    }

    private static KasaDevice Find(KasaSettings s, string deviceId)
        => Active(s).FirstOrDefault(x => string.Equals(Key(x), deviceId, StringComparison.OrdinalIgnoreCase)
                                       || string.Equals(EntityName(Key(x)), deviceId, StringComparison.OrdinalIgnoreCase))
           ?? throw new KasaException($"No enabled Kasa device has the id '{deviceId}'.");

    // --- Status ---------------------------------------------------------------------------------------

    public IntegrationHealth Status(Config cfg)
    {
        var s = Current(cfg);
        if (!s.Enabled) return new(HealthLevel.Off, "Disabled");
        if (Misconfigured(cfg) is { } fault) return new(HealthLevel.Bad, "Misconfigured", fault);

        var active = Active(s).Select(d => (Device: d, State: State(d))).ToList();
        var failing = active.Where(x => x.State.Error is not null).ToList();
        var detail = string.Join("; ", active.Select(x => Line(x.Device, x.State)));
        if (failing.Count == active.Count) return new(HealthLevel.Bad, "Cannot read", detail);
        if (failing.Count > 0) return new(HealthLevel.Warn, $"{failing.Count} of {active.Count} device(s) not answering", detail);
        if (active.Any(x => x.State.Strip is null)) return new(HealthLevel.Warn, "No data yet", detail);
        return new(HealthLevel.Good, $"Reading · {active.Count} device(s)", detail);
    }

    private static string Line(KasaDevice d, StripState st)
        => st.Error is not null ? $"{Key(d)}: {st.Error}"
         : st.Strip is { } k ? $"{Key(d)}: {k.Model} {k.Firmware} · {st.Transport?.Name} · {k.Outlets.Count} outlets"
         : $"{Key(d)}: not read yet";

    public async Task<(bool Ok, string Detail)> ProbeAsync(Config cfg, CancellationToken ct)
    {
        var s = Current(cfg);
        var active = Active(s).ToList();
        if (active.Count == 0) return (false, "No device is configured.");
        var lines = new List<string>();
        var ok = true;
        foreach (var d in active)
        {
            var state = new StripState();
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(s.TimeoutSeconds, 1, 60)));
                state.Strip = await WithTransportAsync(d, state,
                    async t => KasaWire.ParseSysInfo(await t.SendAsync(KasaWire.SysInfo, timeout.Token)), timeout.Token);
                state.Error = null;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex) { state.Error = Describe(d, ex, s.TimeoutSeconds, state); ok = false; }
            finally { state.Transport?.Dispose(); }
            lines.Add(Line(d, state));
        }
        return (ok, string.Join("; ", lines));
    }
}
