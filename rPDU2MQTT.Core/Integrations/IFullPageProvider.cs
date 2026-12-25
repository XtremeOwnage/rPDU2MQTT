using rPDU2MQTT.Classes;

namespace rPDU2MQTT.Core.Integrations;

/// <summary>A plugin page served on its own, without the GUI around it.</summary>
/// <param name="Path">Where it is served, e.g. "/kiosk". One path segment below it opens the same page.</param>
/// <param name="Id">The page's file name without extension, as for <see cref="GuiPage"/>.</param>
public sealed record FullPage(string Path, string Id);

/// <summary>A GUI request, as far as deciding who may make it needs.</summary>
public sealed record PageRequest(string Method, string Path, Func<string, string?> Query);

/// <summary>An integration with a full-screen page.</summary>
public interface IFullPageProvider : IGuiPageProvider
{
    FullPage FullPage { get; }

    /// <summary>Whether the page makes this request and may do so, read-only, without sign-in.</summary>
    bool OpenWithoutSignIn(Config cfg, PageRequest request) => false;
}
