namespace rPDU2MQTT.Plugin.Eg4;

/// <summary>A value read from the inverter's input registers.</summary>
/// <param name="Period">An energy counter the inverter resets each day.</param>
public sealed record Eg4Field(string Name, string Label, string Metric, string Unit, int[] Registers,
    Func<Func<int, int>, double> Read, bool Period = false);

/// <summary>Input registers (function 0x04) of EG4 hybrid and LuxPower inverters. Source: pylxpweb (MIT), checked against lxp-bridge.</summary>
public static class Eg4Fields
{
    public static IReadOnlyList<Eg4Field> All { get; } = Build();

    private static readonly Dictionary<string, Eg4Field> ByName =
        All.ToDictionary(f => f.Name, StringComparer.OrdinalIgnoreCase);

    public static Eg4Field? Find(string? name) => name is not null && ByName.TryGetValue(name.Trim(), out var f) ? f : null;

    /// <summary>The field set of a device model.</summary>
    public static IReadOnlyList<Eg4Field> For(bool gridBoss) => gridBoss ? Eg4GridBossFields.All : All;

    public static Eg4Field? Find(bool gridBoss, string? name) => gridBoss ? Eg4GridBossFields.Find(name) : Find(name);

    private static List<Eg4Field> Build()
    {
        var list = new List<Eg4Field>();

        void U16(string name, string label, string metric, string unit, int reg, double scale = 1, bool period = false)
            => list.Add(new(name, label, metric, unit, [reg], r => r(reg) / scale, period));
        void S16(string name, string label, string metric, string unit, int reg, double scale = 1)
            => list.Add(new(name, label, metric, unit, [reg], r => (short)r(reg) / scale));
        void U32(string name, string label, string metric, string unit, int reg, double scale)
            => list.Add(new(name, label, metric, unit, [reg, reg + 1], r => ((uint)r(reg + 1) << 16 | (uint)r(reg)) / scale));

        U16("pv1_power", "PV1 power", "realpower", "W", 7);
        U16("pv2_power", "PV2 power", "realpower", "W", 8);
        U16("pv3_power", "PV3 power", "realpower", "W", 9);
        list.Add(new("pv_power", "PV power", "realpower", "W", [7, 8, 9], r => r(7) + r(8) + r(9)));
        U16("pv1_voltage", "PV1 voltage", "voltage", "V", 1, 10);
        U16("pv2_voltage", "PV2 voltage", "voltage", "V", 2, 10);
        U16("pv3_voltage", "PV3 voltage", "voltage", "V", 3, 10);
        for (var i = 0; i < 3; i++)
        {
            int p = 7 + i, v = 1 + i;
            list.Add(new($"pv{i + 1}_current", $"PV{i + 1} current (power ÷ voltage)", "current", "A", [p, v],
                r => r(v) == 0 ? 0 : r(p) / (r(v) / 10.0)));
        }

        U16("battery_charge_power", "Battery charge power", "realpower", "W", 10);
        U16("battery_discharge_power", "Battery discharge power", "realpower", "W", 11);
        list.Add(new("battery_power", "Battery power (+ discharge, − charge)", "realpower", "W", [10, 11], r => r(11) - r(10)));
        U16("battery_voltage", "Battery voltage", "voltage", "V", 4, 10);
        S16("battery_current", "Battery current (BMS)", "current", "A", 98, 10);
        list.Add(new("battery_soc", "Battery SOC", "soc", "%", [5], r => r(5) & 0xFF));
        list.Add(new("battery_soh", "Battery SOH", "percent", "%", [5], r => r(5) >> 8));

        U16("grid_import_power", "Grid import power", "realpower", "W", 27);
        U16("grid_export_power", "Grid export power", "realpower", "W", 26);
        list.Add(new("grid_power", "Grid power (+ import, − export)", "realpower", "W", [26, 27], r => r(27) - r(26)));
        U16("grid_import_power_l1", "Grid import power L1", "realpower", "W", 203);
        U16("grid_import_power_l2", "Grid import power L2", "realpower", "W", 204);
        U16("grid_export_power_l1", "Grid export power L1", "realpower", "W", 201);
        U16("grid_export_power_l2", "Grid export power L2", "realpower", "W", 202);
        U16("grid_voltage", "Grid voltage", "voltage", "V", 12, 10);
        U16("grid_voltage_l1", "Grid voltage L1", "voltage", "V", 193, 10);
        U16("grid_voltage_l2", "Grid voltage L2", "voltage", "V", 194, 10);
        U16("grid_frequency", "Grid frequency", "frequency", "Hz", 15, 100);

        U16("inverter_power", "Inverter power", "realpower", "W", 16);
        U16("inverter_power_l1", "Inverter power L1", "realpower", "W", 197);
        U16("inverter_power_l2", "Inverter power L2", "realpower", "W", 198);
        U16("rectifier_power", "Rectifier (AC charge) power", "realpower", "W", 17);
        U16("rectifier_power_l1", "Rectifier power L1", "realpower", "W", 199);
        U16("rectifier_power_l2", "Rectifier power L2", "realpower", "W", 200);
        U16("inverter_current", "Inverter RMS current", "current", "A", 18, 100);
        S16("load_power", "Load power", "realpower", "W", 170);
        U16("smart_load_power", "Smart load power", "realpower", "W", 232);
        U16("ac_couple_power", "AC couple power", "realpower", "W", 153);

        U16("eps_power", "Backup (EPS) power", "realpower", "W", 24);
        U16("eps_apparent_power", "Backup (EPS) apparent power", "apparentpower", "VA", 25);
        U16("eps_power_l1", "Backup (EPS) power L1", "realpower", "W", 129);
        U16("eps_power_l2", "Backup (EPS) power L2", "realpower", "W", 130);
        U16("eps_voltage", "Backup (EPS) voltage", "voltage", "V", 20, 10);
        U16("eps_voltage_l1", "Backup (EPS) voltage L1", "voltage", "V", 127, 10);
        U16("eps_voltage_l2", "Backup (EPS) voltage L2", "voltage", "V", 128, 10);
        U16("eps_frequency", "Backup (EPS) frequency", "frequency", "Hz", 23, 100);

        U16("generator_power", "Generator power", "realpower", "W", 123);
        U16("generator_voltage", "Generator voltage", "voltage", "V", 121, 10);
        U16("generator_frequency", "Generator frequency", "frequency", "Hz", 122, 100);

        U16("pv1_energy_today", "PV1 energy today", "energy", "kWh", 28, 10, true);
        U16("pv2_energy_today", "PV2 energy today", "energy", "kWh", 29, 10, true);
        U16("pv3_energy_today", "PV3 energy today", "energy", "kWh", 30, 10, true);
        list.Add(new("pv_energy_today", "PV energy today", "energy", "kWh", [28, 29, 30], r => (r(28) + r(29) + r(30)) / 10.0, true));
        U16("inverter_energy_today", "Inverter energy today", "energy", "kWh", 31, 10, true);
        U16("ac_charge_energy_today", "AC charge energy today", "energy", "kWh", 32, 10, true);
        U16("battery_charge_energy_today", "Battery charge energy today", "energy", "kWh", 33, 10, true);
        U16("battery_discharge_energy_today", "Battery discharge energy today", "energy", "kWh", 34, 10, true);
        U16("eps_energy_today", "Backup (EPS) energy today", "energy", "kWh", 35, 10, true);
        U16("grid_export_energy_today", "Grid export energy today", "energy", "kWh", 36, 10, true);
        U16("grid_import_energy_today", "Grid import energy today", "energy", "kWh", 37, 10, true);
        U16("load_energy_today", "Load energy today", "energy", "kWh", 171, 10, true);
        U16("generator_energy_today", "Generator energy today", "energy", "kWh", 124, 10, true);

        U32("pv1_energy_total", "PV1 energy total", "energy", "kWh", 40, 10);
        U32("pv2_energy_total", "PV2 energy total", "energy", "kWh", 42, 10);
        U32("pv3_energy_total", "PV3 energy total", "energy", "kWh", 44, 10);
        list.Add(new("pv_energy_total", "PV energy total", "energy", "kWh", [40, 41, 42, 43, 44, 45],
            r => (((uint)r(41) << 16 | (uint)r(40)) + ((uint)r(43) << 16 | (uint)r(42)) + ((uint)r(45) << 16 | (uint)r(44))) / 10.0));
        U32("inverter_energy_total", "Inverter energy total", "energy", "kWh", 46, 10);
        U32("ac_charge_energy_total", "AC charge energy total", "energy", "kWh", 48, 10);
        U32("battery_charge_energy_total", "Battery charge energy total", "energy", "kWh", 50, 10);
        U32("battery_discharge_energy_total", "Battery discharge energy total", "energy", "kWh", 52, 10);
        U32("eps_energy_total", "Backup (EPS) energy total", "energy", "kWh", 54, 10);
        U32("grid_export_energy_total", "Grid export energy total", "energy", "kWh", 56, 10);
        U32("grid_import_energy_total", "Grid import energy total", "energy", "kWh", 58, 10);
        U32("load_energy_total", "Load energy total", "energy", "kWh", 172, 10);
        U32("generator_energy_total", "Generator energy total", "energy", "kWh", 125, 10);

        S16("internal_temperature", "Internal temperature", "temperature", "°C", 64);
        U16("radiator_temperature_1", "Radiator temperature 1", "temperature", "°C", 65);
        U16("radiator_temperature_2", "Radiator temperature 2", "temperature", "°C", 66);
        U16("battery_temperature", "Battery temperature", "temperature", "°C", 67);

        return list;
    }

    /// <summary>The reads that cover <paramref name="registers"/>: one per 40-register block, never crossing a block.</summary>
    public static IReadOnlyList<(int Start, int Count)> Blocks(IEnumerable<int> registers)
        => registers.Distinct().GroupBy(r => r / 40)
            .OrderBy(g => g.Key)
            .Select(g => (g.Key * 40, g.Max() - g.Key * 40 + 1))
            .ToList();
}

/// <summary>GridBOSS input registers (function 0x04). Source: pylxpweb registers/gridboss.py (MIT).</summary>
public static class Eg4GridBossFields
{
    public static IReadOnlyList<Eg4Field> All { get; } = Build();

    private static readonly Dictionary<string, Eg4Field> ByName =
        All.ToDictionary(f => f.Name, StringComparer.OrdinalIgnoreCase);

    public static Eg4Field? Find(string? name) => name is not null && ByName.TryGetValue(name.Trim(), out var f) ? f : null;

    private static List<Eg4Field> Build()
    {
        var list = new List<Eg4Field>();

        void Legs(string name, string label, string metric, string unit, int l1, int l2, Func<int, double> read, bool sum, bool period = false)
        {
            list.Add(new($"{name}_l1", $"{label} L1", metric, unit, [l1], r => read(r(l1)), period));
            list.Add(new($"{name}_l2", $"{label} L2", metric, unit, [l2], r => read(r(l2)), period));
            if (sum) list.Add(new(name, label, metric, unit, [l1, l2], r => read(r(l1)) + read(r(l2)), period));
        }
        void Legs32(string name, string label, int l1, int l2)
        {
            double U32(Func<int, int> r, int reg) => ((uint)r(reg + 1) << 16 | (uint)r(reg)) / 10.0;
            list.Add(new($"{name}_l1", $"{label} L1", "energy", "kWh", [l1, l1 + 1], r => U32(r, l1)));
            list.Add(new($"{name}_l2", $"{label} L2", "energy", "kWh", [l2, l2 + 1], r => U32(r, l2)));
            list.Add(new(name, label, "energy", "kWh", [l1, l1 + 1, l2, l2 + 1], r => U32(r, l1) + U32(r, l2)));
        }
        static double Tenths(int raw) => raw / 10.0;
        static double Signed(int raw) => (short)raw;

        list.Add(new("grid_voltage", "Grid voltage", "voltage", "V", [1], r => r(1) / 10.0));
        list.Add(new("ups_voltage", "Backup (UPS) voltage", "voltage", "V", [2], r => r(2) / 10.0));
        list.Add(new("gen_voltage", "Generator voltage", "voltage", "V", [3], r => r(3) / 10.0));
        Legs("grid_voltage", "Grid voltage", "voltage", "V", 4, 5, Tenths, false);
        Legs("ups_voltage", "Backup (UPS) voltage", "voltage", "V", 6, 7, Tenths, false);
        Legs("gen_voltage", "Generator voltage", "voltage", "V", 8, 9, Tenths, false);

        Legs("grid_current", "Grid current", "current", "A", 10, 11, Tenths, false);
        Legs("load_current", "Load current", "current", "A", 12, 13, Tenths, false);
        Legs("gen_current", "Generator current", "current", "A", 14, 15, Tenths, false);
        Legs("ups_current", "Backup (UPS) current", "current", "A", 16, 17, Tenths, false);
        for (var p = 1; p <= 4; p++)
            Legs($"smart_port{p}_current", $"Smart port {p} current", "current", "A", 16 + p * 2, 17 + p * 2, Tenths, false);

        Legs("grid_power", "Grid power (+ import, − export)", "realpower", "W", 26, 27, Signed, true);
        Legs("load_power", "Load power", "realpower", "W", 28, 29, Signed, true);
        Legs("gen_power", "Generator power", "realpower", "W", 30, 31, Signed, true);
        Legs("ups_power", "Backup (UPS) power", "realpower", "W", 32, 33, Signed, true);
        for (var p = 1; p <= 4; p++)
            Legs($"smart_port{p}_power", $"Smart port {p} power", "realpower", "W", 32 + p * 2, 33 + p * 2, Signed, true);

        Legs("load_energy_today", "Load energy today", "energy", "kWh", 42, 43, Tenths, true, true);
        Legs("ups_energy_today", "Backup (UPS) energy today", "energy", "kWh", 44, 45, Tenths, true, true);
        Legs("grid_export_energy_today", "Grid export energy today", "energy", "kWh", 46, 47, Tenths, true, true);
        Legs("grid_import_energy_today", "Grid import energy today", "energy", "kWh", 48, 49, Tenths, true, true);
        for (var p = 1; p <= 4; p++)
            Legs($"smart_port{p}_energy_today", $"Smart port {p} energy today", "energy", "kWh", 50 + p * 2, 51 + p * 2, Tenths, true, true);
        for (var p = 1; p <= 4; p++)
            Legs($"ac_couple{p}_energy_today", $"AC couple {p} energy today", "energy", "kWh", 58 + p * 2, 59 + p * 2, Tenths, true, true);

        Legs32("load_energy_total", "Load energy total", 68, 70);
        Legs32("ups_energy_total", "Backup (UPS) energy total", 72, 74);
        Legs32("grid_export_energy_total", "Grid export energy total", 76, 78);
        Legs32("grid_import_energy_total", "Grid import energy total", 80, 82);
        for (var p = 1; p <= 4; p++)
            Legs32($"smart_port{p}_energy_total", $"Smart port {p} energy total", 84 + p * 4, 86 + p * 4);
        for (var p = 1; p <= 4; p++)
            Legs32($"ac_couple{p}_energy_total", $"AC couple {p} energy total", 100 + p * 4, 102 + p * 4);

        list.Add(new("grid_frequency", "Grid frequency", "frequency", "Hz", [129], r => r(129) / 100.0));
        list.Add(new("gen_frequency", "Generator frequency", "frequency", "Hz", [130], r => r(130) / 100.0));
        list.Add(new("phase_lock_frequency", "Phase-lock frequency", "frequency", "Hz", [128], r => r(128) / 100.0));
        return list;
    }
}
