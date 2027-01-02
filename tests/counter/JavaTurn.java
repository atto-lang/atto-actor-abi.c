import java.io.IOException;

public final class JavaTurn {
    public static void main(String[] args) throws IOException {
        CounterFrame.run((state,delta) ->
            AttoDurableCounterV1.transition(state,delta == 0 ? 2 : 1,delta));
    }
}
