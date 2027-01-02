package dev.oreslang.runtime;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.graalvm.polyglot.Context;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.io.TempDir;
import static dev.oreslang.runtime.AttoDurableKeyedActorsV1.Status.*;
import static org.junit.jupiter.api.Assertions.*;

/** Open the very same SQLite database in two processes across three successive activations. */
@Timeout(180)
final class KeyedHandoffTest {
    private static final String SCHEMA = "state:f444e88e2b382206d60b8078b2928e216f76a77caa87b3b33b15721a2796ea7e";
    private static final String AFTER_TWO = "4154544F415330310000000300036C6F67030000001273746172742C612CC3A4E282ACF09F98802C"
            + "0005636F756E7401000000000000000200036F64640200";
    @TempDir Path folder;

    @Test
    void nativeAndJvmContinueOneDurableActor() throws Exception {
        Path file = folder.resolve("ledger.db");
        String source = Files.readString(Path.of(System.getenv("ATTO_LEDGER_SOURCE")));
        turn(file, source, false);
        assertTrue(Files.size(file) > 0);
        var dotnet = new ProcessBuilder(System.getenv("ATTO_NET_LEDGER"),file.toString()).inheritIO().start();
        try {
            assertTrue(dotnet.waitFor(60,TimeUnit.SECONDS));
            assertEquals(0,dotnet.exitValue());
        } finally {
            if (dotnet.isAlive()) dotnet.destroyForcibly().waitFor();
        }
        turn(file, source, true);
    }

    private static void turn(Path file, String source, boolean returning) throws Exception {
        var contexts = new ArrayList<Context>();
        var storage = Executors.newFixedThreadPool(2);
        var outputs = new ConcurrentLinkedQueue<String>();
        var address = new DurableActorStore.Address("tenant","test","Ledger","k");
        try (var sqlite = SqliteDurableActorStore.open(file)) {
            if (returning) {
                var saved = sqlite.activate(address).snapshot();
                assertEquals(SCHEMA,saved.codeGeneration());
                assertEquals(2L,saved.stateVersion());
                assertEquals(AFTER_TWO,HexFormat.of().withUpperCase().formatHex(saved.encodedState()));
            }
            var nodes = List.of(AttoDurableKeyedActorsGuestTest.link(contexts,"a",source));
            try (var table = new AttoDurableKeyedActorsV1(sqlite,storage,"tenant","test","Ledger",
                    ActorRuntime.ActorKind.SHARED,IsolatePolicy.developer(),4,nodes,
                    (key,id,value) -> outputs.add(key+"/"+id+"="+value),null)) {
                if (returning) {
                    assertEquals(DUPLICATE,table.tell("k","m2","ä€😀").get(30,TimeUnit.SECONDS));
                    assertEquals(OK,table.tell("k","m3","wait").get(30,TimeUnit.SECONDS));
                } else {
                    assertEquals(OK,table.tell("k","m1","a").get(30,TimeUnit.SECONDS));
                }
                AttoDurableKeyedActorsGuestTest.await(() -> outputs.size() >= 3);
            }
            var expected = returning
                ? List.of("k/m3/0=start,a,ä€😀,wait,","k/m3/1=3","k/m3/2=true")
                : List.of("k/m1/0=start,a,","k/m1/1=1","k/m1/2=true");
            assertEquals(expected,List.copyOf(outputs));
            var saved = sqlite.activate(address).snapshot();
            assertEquals(SCHEMA,saved.codeGeneration());
            assertEquals(returning ? 3L : 1L,saved.stateVersion());
            System.out.println("PASS Java Ledger version " + saved.stateVersion());
        } finally {
            storage.shutdown();
            contexts.forEach(context -> context.close(true));
        }
    }
}
