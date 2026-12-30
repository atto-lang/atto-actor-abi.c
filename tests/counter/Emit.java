import dev.oreslang.compiler.DurableCounterSourceV1;
import dev.oreslang.compiler.DurableScalarSourceV1;
import java.nio.file.*;
class Emit {
    public static void main(String[] args) throws Exception {
        Files.writeString(Path.of("AttoDurableScalarV1.java"), DurableScalarSourceV1.emitJava(
            Files.readString(Path.of("scalar-checkpoint.atto"))));
        Files.writeString(Path.of("AttoDurableCounterV1.java"), DurableCounterSourceV1.emitJava(
            Files.readString(Path.of("scalar-counter.atto"))));
    }
}
