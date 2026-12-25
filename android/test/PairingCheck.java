package app.lyceum;

/** Run by scripts/build-apk.mjs. The expected proofs are the ones in packages/server/src/typed-code.test.ts. */
public final class PairingCheck {
    public static void main(String[] args) throws Exception {
        Pairing p = Pairing.parse(" o4hma-sw92g ");
        check(p != null && p.secret.equals("04HMASW9") && p.host == 80 && p.port == 8421, "reads a code as typed");
        check(Pairing.parse("ZZZZZ-ZZZ7Z:9000").port == 9000 && Pairing.parse("ZZZZZ-ZZZ7Z:9000").host == 255, "reads a port");
        for (String bad : new String[] {"", "hello", "04HMA-SW9", "04HMA-SW9ZZ", "04HMA-SW92G:x", "04HMA-SW92G:99999", "04HMU-SW92G"}) check(Pairing.parse(bad) == null, "refuses '" + bad + "'");
        byte[] salt = new byte[16];
        for (int i = 0; i < 16; i++) salt[i] = (byte) i;
        byte[] key = Pairing.deriveKey("04HMASW9", salt);
        check(Pairing.phoneProof(key, "print").equals("ewu2yQsWTXfN8OAEneeqaTTwjvAO1tOazOf7qvlJC3Y"), "phone proof");
        check(Pairing.computerProof(key, "print", "key").equals("-RIFI7jiYNo_8anR35vbahDShxY31lgdtGLFRRnRiaU"), "computer proof");
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new AssertionError(what);
    }
}
