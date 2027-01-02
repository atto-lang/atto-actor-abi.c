using System;
using System.Buffers.Binary;
using System.IO;

// The generated codec owns the whole checkpoint. The guest owns count only.
internal static class NetTurn
{
    static int Main()
    {
        using var input = Console.OpenStandardInput();
        byte[] frame = new byte[53];
        try { input.ReadExactly(frame); }
        catch (EndOfStreamException) { return 64; }
        if (input.ReadByte() != -1) return 64;
        long[] state;
        try { state = AttoDurableScalarV1.Decode(frame[..45]); }
        catch (FormatException) { return 64; }
        long delta = BinaryPrimitives.ReadInt64LittleEndian(frame.AsSpan(45));
        if (delta < 0) return 65;
        long count = AttoDurableCounterV1.Transition(state[0], delta == 0 ? 2 : 1, delta);
        if (count == -1) return 65;
        if (count < 0 || count > 1000000000 || state.Length != 2)
            throw new InvalidOperationException();
        state[0] = count;
        Console.OpenStandardOutput().Write(AttoDurableScalarV1.Encode(state));
        return 0;
    }
}
