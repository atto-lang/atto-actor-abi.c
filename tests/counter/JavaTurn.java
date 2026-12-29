import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/** Restricted broker adapter. Input is ATTOST01 count + limit followed by an i64 delta. */
public final class JavaTurn {
    public static void main(String[] args) throws IOException {
        byte[] snapshot = System.in.readNBytes(45);
        byte[] command = System.in.readNBytes(8);
        if (snapshot.length != 45 || command.length != 8 || System.in.read() != -1)
            throw new IllegalArgumentException("expected one 53-byte frame");
        long delta = ByteBuffer.wrap(command).order(ByteOrder.LITTLE_ENDIAN).getLong();
        Object[] fields = AttoDurableScalarV1.decode(snapshot);
        long next = AttoDurableCounterV1.transition((Long) fields[0], delta == 0 ? 2 : 1, delta);
        if (next < 0) throw new IllegalArgumentException("rejected Counter turn");
        System.out.write(AttoDurableScalarV1.encode(next, fields[1]));
        if (System.out.checkError()) throw new IOException("snapshot write failed");
    }
}
