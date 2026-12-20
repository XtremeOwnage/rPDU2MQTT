using System.Text.Json;
using Microsoft.Extensions.Hosting;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core;
using rPDU2MQTT.Startup.ConfigSources;

namespace rPDU2MQTT.Services.Kubernetes;

/// <summary>Applies RpduConfig spec changes live; restarts only for listening ports or GUI auth.</summary>
public sealed class KubernetesConfigWatcher : IHostedService, IDisposable
{
    private readonly KubernetesConfigSource source;
    private readonly IHostApplicationLifetime lifetime;
    private readonly Config config;
    private readonly Core.Integrations.IPduInstances instances;
    private readonly MqttReconfigurator mqtt;
    private readonly HostRole roles;
    private readonly PeriodicTimer timer = new(TimeSpan.FromSeconds(30));
    private readonly CancellationTokenSource stoppingCts = new();
    private Task loop = Task.CompletedTask;
    private string? baselineSpec;
    private readonly Core.Integrations.IntegrationRegistry? integrations;

    public KubernetesConfigWatcher(KubernetesConfigSource source, IHostApplicationLifetime lifetime, Config config, Core.Integrations.IPduInstances instances, MqttReconfigurator mqtt, HostRole roles,
                                   Core.Integrations.IntegrationRegistry? integrations = null)
    {
        this.integrations = integrations;
        this.source = source;
        this.lifetime = lifetime;
        this.config = config;
        this.instances = instances;
        this.mqtt = mqtt;
        this.roles = roles;
    }

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        try { baselineSpec = await source.ReadSpecRawAsync(cancellationToken); }
        catch (Exception ex) { Log.Debug($"Config watcher could not read baseline spec: {ex.Message}"); }
        loop = RunAsync(stoppingCts.Token);
    }

    private async Task RunAsync(CancellationToken ct)
    {
        while (await SafeWaitAsync(ct))
        {
            try
            {
                var current = await source.ReadSpecRawAsync(ct);
                if (baselineSpec is null || string.Equals(current, baselineSpec, StringComparison.Ordinal))
                    continue;

                var reloaded = source.Load();
                if (RequiresRestart(config, reloaded))
                {
                    Log.Information("RpduConfig spec changed in a way that needs a restart (connection/ports/auth); restarting to apply it.");
                    rPDU2MQTT.Core.SelfRestart.Mark("config change requiring a restart");
                    lifetime.StopApplication();
                    return;
                }

                await ApplyLive(reloaded);
                baselineSpec = current;
                Log.Information("RpduConfig spec changed; applied live without a restart.");
            }
            catch (OperationCanceledException) { break; }
            catch (Exception ex) { Log.Warning($"Config watcher could not apply the change live ({ex.Message}); leaving the running config in place."); }
        }
    }

    /// <summary>Copy the live-readable sections into the shared config, and reconcile pollers on the worker.</summary>
    private async Task ApplyLive(Config reloaded)
    {
        config.Overrides = reloaded.Overrides;
        config.EnergyFlow = reloaded.EnergyFlow;
        config.EmonCMS = reloaded.EmonCMS;
        config.HASS = reloaded.HASS;
        config.Prometheus = reloaded.Prometheus;
        config.Debug = reloaded.Debug;
        config.Pdus = reloaded.Pdus;
        config.MQTT = reloaded.MQTT;
        config.Operator = reloaded.Operator;
        var livePlugins = (integrations?.All ?? []).Where(i => i is Core.Integrations.ILivePluginSettings).Select(i => i.Id).ToList();
        if (livePlugins.Count > 0)
            config.Plugins = Gui.ConfigApply.WithPluginSections(config.Plugins, reloaded.Plugins, livePlugins);

        await mqtt.ApplyAsync(stoppingCts.Token);

        if (roles.HasFlag(HostRole.Worker))
            await instances.ReconcileAsync();
    }

    /// <summary>True when a setting bound at startup changed (listening ports, GUI auth).</summary>
    public static bool RequiresRestart(Config live, Config reloaded)
        => Critical(live) != Critical(reloaded);

    private static string Critical(Config c) => JsonSerializer.Serialize(new
    {
        c.Gui,
        c.Api,
        HealthPort = c.Health.Port,
        HealthEnabled = c.Health.Enabled,
        PromPort = c.Prometheus.Port,
    });


    private async Task<bool> SafeWaitAsync(CancellationToken ct)
    {
        try { return await timer.WaitForNextTickAsync(ct); }
        catch (OperationCanceledException) { return false; }
    }

    public async Task StopAsync(CancellationToken cancellationToken)
    {
        await stoppingCts.CancelAsync();
        await Task.WhenAny(loop, Task.Delay(Timeout.Infinite, cancellationToken));
    }

    public void Dispose()
    {
        stoppingCts.Dispose();
        timer.Dispose();
    }
}
