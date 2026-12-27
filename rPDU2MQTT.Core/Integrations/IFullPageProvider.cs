using rPDU2MQTT.Classes;

namespace rPDU2MQTT.Core.Integrations;

/// <summary>A plugin page served without the GUI around it.</summary>
/// <param name="Path">Address, e.g. "/kiosk". Also serves one segment below it.</param>
/// <param name="Id">File name without extension, as in <see cref="GuiPage"/>.</param>
public sealed record FullPage(string Path, string Id);

/// <summary>A GUI request, as far as deciding who may make it needs.</summary>
public sealed record PageRequest(string Method, string Path, Func<string, string?> Query);

/// <summary>An integration with a full-screen page.</summary>
public interface IFullPageProvider : IGuiPageProvider
{
    FullPage FullPage { get; }

    /// <summary>Whether the page may make this request without sign-in.</summary>
    bool OpenWithoutSignIn(Config cfg, PageRequest request) => false;
}
