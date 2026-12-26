using System.ComponentModel;

namespace rPDU2MQTT.Models.Config;

/// <summary>
/// Configuration for the read-only REST API (and its OpenAPI/Scalar docs), hosted on its own port and
/// independent of the GUI. Intended for monitoring/automation on a trusted network.
/// </summary>
public class ApiConfig
{
    [DefaultValue(false)]
    [Description("Serve readings at /api/v1/ on its own port, with browsable docs. Reading needs no login, so keep the port on a trusted network.")]
    [FeatureToggle]
    public bool Enabled { get; set; } = false;

    [DefaultValue(8082)]
    [Description("Port the REST API + docs listen on.")]
    public int Port { get; set; } = 8082;

    [DefaultValue(null)]
    [Description("Set a key to allow control requests, which must send it in an 'X-Api-Key' header. Blank makes the API read-only. Reading never needs the key. Can also be set with RPDU2MQTT_API_KEY.")]
    public string? ApiKey { get; set; } = null;

    [DefaultValue(false)]
    [Description("Serve a read-only MCP (Model Context Protocol) endpoint at /mcp on the API port, so AI assistants can query instances, readings, flow and history. Requires Api.ApiKey; clients send it as a Bearer token, an 'X-Api-Key' header, or a 'key' query parameter.")]
    public bool McpEnabled { get; set; } = false;
}
