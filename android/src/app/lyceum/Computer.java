package app.lyceum;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONObject;

/**
 * The paired computer: where it is, the one certificate it may present, and this phone's key.
 * All of it stays in the app's private storage; the web page never sees the key.
 */
final class Computer {
    private static final String NO_WIFI = "Connect this phone to the same Wi-Fi as the computer first.";
    private static final int CONNECT_MS = 5000;
    private static final int READ_MS = 60_000;

    /** The computer answered, with any HTTP status. */
    static final class Answer {
        final int status;
        final String contentType;
        final InputStream body;

        Answer(int status, String contentType, InputStream body) {
            this.status = status;
            this.contentType = contentType;
            this.body = body;
        }

        String text() throws IOException {
            return new String(readAll(body), StandardCharsets.UTF_8);
        }
    }

    private final SharedPreferences prefs;
    private final ConnectivityManager networks;

    Computer(Context context) {
        prefs = context.getSharedPreferences("computer", Context.MODE_PRIVATE);
        networks = context.getSystemService(ConnectivityManager.class);
    }

    boolean paired() {
        return prefs.contains("key");
    }

    String address() {
        return paired() ? prefs.getString("hosts", "").split(",")[0] : null;
    }

    void unpair() {
        prefs.edit().clear().apply();
    }

    /** Pair from the computer's code, scanned or typed. Returns null if it worked, otherwise a message for the learner. */
    String pair(String text) {
        String code = text.trim();
        Network wifi = homeNetwork();
        if (code.regionMatches(true, 0, "lyceum:", 0, 7)) {
            Uri uri = Uri.parse(code);
            if (uri.isOpaque() || !"pair".equals(uri.getHost())) return "That isn't a Lyceum pairing code.";
            String hosts = uri.getQueryParameter("h");
            String port = uri.getQueryParameter("p");
            String print = uri.getQueryParameter("f");
            String secret = uri.getQueryParameter("c");
            if (!"1".equals(uri.getQueryParameter("v"))) return "This code is from a different version of Lyceum. Update the app.";
            if (hosts == null || !hosts.matches("[0-9.]{7,15}(,[0-9.]{7,15}){0,3}") || port == null || !port.matches("\\d{1,5}") || print == null || !print.matches("[\\w-]{43}") || secret == null)
                return "The pairing code is incomplete. Try scanning it again.";
            if (wifi == null) return NO_WIFI;
            return pair(wifi, hosts, Integer.parseInt(port), print, secret, null);
        }
        Pairing typed = Pairing.parse(code);
        if (typed == null) return "That isn't a Lyceum pairing code. It has ten letters and numbers, like K7QXM-3PD52.";
        if (wifi == null) return NO_WIFI;
        String own = ownAddress(wifi);
        if (own == null) return "This phone has no usable Wi-Fi address. Scan the code instead.";
        return pair(wifi, own.substring(0, own.lastIndexOf('.') + 1) + typed.host, typed.port, null, null, typed);
    }

    private String pair(Network wifi, String hosts, int port, String expected, String secret, Pairing typed) {
        // Find the computer first. Nothing secret is sent yet, so this can be repeated: on some
        // Wi-Fi networks the first contact between two devices takes several seconds.
        String host = null;
        String print = null;
        IOException problem = null;
        for (int round = 0; round < 3 && print == null; round++) {
            for (String h : hosts.split(",")) {
                try {
                    print = seenPrint(wifi, h, port);
                    host = h;
                    break;
                } catch (IOException e) {
                    problem = e;
                }
            }
        }
        if (print == null) return explain(problem, ownAddress(wifi), hosts.split(",")[0], port);
        if (expected != null && !expected.equals(print)) return "Another device answered at " + host + ". Make a new code on the computer and try again.";
        try {
            JSONObject body = new JSONObject().put("name", Build.MODEL);
            byte[] key = null;
            if (typed == null) {
                body.put("code", secret);
            } else {
                byte[] salt = new byte[16];
                new SecureRandom().nextBytes(salt);
                key = Pairing.deriveKey(typed.secret, salt);
                body.put("salt", Pairing.base64(salt)).put("proof", Pairing.phoneProof(key, print));
            }
            Answer answer = send(wifi, host, port, print, null, "POST", "/pair", body.toString());
            JSONObject reply = new JSONObject(answer.text());
            if (answer.status != 200) return reply.optString("error", "The computer refused the code.");
            String phoneKey = reply.getString("key");
            // Without this, anything on the Wi-Fi could accept a typed code and pose as the computer.
            if (typed != null && !Pairing.same(Pairing.computerProof(key, print, phoneKey), reply.optString("proof"))) return "The device at " + host + " doesn't know this code, so it isn't your computer. Nothing was sent to it.";
            prefs.edit().putString("hosts", first(host, hosts)).putInt("port", port).putString("print", print).putString("key", phoneKey).commit();
            return null;
        } catch (Exception e) {
            return "Pairing was interrupted (" + e.getClass().getSimpleName() + "). Make a new code on the computer and try again.";
        }
    }

    /** What stopped the phone from reaching the computer, in words that say what to do. */
    private static String explain(IOException e, String own, String host, int port) {
        String where = host + ", port " + port;
        if (own != null && !own.substring(0, own.lastIndexOf('.')).equals(host.substring(0, host.lastIndexOf('.'))))
            return "This phone (" + own + ") and the computer (" + host + ") seem to be on different networks. Connect both to the same Wi-Fi, not a guest network.";
        // Android wraps the real reason, so look through all of them.
        boolean timeout = false;
        StringBuilder reasons = new StringBuilder();
        for (Throwable t = e; t != null; t = t.getCause()) {
            timeout |= t instanceof SocketTimeoutException;
            reasons.append(t.getMessage()).append(' ');
        }
        if (e instanceof SSLException) return "Something answered at " + where + ", but not with a secure connection. Restart Lyceum on the computer and try again.";
        if (timeout) return "The computer didn't answer at " + where + ". Check that Lyceum is running and that the computer's firewall allows Node.js, then try again.";
        if (reasons.indexOf("ECONNREFUSED") >= 0) return "The computer was found at " + host + ", but Lyceum isn't answering there. Check that it is running and that Wi-Fi access is on in its Settings.";
        if (reasons.indexOf("EPERM") >= 0) return "Android didn't let the app use the Wi-Fi. If a VPN is on, turn it off and try again.";
        return "The computer couldn't be reached at " + where + " (" + e.getClass().getSimpleName() + ").";
    }

    /** Send a request to the paired computer. Throws IOException when it can't be reached. */
    Answer request(String method, String path, String body) throws IOException {
        if (!paired()) throw new IOException("not paired");
        Network network = homeNetwork();
        if (network == null) throw new IOException("no Wi-Fi");
        String hosts = prefs.getString("hosts", "");
        IOException last = new IOException("no address");
        for (String host : hosts.split(",")) {
            try {
                Answer answer = send(network, host, prefs.getInt("port", 0), prefs.getString("print", ""), prefs.getString("key", ""), method, path, body);
                if (!hosts.startsWith(host)) prefs.edit().putString("hosts", first(host, hosts)).apply();
                return answer;
            } catch (Unreachable e) {
                last = e;
            }
        }
        throw last;
    }

    /** No connection was made, so the request was never sent and is safe to try elsewhere. */
    private static final class Unreachable extends IOException {
        Unreachable(IOException cause) {
            super(cause);
        }
    }

    private static HttpsURLConnection open(Network network, String host, int port, String path, SSLSocketFactory trust) throws IOException {
        // Opened on the Wi-Fi network itself, so it can't go out over mobile data.
        HttpsURLConnection c = (HttpsURLConnection) network.openConnection(new URL("https", host, port, path));
        c.setSSLSocketFactory(trust);
        // The certificate check is stricter than a name check: exactly one certificate passes.
        c.setHostnameVerifier((name, session) -> true);
        c.setConnectTimeout(CONNECT_MS);
        c.setReadTimeout(READ_MS);
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setRequestProperty("User-Agent", "LyceumApp (Android)");
        return c;
    }

    /** The fingerprint of whatever certificate is presented there. Used only to pair; nothing is sent. */
    private static String seenPrint(Network network, String host, int port) throws IOException {
        // A plain connection first: HTTPS connections on Android don't say why they failed.
        try (Socket s = network.getSocketFactory().createSocket()) {
            s.connect(new InetSocketAddress(host, port), CONNECT_MS);
        }
        String[] seen = new String[1];
        HttpsURLConnection c = open(network, host, port, "/pair", trust((print) -> {
            seen[0] = print;
            return true;
        }));
        try {
            c.setReadTimeout(CONNECT_MS);
            c.connect();
        } finally {
            c.disconnect();
        }
        if (seen[0] == null) throw new IOException("no certificate");
        return seen[0];
    }

    private static Answer send(Network network, String host, int port, String print, String key, String method, String path, String body) throws IOException {
        HttpsURLConnection c = open(network, host, port, path, onlyTrust(print));
        c.setRequestMethod(method);
        if (key != null) c.setRequestProperty("Authorization", "Bearer " + key);
        byte[] bytes = body == null ? null : body.getBytes(StandardCharsets.UTF_8);
        if (bytes != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setFixedLengthStreamingMode(bytes.length);
        }
        try {
            c.connect();
        } catch (IOException e) {
            throw new Unreachable(e);
        }
        if (bytes != null) {
            try (OutputStream out = c.getOutputStream()) {
                out.write(bytes);
            }
        }
        int status = c.getResponseCode();
        InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
        return new Answer(status, c.getContentType(), in == null ? new java.io.ByteArrayInputStream(new byte[0]) : in);
    }

    /** Wi-Fi or a cable, even when Android prefers mobile data because the Wi-Fi has no internet. */
    private Network homeNetwork() {
        for (Network n : networks.getAllNetworks()) {
            NetworkCapabilities can = networks.getNetworkCapabilities(n);
            if (can == null || can.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
            if (can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || can.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) return n;
        }
        return null;
    }

    private String ownAddress(Network network) {
        LinkProperties link = networks.getLinkProperties(network);
        if (link == null) return null;
        for (LinkAddress a : link.getLinkAddresses()) if (a.getAddress() instanceof Inet4Address) return a.getAddress().getHostAddress();
        return null;
    }

    private static String first(String host, String hosts) {
        List<String> order = new ArrayList<>();
        order.add(host);
        for (String h : hosts.split(",")) if (!h.equals(host)) order.add(h);
        return String.join(",", order);
    }

    private static String lastPrint;
    private static SSLSocketFactory lastFactory;

    private interface Check {
        boolean accepts(String print);
    }

    /** Accept only the certificate with this SHA-256 fingerprint. Kept, so connections can be reused. */
    private static synchronized SSLSocketFactory onlyTrust(String print) throws IOException {
        if (!print.equals(lastPrint)) {
            lastFactory = trust((seen) -> Pairing.same(seen, print));
            lastPrint = print;
        }
        return lastFactory;
    }

    private static SSLSocketFactory trust(Check check) throws IOException {
        X509TrustManager pin = new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException {
                throw new CertificateException("not a server");
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException {
                String print;
                try {
                    print = Pairing.base64(MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded()));
                } catch (Exception e) {
                    throw new CertificateException(e);
                }
                if (!check.accepts(print)) throw new CertificateException("not the paired computer");
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return new X509Certificate[0];
            }
        };
        try {
            SSLContext tls = SSLContext.getInstance("TLS");
            tls.init(null, new TrustManager[] {pin}, new SecureRandom());
            return tls.getSocketFactory();
        } catch (java.security.GeneralSecurityException e) {
            throw new IOException(e);
        }
    }

    static byte[] readAll(InputStream in) throws IOException {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            for (int n; (n = s.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }
}
