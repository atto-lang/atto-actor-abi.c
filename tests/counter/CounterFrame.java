import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.function.LongBinaryOperator;

/** One checkpoint and one signed delta. Compilation and runtime failures
 * propagate separately from malformed frames and refused transitions. */
final class CounterFrame {
    static void run(LongBinaryOperator transition) throws IOException {
        byte[] snapshot = System.in.readNBytes(45);
        byte[] command = System.in.readNBytes(8);
        if (snapshot.length != 45 || command.length != 8 || System.in.read() != -1) {
            System.exit(64);
            return;
        }
        long delta = ByteBuffer.wrap(command).order(ByteOrder.LITTLE_ENDIAN).getLong();
        Object[] fields;
        try {
            fields = AttoDurableScalarV1.decode(snapshot);
        } catch (IllegalArgumentException e) {
            if (!"E_DURABLE_SCALAR_CHECKPOINT_V1".equals(e.getMessage())) throw e;
            System.exit(64);
            return;
        }
        long next = transition.applyAsLong((Long) fields[0], delta);
        if (next == -1) {
            System.exit(65);
            return;
        }
        if (next < 0 || next > 1_000_000_000L) throw new AssertionError("invalid result");
        System.out.write(AttoDurableScalarV1.encode(next, fields[1]));
        if (System.out.checkError()) throw new IOException("snapshot write failed");
    }
}
