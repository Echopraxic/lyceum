package app.lyceum;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * The phone's side of a typed pairing code. packages/server/src/typed-code.ts is the other side
 * and explains the design. No Android classes here, so android/test can check it on a computer.
 */
final class Pairing {
    private static final String ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    private static final int ROUNDS = 200_000;
    private static final int USUAL_PORT = 8421;

    /** The part both sides prove they know. It is never sent. */
    final String secret;
    /** The last number of the computer's address; the rest is the same as the phone's. */
    final int host;
    final int port;

    private Pairing(String secret, int host, int port) {
        this.secret = secret;
        this.host = host;
        this.port = port;
    }

    /** Read a code as people type it: any case, spaces or dashes, O for 0, I or L for 1. Null if it isn't one. */
    static Pairing parse(String typed) {
        String text = typed.toUpperCase(Locale.ROOT).replaceAll("[\\s-]", "");
        int port = USUAL_PORT;
        int colon = text.indexOf(':');
        if (colon >= 0) {
            if (!text.substring(colon + 1).matches("[0-9]{1,5}")) return null;
            port = Integer.parseInt(text.substring(colon + 1));
            text = text.substring(0, colon);
        }
        text = text.replace('O', '0').replace('I', '1').replace('L', '1');
        if (!text.matches("[" + ALPHABET + "]{10}") || port < 1 || port > 65535) return null;
        int host = ALPHABET.indexOf(text.charAt(8)) * 32 + ALPHABET.indexOf(text.charAt(9));
        return host > 255 ? null : new Pairing(text.substring(0, 8), host, port);
    }

    static byte[] deriveKey(String secret, byte[] salt) throws GeneralSecurityException {
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(new PBEKeySpec(secret.toCharArray(), salt, ROUNDS, 256)).getEncoded();
    }

    static String phoneProof(byte[] key, String print) throws GeneralSecurityException {
        return hmac(key, "lyceum phone\n" + print);
    }

    static String computerProof(byte[] key, String print, String phoneKey) throws GeneralSecurityException {
        return hmac(key, "lyceum computer\n" + print + "\n" + phoneKey);
    }

    static boolean same(String a, String b) {
        return MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));
    }

    static String base64(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String hmac(byte[] key, String text) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return base64(mac.doFinal(text.getBytes(StandardCharsets.UTF_8)));
    }
}
