using System.Net.Sockets;

namespace rPDU2MQTT.Plugin.Eg4;

public interface IEg4Transport : IDisposable
{
    Task<ushort[]> ReadInputsAsync(int start, int count, CancellationToken ct);
}

/// <summary>Modbus over one TCP connection, kept open and reopened after a failure, one request at a time.</summary>
public sealed class Eg4ModbusTransport(string host, int port, int unit, bool rtu) : IEg4Transport
{
    private readonly SemaphoreSlim gate = new(1, 1);
    private TcpClient? client;
    private NetworkStream? stream;
    private readonly List<byte> pending = [];
    private ushort transaction;

    public async Task<ushort[]> ReadInputsAsync(int start, int count, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            var reused = stream is not null;
            try { return await ExchangeAsync(start, count, ct); }
            catch (Exception ex) when (reused && ex is IOException or SocketException or ObjectDisposedException && !ct.IsCancellationRequested)
            {
                return await ExchangeAsync(start, count, ct);
            }
        }
        finally { gate.Release(); }
    }

    private async Task<ushort[]> ExchangeAsync(int start, int count, CancellationToken ct)
    {
        try
        {
            if (stream is null)
            {
                var c = new TcpClient(AddressFamily.InterNetwork) { NoDelay = true };
                try { await c.ConnectAsync(host, port, ct); }
                catch { c.Dispose(); throw; }
                client = c;
                stream = c.GetStream();
            }
            pending.Clear();

            using var abort = ct.Register(() => client?.Dispose());
            var id = ++transaction;
            await stream.WriteAsync(rtu ? Eg4Wire.RtuReadInputs(unit, start, count) : Eg4Wire.TcpReadInputs(id, unit, start, count), ct);

            var chunk = new byte[512];
            while (true)
            {
                var length = rtu ? Eg4Wire.RtuFrameLength(pending, unit) : Eg4Wire.TcpFrameLength(pending);
                if (length < 0) { pending.RemoveAt(0); continue; }
                if (length > 0 && pending.Count >= length)
                {
                    var frame = pending.GetRange(0, length).ToArray();
                    pending.RemoveRange(0, length);
                    if (rtu) return Eg4Wire.ParseRtu(frame, unit, count);
                    if (Eg4Wire.ParseTcp(frame, id, count) is { } regs) return regs;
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
