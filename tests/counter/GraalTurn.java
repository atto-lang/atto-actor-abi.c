import com.oracle.truffle.api.CallTarget;
import com.oracle.truffle.api.RootCallTarget;
import com.oracle.truffle.api.Truffle;
import dev.oreslang.compiler.DurableCounterTruffleV1;
import java.nio.file.Files;
import java.nio.file.Path;

/** Independent Truffle worker. Its class path contains no Java transition. */
public final class GraalTurn {
    private static CallTarget compile(String name) throws Exception {
        CallTarget target = DurableCounterTruffleV1.compile(Files.readString(Path.of(name)));
        if (!(((RootCallTarget) target).getRootNode() instanceof DurableCounterTruffleV1))
            throw new AssertionError("unexpected execution mode");
        return target;
    }

    public static void main(String[] args) throws Exception {
        CallTarget turn = compile(args[0]);
        if (args.length == 2) {
            CallTarget block = compile(args[1]);
            for (long state : new long[]{-1, 0, 42, 999999999, 1000000000, Long.MAX_VALUE})
                for (long delta : new long[]{Long.MIN_VALUE, -1, 0, 1, 4, Long.MAX_VALUE}) {
                    long op = delta == 0 ? 2 : 1;
                    if (!turn.call(state,op,delta).equals(block.call(state,op,delta)))
                        throw new AssertionError("guarded block differs");
                }
            String mode = null;
            for (Class<?> c = Truffle.getRuntime().getClass(); c != null; c = c.getSuperclass()) {
                if (c.getName().equals("com.oracle.truffle.api.impl.DefaultTruffleRuntime"))
                    mode = "interpreter-only";
                if (c.getName().equals("com.oracle.truffle.runtime.OptimizedTruffleRuntime"))
                    mode = "optimizing";
            }
            if (mode == null) throw new AssertionError(Truffle.getRuntime().getClass().getName());
            String host = System.getProperty("org.graalvm.nativeimage.imagecode") == null ? "jvm" : "native-image";
            System.out.println("truffle-" + host + "-" + mode);
            return;
        }
        CounterFrame.run((state,delta) -> (Long)turn.call(state,delta == 0 ? 2L : 1L,delta));
    }
}
