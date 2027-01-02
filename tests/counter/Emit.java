import dev.oreslang.compiler.DurableCounterSourceV1;
import dev.oreslang.compiler.DurableScalarSourceV1;
import java.nio.file.*;

class Emit {
    public static void main(String[] args) throws Exception {
        Path dir = Path.of(args[0]);
        String guest = DurableCounterSourceV1.emitJava(Files.readString(dir.resolve("Broker.atto")));
        String block = Files.readString(dir.resolve("Counter.atto"));
        if (!guest.equals(DurableCounterSourceV1.emitJava(block)))
            throw new AssertionError("block and broker emission differ");
        String codec = DurableScalarSourceV1.emitJava(Files.readString(dir.resolve("BrokerSchema.atto")));
        Files.writeString(Path.of("AttoDurableScalarV1.java"), codec);
        if (args.length == 1) Files.writeString(Path.of("AttoDurableCounterV1.java"), guest);
        else if (!args[1].equals("codec-only")) throw new IllegalArgumentException();
    }
}
