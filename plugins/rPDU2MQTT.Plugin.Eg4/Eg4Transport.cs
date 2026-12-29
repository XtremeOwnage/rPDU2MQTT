using System.Net.Sockets;
using rPDU2MQTT.Helpers;

namespace rPDU2MQTT.Plugin.Eg4;

public interface IEg4Transport : IDisposable
{
    Task<ushort[]> ReadInputsAsync(int start, int count, CancellationToken ct);

    Task<ushort[]> ReadHoldingsAsync(int start, int count, CancellationToken ct)
        => throw new NotSupportedException("Holding registers are not readable on this transport.");
}

/// <summary>Modbus over one TCP connection, kept open and reopened after a failure, one request at a time.</summary>
public sealed class Eg4ModbusTransport(string host, int port, int unit, bool rtu) : IEg4Transport
{
    private readonly SemaphoreSlim gate = new(1, 1);
    private TcpClient? client;
    private NetworkStream? stream;
    private readonly List<byte> pending = [];
    private ushort transaction;

    public Task<ushort[]> ReadInputsAsync(int start, int count, CancellationToken ct)
        => ReadAsync(Eg4Wire.ReadInput, start, count, ct);

    public Task<ushort[]> ReadHoldingsAsync(int start, int count, CancellationToken ct)
        => ReadAsync(Eg4Wire.ReadHolding, start, count, ct);

    private async Task<ushort[]> ReadAsync(byte function, int start, int count, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            var reused = stream is not null;
            try { return await ExchangeAsync(function, start, count, ct); }
            catch (Exception ex) when (reused && ex is IOException or SocketException or ObjectDisposedException && !ct.IsCancellationRequested)
            {
                return await ExchangeAsync(function, start, count, ct);
            }
        }
        finally { gate.Release(); }
    }

    private async Task<ushort[]> ExchangeAsync(byte function, int start, int count, CancellationToken ct)
    {
        try
        {
            if (stream is null)
            {
                var c = new TcpClient(AddressFamily.InterNetwork) { NoDelay = true };
                try { await c.ConnectIPv4Async(host, port, ct); }
                catch { c.Dispose(); throw; }
                client = c;
                stream = c.GetStream();
            }
            pending.Clear();
            var stray = new byte[256];
            while (stream.DataAvailable) _ = await stream.ReadAsync(stray, ct);

            using var abort = ct.Register(() => client?.Dispose());
            var id = ++transaction;
            await stream.WriteAsync(rtu ? Eg4Wire.RtuRead(unit, function, start, count) : Eg4Wire.TcpRead(id, unit, function, start, count), ct);

            var chunk = new byte[512];
            while (true)
            {
                var length = rtu ? Eg4Wire.RtuFrameLength(pending, unit) : Eg4Wire.TcpFrameLength(pending);
                if (length < 0) { pending.RemoveAt(0); continue; }
                if (length > 0 && pending.Count >= length)
                {
                    var frame = pending.GetRange(0, length).ToArray();
                    pending.RemoveRange(0, length);
                    if (rtu) return Eg4Wire.ParseRtu(frame, unit, count, function);
                    if (Eg4Wire.ParseTcp(frame, id, count, function) is { } regs) return regs;
                    continue;
                }
                var read = await stream.ReadAsync(chunk, ct);
                if (read == 0) throw new IOException("Connection closed.");
                pending.AddRange(chunk.AsSpan(0, read));
            }
        }
        catch
        {
            Close();
            ct.ThrowIfCancellationRequested();
            throw;
        }
    }

    private void Close()
    {
        stream?.Dispose();
        client?.Dispose();
        stream = null;
        client = null;
        pending.Clear();
    }

    public void Dispose() => Close();
}

/// <summary>The EG4/LuxPower WiFi dongle on TCP 8000, TLS-PSK on "E Wi-Fi ENC" firmware. One connection, one request at a time.</summary>
public sealed class Eg4DongleTransport(string host, int port, string dongleSerial, string deviceSerial, bool encrypted) : IEg4Transport
{
    private readonly SemaphoreSlim gate = new(1, 1);
    private TcpClient? client;
    private Stream? stream;
    private readonly List<byte> pending = [];
    private string device = deviceSerial.Trim();

    /// <summary>The serial of the device behind the dongle, once known.</summary>
    public string DeviceSerial => device;

    public Task<ushort[]> ReadInputsAsync(int start, int count, CancellationToken ct)
        => ReadAsync(Eg4Wire.ReadInput, start, count, ct);

    public Task<ushort[]> ReadHoldingsAsync(int start, int count, CancellationToken ct)
        => ReadAsync(Eg4Wire.ReadHolding, start, count, ct);

    private async Task<ushort[]> ReadAsync(byte function, int start, int count, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            var reused = stream is not null;
            try { return await ExchangeAsync(function, start, count, ct); }
            catch (Exception ex) when (reused && ex is IOException or SocketException or ObjectDisposedException && !ct.IsCancellationRequested)
            {
                return await ExchangeAsync(function, start, count, ct);
            }
        }
        finally { gate.Release(); }
    }

    private async Task<ushort[]> ExchangeAsync(byte function, int start, int count, CancellationToken ct)
    {
        try
        {
            if (stream is null)
            {
                var c = new TcpClient(AddressFamily.InterNetwork) { NoDelay = true };
                try
                {
                    await c.ConnectIPv4Async(host, port, ct);
                    client = c;
                    stream = encrypted ? await Eg4DongleTls.ConnectAsync(c.GetStream(), dongleSerial.Trim(), ct) : c.GetStream();
                }
                catch { c.Dispose(); client = null; throw; }
            }
            pending.Clear();

            using var abort = ct.Register(() => client?.Dispose());
            await stream.WriteAsync(Eg4Wire.DongleRead(dongleSerial, device, function, start, count), ct);
            await stream.FlushAsync(ct);

            var chunk = new byte[1024];
            while (true)
            {
                var length = Eg4Wire.DongleFrameLength(pending);
                if (length < 0) { pending.RemoveAt(0); continue; }
                if (length > 0 && pending.Count >= length)
                {
                    var frame = pending.GetRange(0, length).ToArray();
                    pending.RemoveRange(0, length);
                    if (Eg4Wire.ParseDongle(frame, function, start, count, ref device) is { } regs) return regs;
                    continue;
                }
                var read = await stream.ReadAsync(chunk, ct);
                if (read == 0) throw new IOException("Connection closed.");
                pending.AddRange(chunk.AsSpan(0, read));
            }
        }
        catch
        {
            Close();
            ct.ThrowIfCancellationRequested();
            throw;
        }
    }

    private void Close()
    {
        stream?.Dispose();
        client?.Dispose();
        stream = null;
        client = null;
        pending.Clear();
    }

    public void Dispose() => Close();
}
