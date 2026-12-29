import dev.oreslang.compiler.DurableCounterSourceV1;
import dev.oreslang.compiler.DurableScalarSourceV1;
import java.nio.file.*;
class Emit {
    public static void main(String[] args) throws Exception {
        Files.writeString(Path.of("AttoDurableScalarV1.java"), DurableScalarSourceV1.emitJava(
            "define durable actor Counter as state count: int = 0; state limit: int = 1000; end"));
        Files.writeString(Path.of("AttoDurableCounterV1.java"), DurableCounterSourceV1.emitJava(
            "define durable actor Counter as state count: int = 0; "
            + "receive(ActorMail<int> mail) -> void { self.count = self.count + mail.value; } end"));
    }
}
