import dev.oreslang.compiler.DurableCounterSourceV1;
import dev.oreslang.compiler.DurableScalarSourceV1;
import java.nio.file.*;

class Emit {
    public static void main(String[] args) throws Exception {
        Path dir = Path.of(args[0]);
        boolean guarded = args.length > 1 && args[1].equals("guarded");
        int mode = guarded ? 2 : 1;
        boolean codecOnly = args.length == mode + 1 && args[mode].equals("codec-only");
        if (args.length != mode && !codecOnly) throw new IllegalArgumentException();
        String guest = DurableCounterSourceV1.emitJava(Files.readString(dir.resolve(guarded ? "Counter.atto" : "Broker.atto")));
        if (!guarded && !guest.equals(DurableCounterSourceV1.emitJava(Files.readString(dir.resolve("Counter.atto")))))
            throw new AssertionError("block and broker emission differ");
        String codec = DurableScalarSourceV1.emitJava(Files.readString(dir.resolve(guarded ? "Checkpoint.atto" : "BrokerSchema.atto")));
        Files.writeString(Path.of("AttoDurableScalarV1.java"), codec);
        if (!codecOnly) Files.writeString(Path.of("AttoDurableCounterV1.java"), guest);
    }
}
