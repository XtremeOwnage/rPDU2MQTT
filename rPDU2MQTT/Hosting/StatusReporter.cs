using HiveMQtt.Client;
using Microsoft.Extensions.Hosting;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core;
using rPDU2MQTT.Core.Status;
using Kind = rPDU2MQTT.Core.Status.StatusBoard.ComponentKind;
using rPDU2MQTT.Services;

namespace rPDU2MQTT.Hosting;

/// <summary>Reports the state of each Status-board component this process can see.</summary>
public sealed class StatusReporter : BackgroundService
{
    private readonly Config config;
    private readonly Core.Status.StatusBoard board;
    private readonly Core.Integrations.IntegrationRegistry? registry;
    private readonly Core.Integrations.IntegrationStatus? integrationStatus;
    private readonly IHiveMQClient mqtt;
    private readonly ISnapshotCache snapshots;
    private readonly ProcessIdentity self;
    private readonly Core.Flow.CacheHealth? cacheHealth;
    private readonly Core.Startup.ConfigurationFaults? faults;
    private readonly Services.ICacheClient? cacheProbe;
    private readonly Core.Flow.IMeasurementHistory? history;
    private readonly LeaderState? leader;
    private readonly Core.Integrations.IPduInstances? pdus;
    private readonly Core.History.LocalSeriesStore? localHistory;
    // Checked once a minute.
    private IReadOnlyList<Core.StorageUse>? storage;
    private DateTime storageCheckedUtc = DateTime.MinValue;

    public StatusReporter(Config config, IHiveMQClient mqtt, ISnapshotCache snapshots, ProcessIdentity self, Core.Flow.CacheHealth? cacheHealth = null, Core.Startup.ConfigurationFaults? faults = null, Services.ICacheClient? cacheProbe = null, Core.Flow.IMeasurementHistory? history = null, Core.Integrations.IntegrationRegistry? registry = null, Core.Integrations.IntegrationStatus? integrationStatus = null, Core.Status.StatusBoard? statusBoard = null, Core.History.LocalSeriesStore? localHistory = null, LeaderState? leader = null, Core.Integrations.IPduInstances? pdus = null)
    {
        this.config = config;
        board = statusBoard ?? new Core.Status.StatusBoard();
        this.registry = registry;
        this.integrationStatus = integrationStatus;
        this.mqtt = mqtt;
        this.snapshots = snapshots;
        this.self = self;
        this.cacheHealth = cacheHealth;
        this.faults = faults;
        this.cacheProbe = cacheProbe;
        this.history = history;
        this.localHistory = localHistory;
        this.leader = leader;
        this.pdus = pdus;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken); } catch (OperationCanceledException) { return; }

        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(10));
        do
        {
            try { await ReportAsync(); }
            catch (Exception ex) { Serilog.Log.Debug($"Status reporter: {ex.Message}"); }
        }
        while (await Core.Ticks.Next(timer, stoppingToken));
    }

    private async Task ReportAsync()
    {
        board.Report("mqtt", Kind.Broker, new ComponentReport
        {
            Ok = mqtt.IsConnected(),
            Detail = $"{mqtt.Options.Host}:{mqtt.Options.Port}",
        });

        var latest = snapshots.All.ToDictionary(s => s.InstanceId, StringComparer.OrdinalIgnoreCase);
        foreach (var id in (pdus?.All.Keys ?? []).Union(latest.Keys, StringComparer.OrdinalIgnoreCase))
            board.Report($"pdu:{id}", Kind.Device, new ComponentReport
        {
                Title = $"PDU · {id}",
                EventUtc = latest.TryGetValue(id, out var s) ? s.TimestampUtc : null,
                IntervalSeconds = config.Pdus.TryGetValue(id, out var pc) ? pc.PollInterval : 30,
                Detail = "Waiting for the first poll",
            });

        foreach (var integration in registry?.All ?? [])
            if (!string.Equals(integration.Id, "mqtt", StringComparison.OrdinalIgnoreCase))
                ReportIntegration(integration);

        if (config.Cache.Enabled) cacheProbe?.Ping();
        board.Report("cache", Kind.Cache, new ComponentReport
        {
            Enabled = config.Cache.Enabled,
            Ok = config.Cache.Enabled ? (cacheHealth?.Attempted == true ? cacheHealth.Reachable : null) : null,
            Detail = config.Cache.Enabled
                ? (cacheHealth?.Reachable == false ? (cacheHealth.Error ?? "no connection") : config.Cache.Connection)
                : "Energy totals kept in a local file",
        });

        var historyOk = history is null ? (bool?)null : null;
        var historyDetail = config.History.Enabled ? config.History.Provider : "Flow and Energy show live values only";
        if (config.History.Enabled && history is not null)
        {
            try
            {
                var probe = await history.ProbeAsync(CancellationToken.None);
                historyOk = probe.Ok;
                historyDetail = $"{history.Id} · {probe.Detail}";
            }
            catch (Exception ex) { historyOk = false; historyDetail = ex.Message; }
        }
        board.Report("history", Kind.History, new ComponentReport
        {
            Enabled = config.History.Enabled,
            Ok = config.History.Enabled ? historyOk : null,
            Title = history?.Id is { Length: > 0 } h ? $"History · {h}" : "History",
            Detail = historyDetail,
        });

        ReportStorage();

        board.Report($"node:{self.Id}", Kind.Process, new ComponentReport
        {
            Title = $"Node · {self.Host}",
            Detail = $"{self.RoleLabel}{LeaseRole()} · v{self.Version}",
            EventUtc = self.StartedUtc,
        });
    }
    /// <summary>The directories this process writes to, judged by the one in the worst shape.</summary>
    private void ReportStorage()
    {
        if (storage is null || DateTime.UtcNow - storageCheckedUtc > TimeSpan.FromMinutes(1))
        {
            storage = Core.StorageUsage.Locations(config, localHistory?.Root, global::rPDU2MQTT.Plugins.PluginLoader.DefaultDirectory, count: false);
            storageCheckedUtc = DateTime.UtcNow;
        }

        var worst = Core.StorageUsage.Worst(storage);
        var state = worst is null ? Core.StorageState.Ok : Core.StorageUsage.StateOf(worst);
        board.Report("storage", Kind.Storage, new ComponentReport
        {
            Enabled = worst is not null,
            Ok = state is not (Core.StorageState.Missing or Core.StorageState.ReadOnly),
            Detail = worst is null ? "Nothing is written to disk by this process" : Core.StorageUsage.Describe(worst),
            FreeBytes = worst is { MustWrite: true } ? worst.FreeBytes : 0,
            TotalBytes = worst is { MustWrite: true } ? worst.TotalBytes : 0,
        });
    }

    /// <summary>Under a leader lease (#506), whether this node is the one producing, and why not.</summary>
    private string LeaseRole() => leader is not { Coordinated: true } ? ""
        : leader.IsLeader ? " · leader"
        : leader.StandbyReason is { } why ? $" · standby ({why})" : " · standby";

    /// <summary>Report one integration's own verdict.</summary>
    private void ReportIntegration(Core.Integrations.IIntegration integration)
    {
        var last = integrationStatus?.For(integration.Id);
        var health = Core.Integrations.IntegrationHealthDefaults.For(integration, config, last);
        board.Report(integration.Id, Kind.Integration,
            StatusBoard.From(health, integration.DisplayName, last?.Count ?? 0, last?.LastSuccessUtc));
    }

}
