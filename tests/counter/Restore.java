import java.util.Arrays;
class Restore {
    public static void main(String[] args) throws Exception {
        byte[] snapshot = System.in.readNBytes(46);
        Object[] fields = AttoDurableScalarV1.decode(snapshot);
        if (!Arrays.equals(fields,new Object[]{200L,1000L}) ||
            !Arrays.equals(snapshot,AttoDurableScalarV1.encode(fields))) throw new AssertionError();
        for (int i=0; i<snapshot.length; i++) {
            snapshot[i] ^= 1;
            try { AttoDurableScalarV1.decode(snapshot); throw new AssertionError(); }
            catch (IllegalArgumentException expected) { snapshot[i] ^= 1; }
        }
        System.out.println("PASS JVM restore, byte round trip, 45 corruptions");
    }
}
