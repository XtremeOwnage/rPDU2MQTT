using rPDU2MQTT.Classes;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Models.Config.Schemas;
using rPDU2MQTT.Services.Gui;
using rPDU2MQTT.Startup;
using Xunit;

namespace rPDU2MQTT.Tests;

public class ConfigSchemaTests
{
    [Fact]
    public void Build_ProducesTopLevelSections()
    {
        var schema = ConfigSchema.Build();
        var keys = schema.Select(n => n.Key).ToHashSet();

        Assert.Contains("MQTT", keys);
        Assert.Contains("Pdus", keys);
        Assert.Contains("Gui", keys);
        Assert.All(schema, n => Assert.False(string.IsNullOrEmpty(n.Label)));
    }

    [Fact]
    public void EmonCmsFeedTypes_Json_DeserializesLegacyStringForm_AndObjectForm()
    {
        // v1 stored Types as bare strings; existing persisted config must still load (#163 rework).
        var legacy = ConfigSchema.FromJson("""{"EmonCMS":{"Feeds":{"Types":["realpower","energy"]}}}""");
        Assert.Contains(legacy.EmonCMS.Feeds.Types, t => t.Type == "realpower");
        Assert.Contains(legacy.EmonCMS.Feeds.Types, t => t.Type == "energy");
        Assert.All(legacy.EmonCMS.Feeds.Types, t => Assert.Null(t.Engine));   // inherit the Feeds-level default

        // Daily is read and dropped: daily energy is a type of its own now.
        var obj = ConfigSchema.FromJson("""{"EmonCMS":{"Feeds":{"Types":[{"Type":"energy","Daily":true,"IntervalSeconds":30,"Suffix":"_kwh"}]}}}""");
        var only = Assert.Single(obj.EmonCMS.Feeds.Types, t => t.Type == "energy");
        Assert.Equal(30, only.IntervalSeconds);
        Assert.Equal("_kwh", only.Suffix);
        Assert.True(only.Enabled);
    }

    [Fact]
    public void EmonCmsFeedTypes_Yaml_DeserializesLegacyStringForm_AndObjectForm()
    {
        var legacy = rPDU2MQTT.Startup.YamlConfigLoader.DeserializeString(
            "EmonCMS:\n  Feeds:\n    Types:\n      - realpower\n      - energy\n");
        Assert.Contains(legacy.EmonCMS.Feeds.Types, t => t.Type == "realpower");
        Assert.Contains(legacy.EmonCMS.Feeds.Types, t => t.Type == "energy");

        var obj = rPDU2MQTT.Startup.YamlConfigLoader.DeserializeString(
            "EmonCMS:\n  Feeds:\n    Types:\n      - Type: energy\n        Daily: true\n        IntervalSeconds: 30\n");
        var only = Assert.Single(obj.EmonCMS.Feeds.Types, t => t.Type == "energy");
        Assert.Equal(30, only.IntervalSeconds);
        Assert.Equal("_energy", only.Suffix);
    }

    [Fact]
    public void Build_ConnectionScheme_IsADropdownWithABlankChoice()
    {
        // Pdus (dictionary) -> PduConfig -> Connection -> Scheme should render as an enum (#176).
        var pdus = ConfigSchema.Build().Single(n => n.Key == "Pdus");
        var connection = pdus.ValueSchema!.Properties!.Single(n => n.Key == "Connection");
        var scheme = connection.Properties!.Single(n => n.Key == "Scheme");

        Assert.Equal("enum", scheme.Type);
        // Optional field: a leading blank keeps "unset" (auto scheme from the port) selectable.
        Assert.Equal(new[] { "", "http", "https" }, scheme.EnumValues);
    }

    [Fact]
    public void Build_MqttScheme_IsADropdownOfBrokerSchemes()
    {
        // MQTT -> Connection -> Scheme must offer the broker vocabulary, not http/https (#189).
        var mqtt = ConfigSchema.Build().Single(n => n.Key == "MQTT");
        var connection = mqtt.Properties!.Single(n => n.Key == "Connection");
        var scheme = connection.Properties!.Single(n => n.Key == "Scheme");

        Assert.Equal("enum", scheme.Type);
        Assert.Equal(new[] { "", "mqtt", "mqtts", "ws", "wss" }, scheme.EnumValues);
        // The override must not leave a second, http/https-flavoured Scheme node behind.
        Assert.Single(connection.Properties!, n => n.Key == "Scheme");
    }

    [Theory]
    [InlineData("mqtt", null, 1883, false, false)]
    [InlineData("mqtts", null, 8883, true, false)]
    [InlineData("ws", null, 8000, false, true)]
    [InlineData("wss", null, 8884, true, true)]
    [InlineData("mqtts", 9999, 9999, true, false)]   // an explicit port still wins over the scheme default
    public void MqttConnection_ResolvesPortAndTransportFromScheme(string scheme, int? port, int expectedPort, bool tls, bool ws)
    {
        var conn = new MqttConnection { Host = "broker.example.com", Scheme = scheme, Port = port };

        Assert.Equal(expectedPort, conn.ResolvedPort);
        Assert.Equal(tls, conn.UsesTls);
        Assert.Equal(ws, conn.UsesWebSockets);
    }

    [Theory]
    [InlineData(1883, "mqtt", false)]
    [InlineData(8883, "mqtts", true)]
    [InlineData(8884, "wss", true)]
    [InlineData(1234, "mqtt", false)]   // an unrecognized port stays plain, as it behaved before #189
    public void MqttConnection_InfersSchemeFromPort_WhenUnset(int port, string expected, bool tls)
    {
        // Configs written before the Scheme field existed only set Host/Port; a broker on 8883 must
        // still get TLS rather than silently connecting in plaintext.
        var conn = new MqttConnection { Host = "broker.example.com", Port = port };

        Assert.Equal(expected, conn.EffectiveScheme);
        Assert.Equal(tls, conn.UsesTls);
        Assert.Equal(port, conn.ResolvedPort);
    }

    [Fact]
    public void MqttConnection_DerivedProperties_AreNotSerialized()
    {
        // EffectiveScheme/UsesTls/ResolvedPort are computed; they must not leak into the CR spec or YAML.
        var cfg = new Config();
        cfg.MQTT.Connection.Host = "broker.example.com";
        cfg.MQTT.Connection.Scheme = "mqtts";

        foreach (var derived in new[] { "EffectiveScheme", "UsesTls", "UsesWebSockets", "ResolvedPort" })
        {
            Assert.DoesNotContain(derived, ConfigSchema.ToJson(cfg));
            Assert.DoesNotContain(derived, ConfigSchema.ToYaml(cfg));
        }

        // The scheme itself still round-trips.
        Assert.Equal("mqtts", ConfigSchema.FromJson(ConfigSchema.ToJson(cfg)).MQTT.Connection.Scheme);
    }

    [Fact]
    public void MqttScheme_RoundTripsThroughYaml()
    {
        var cfg = YamlConfigLoader.DeserializeString(
            "MQTT:\n  Connection:\n    Host: broker.example.com\n    Scheme: wss\n");

        Assert.Equal("wss", cfg.MQTT.Connection.Scheme);
        Assert.Equal(8884, cfg.MQTT.Connection.ResolvedPort);
        Assert.True(cfg.MQTT.Connection.UsesWebSockets);
    }

    [Fact]
    public void ApiKey_IsReadFromTheEnvironment()
    {
        // Api.ApiKey is stripped by RedactSecrets, so without an env path it could not be supplied at
        // all under the Kubernetes config source (#190).
        try
        {
            Environment.SetEnvironmentVariable("RPDU2MQTT_API_KEY", "from-env");
            Assert.Equal("from-env", YamlConfigLoader.Initialize(new Config()).Api.ApiKey);
        }
        finally
        {
            Environment.SetEnvironmentVariable("RPDU2MQTT_API_KEY", null);
        }
    }

    [Fact]
    public void ApiKey_FileVariantTakesPrecedence_LikeOtherSecrets()
    {
        var path = Path.GetTempFileName();
        try
        {
            File.WriteAllText(path, "from-file\n");   // trailing newline must be trimmed
            Environment.SetEnvironmentVariable("RPDU2MQTT_API_KEY", "from-env");
            Environment.SetEnvironmentVariable("RPDU2MQTT_API_KEY_FILE", path);
            Assert.Equal("from-file", YamlConfigLoader.Initialize(new Config()).Api.ApiKey);
        }
        finally
        {
            Environment.SetEnvironmentVariable("RPDU2MQTT_API_KEY", null);
            Environment.SetEnvironmentVariable("RPDU2MQTT_API_KEY_FILE", null);
            File.Delete(path);
        }
    }

    [Fact]
    public void Build_OverrideDevicesAndOutletsExposeMakeAndModel()
    {
        var overrides = ConfigSchema.Build().Single(n => n.Key == "Overrides");
        var deviceVal = overrides.Properties!.Single(n => n.Key == "Devices").ValueSchema!;
        Assert.Contains("Make", deviceVal.Properties!.Select(n => n.Key));
        Assert.Contains("Model", deviceVal.Properties!.Select(n => n.Key));

        var outletVal = deviceVal.Properties!.Single(n => n.Key == "Outlets").ValueSchema!;
        Assert.Contains("Make", outletVal.Properties!.Select(n => n.Key));
        Assert.Contains("Model", outletVal.Properties!.Select(n => n.Key));
    }

    [Fact]
    public void OverrideMakeModel_JsonRoundTrips()
    {
        var cfg = new Config();
        cfg.Overrides.Devices["DEV"] = new DeviceOverride { Outlets = { [1] = new EntityOverride { Make = "Dell", Model = "PowerEdge R730xd" } } };

        var back = ConfigSchema.FromJson(ConfigSchema.ToJson(cfg));
        var outlet = back.Overrides.Devices["DEV"]!.Outlets[1]!;

        Assert.Equal("Dell", outlet.Make);
        Assert.Equal("PowerEdge R730xd", outlet.Model);
    }

    [Fact]
    public void MqttLastWill_DefaultsTrue_AndRoundTrips()
    {
        Assert.True(new Config().MQTT.LastWill);

        var cfg = new Config();
        cfg.MQTT.LastWill = false;
        var back = ConfigSchema.FromJson(ConfigSchema.ToJson(cfg));
        Assert.False(back.MQTT.LastWill);

        var mqtt = ConfigSchema.Build().Single(n => n.Key == "MQTT");
        Assert.Contains("LastWill", mqtt.Properties!.Select(n => n.Key));
    }

    [Fact]
    public void EnergyFlow_SurvivesTheSaveThenReloadRoundTrip()
    {
        // The GUI saves a hierarchy edit and the app re-reads it live (config.EnergyFlow = source.Load()),
        // which only reflects the change if EnergyFlow survives the exact serialization path: the browser
        // posts JSON -> the endpoint parses it -> SaveAsync writes YAML -> Load() parses YAML back.
        var posted = new Config();
        posted.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "gridboss", Label = "Grid Boss", Value = 1234 });
        posted.EnergyFlow.Links.Add(new EnergyFlowLink { From = "grid", To = "gridboss" });
        posted.EnergyFlow.Links.Add(new EnergyFlowLink { From = "gridboss", To = "main_panel" });

        var parsed = ConfigSchema.FromJson(ConfigSchema.ToJson(posted));   // browser -> endpoint
        var yaml = ConfigSchema.ToYaml(parsed);                            // endpoint -> disk (SaveAsync)
        var reloaded = YamlConfigLoader.DeserializeString(yaml);           // disk -> memory (Load)

        var node = Assert.Single(reloaded.EnergyFlow.Nodes);
        Assert.Equal("gridboss", node.Id);
        Assert.Equal("Grid Boss", node.Label);
        Assert.Equal(1234, node.Value);
        Assert.Equal(2, reloaded.EnergyFlow.Links.Count);
        Assert.Contains(reloaded.EnergyFlow.Links, l => l.From == "grid" && l.To == "gridboss");
        Assert.Contains(reloaded.EnergyFlow.Links, l => l.From == "gridboss" && l.To == "main_panel");
    }

    [Fact]
    public void EnergyFlowSources_SurviveTheSaveThenReloadRoundTrip()
    {
        // Same path as above, for the live value bindings (#205). The GUI is the only way to set these, so
        // if they don't survive JSON -> YAML -> load, a bound topic silently disappears on save.
        var posted = new Config();
        posted.EnergyFlow.Nodes.Add(new EnergyFlowNode
        {
            Id = "solar",
            Label = "Solar",
            Sources =
            {
                new EnergyFlowSource { Type = "mqtt", Topic = "solar_assistant/inverter_1/pv_power/state", Metric = "realpower" },
                new EnergyFlowSource { Type = "mqtt", Topic = "solar_assistant/inverter_1/pv_energy/state", Metric = "energy", JsonField = "value", Scale = 0.001, StaleAfterSeconds = 0 },
            },
        });

        var parsed = ConfigSchema.FromJson(ConfigSchema.ToJson(posted));
        var yaml = ConfigSchema.ToYaml(parsed);
        var reloaded = YamlConfigLoader.DeserializeString(yaml);

        var node = Assert.Single(reloaded.EnergyFlow.Nodes);
        Assert.Equal(2, node.Sources.Count);

        var power = Assert.Single(node.Sources, s => s.Metric == "realpower");
        Assert.Equal("mqtt", power.Type);
        Assert.Equal("solar_assistant/inverter_1/pv_power/state", power.Topic);
        Assert.Equal(1.0, power.Scale);                 // default survives
        Assert.Equal(900, power.StaleAfterSeconds);     // default survives

        var energy = Assert.Single(node.Sources, s => s.Metric == "energy");
        Assert.Equal("value", energy.JsonField);
        Assert.Equal(0.001, energy.Scale);
        Assert.Equal(0, energy.StaleAfterSeconds);      // an explicit 0 must not be lost to the default
    }

    [Fact]
    public void EnergyFlow_LegacyMqttBindings_StillDeserializeAndCountAsSources()
    {
        // Pre-Sources configs wrote the bindings under 'Mqtt:'. They must still load and be visible via
        // AllSources() so a topic bound before the rename keeps feeding the graph.
        var yaml = """
        EnergyFlow:
          Nodes:
          - Id: solar
            Label: Solar
            Mqtt:
            - Topic: solar_assistant/inverter_1/pv_power/state
              Metric: realpower
        """;

        var reloaded = YamlConfigLoader.DeserializeString(yaml);
        var node = Assert.Single(reloaded.EnergyFlow.Nodes);

        var src = Assert.Single(node.AllSources());
        Assert.Equal("mqtt", src.Type);   // legacy entries are implicitly Type 'mqtt'
        Assert.Equal("solar_assistant/inverter_1/pv_power/state", src.Topic);
    }

    [Fact]
    public void Build_UsesFriendlyDisplayNamesAndHelpText()
    {
        // PDU settings now live under the Pdus instance map; the per-instance schema is its ValueSchema.
        var pdus = ConfigSchema.Build().Single(n => n.Key == "Pdus");
        var pdu = pdus.ValueSchema!;
        var actions = pdu.Properties!.Single(n => n.Key == "ActionsEnabled");

        // Key stays the config field; Label is the friendly GUI title from [Display(Name)].
        Assert.Equal("Enable Write Actions", actions.Label);
        Assert.False(string.IsNullOrWhiteSpace(actions.Description));
        Assert.All(pdu.Properties!, p => Assert.False(string.IsNullOrWhiteSpace(p.Description)));
    }

    [Fact]
    public void Build_ClassifiesScalarTypes()
    {
        var mqtt = ConfigSchema.Build().Single(n => n.Key == "MQTT");
        Assert.Equal("object", mqtt.Type);

        var keepAlive = mqtt.Properties!.Single(n => n.Key == "KeepAlive");
        Assert.Equal("int", keepAlive.Type);

        var parentTopic = mqtt.Properties!.Single(n => n.Key == "ParentTopic");
        Assert.Equal("string", parentTopic.Type);
        Assert.True(parentTopic.Required);
    }

    [Fact]
    public void Build_MarksPasswordFields()
    {
        var gui = ConfigSchema.Build().Single(n => n.Key == "Gui");
        var password = gui.Properties!.Single(n => n.Key == "Password");
        Assert.Equal("password", password.Type);
    }

    [Fact]
    public void Build_MarksOidcClientSecretAsPassword()
    {
        var gui = ConfigSchema.Build().Single(n => n.Key == "Gui");
        var oidc = gui.Properties!.Single(n => n.Key == "Oidc");
        var secret = oidc.Properties!.Single(n => n.Key == "ClientSecret");
        Assert.Equal("password", secret.Type);
    }

    [Fact]
    public void RedactSecrets_ClearsOidcClientSecret()
    {
        var cfg = new Config();
        cfg.Gui.Oidc.ClientSecret = "shh";
        Assert.Null(ConfigSchema.RedactSecrets(cfg).Gui.Oidc.ClientSecret);
    }

    [Fact]
    public void Build_TreatsOverridesDevicesAsDictionary()
    {
        var overrides = ConfigSchema.Build().Single(n => n.Key == "Overrides");
        var devices = overrides.Properties!.Single(n => n.Key == "Devices");
        Assert.Equal("dictionary", devices.Type);
        Assert.NotNull(devices.ValueSchema);
        Assert.Equal("object", devices.ValueSchema!.Type);
    }

    [Fact]
    public void JsonRoundTrip_PreservesValues()
    {
        var cfg = new Config();
        cfg.MQTT.ParentTopic = "homelab";
        cfg.MQTT.KeepAlive = 90;
        cfg.Gui.Enabled = true;
        cfg.Gui.Port = 9090;

        var json = ConfigSchema.ToJson(cfg);
        var back = ConfigSchema.FromJson(json);

        Assert.Equal("homelab", back.MQTT.ParentTopic);
        Assert.Equal(90, back.MQTT.KeepAlive);
        Assert.True(back.Gui.Enabled);
        Assert.Equal(9090, back.Gui.Port);
    }

    [Fact]
    public void ToYaml_EmitsAliasedKeys()
    {
        var cfg = new Config();
        cfg.MQTT.ParentTopic = "homelab";

        var yaml = ConfigSchema.ToYaml(cfg);

        // YAML uses the model's aliases (e.g. HomeAssistant, not HASS).
        Assert.Contains("MQTT:", yaml);
        Assert.Contains("HomeAssistant:", yaml);
        Assert.Contains("homelab", yaml);
    }

    /// <summary>
    /// The rig's saved config lists realpower, energy, voltage, frequency and current — no energy_d, which
    /// did not exist when it was written. The list is fixed and the GUI offers no Add, so a type missing
    /// from the document is a type nobody can ever reach. Every supported one is present after a load.
    /// </summary>
    [Fact]
    public void EmonCmsFeedTypes_ATypeMissingFromASavedConfig_IsFilledInFromItsDefaults()
    {
        var cfg = ConfigSchema.FromJson("""
            {"EmonCMS":{"Feeds":{"Types":[
              {"Type":"realpower"},{"Type":"energy","Daily":true},
              {"Type":"voltage"},{"Type":"frequency"},{"Type":"current"}]}}}
            """);

        var types = cfg.EmonCMS.Feeds.Types;
        Assert.Equal(EmonCmsFeedsConfig.Supported, types.Select(t => t.Type).ToList());

        var daily = Assert.Single(types, t => t.Type == "energy_d");
        Assert.True(daily.Enabled);
        Assert.Equal(EmonCmsCalculation.ForceEmonCms, daily.Calculation);   // EmonCMS owns the day boundary
        Assert.Equal("_energy_d", daily.Suffix);
        Assert.Equal("kWh", daily.Units);
        Assert.Equal(86400, daily.IntervalSeconds);   // a day, not the 10s base interval
    }

    /// <summary>What the document already said is kept; only the gaps are filled.</summary>
    [Fact]
    public void EmonCmsFeedTypes_CompletingTheList_DoesNotRewriteWhatWasConfigured()
    {
        var cfg = ConfigSchema.FromJson("""
            {"EmonCMS":{"Feeds":{"Types":[{"Type":"energy","Suffix":"_kwh","IntervalSeconds":30,"Enabled":false}]}}}
            """);

        var energy = Assert.Single(cfg.EmonCMS.Feeds.Types, t => t.Type == "energy");
        Assert.Equal("_kwh", energy.Suffix);
        Assert.Equal(30, energy.IntervalSeconds);
        Assert.False(energy.Enabled);
        Assert.Equal(EmonCmsFeedsConfig.Supported.Count, cfg.EmonCMS.Feeds.Types.Count);
    }

    [Fact]
    public void ASettingOutsideItsRange_IsRefused_AndTheDefaultsAreNot()
    {
        var schema = ConfigSchema.Build();
        Assert.Empty(ConfigSchema.RangeErrors(schema, ConfigSchema.ToJson(new Config())));
        Assert.Equal(["Yearly retention (days) must be at least 731."],
            ConfigSchema.RangeErrors(schema, """{"History":{"LocalYearKeepDays":30,"LocalRawKeepDays":7}}"""));
        Assert.Equal(["Slots must be 200 or less."],
            ConfigSchema.RangeErrors(schema, """{"EnergyFlow":{"Panels":[{"Id":"a","Slots":900},{"Id":"b","Slots":42}]}}"""));
        Assert.Single(ConfigSchema.RangeErrors(schema, """{"Pdus":{"rack":{"PollInterval":0}}}"""));
    }
}
