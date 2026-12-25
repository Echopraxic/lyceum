package app.lyceum;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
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
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONObject;

/**
 * The paired computer: where it is, the one certificate it may present, and this phone's key.
 * All of it stays in the app's private storage; the web page never sees the key.
 */
final class Computer {
    private static final int CONNECT_MS = 2500;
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

    /** Pair from the computer's code. Returns null if it worked, otherwise a message for the learner. */
    String pair(String link) {
        Uri uri = Uri.parse(link);
        if (!"lyceum".equals(uri.getScheme()) || !"pair".equals(uri.getHost()) || uri.isOpaque()) return "That isn't a Lyceum pairing code.";
        String hosts = uri.getQueryParameter("h");
        String port = uri.getQueryParameter("p");
        String print = uri.getQueryParameter("f");
        String code = uri.getQueryParameter("c");
        if (!"1".equals(uri.getQueryParameter("v"))) return "This code is from a different version of Lyceum. Update the app.";
        if (hosts == null || !hosts.matches("[0-9.]{7,15}(,[0-9.]{7,15}){0,3}") || port == null || !port.matches("\\d{1,5}") || print == null || !print.matches("[\\w-]{43}") || code == null)
            return "The pairing code is incomplete. Try scanning it again.";
        Network network = homeNetwork();
        if (network == null) return "Connect this phone to the same Wi-Fi as the computer first.";
        try {
            JSONObject body = new JSONObject().put("code", code).put("name", Build.MODEL);
            Answer answer = null;
            for (String host : hosts.split(",")) {
                try {
                    answer = send(network, host, Integer.parseInt(port), print, null, "POST", "/pair", body.toString());
                    hosts = first(host, hosts);
                    break;
                } catch (IOException e) {
                    // Try the computer's next address.
                }
            }
            if (answer == null) return "The computer didn't answer. Check that both are on the same Wi-Fi, that Lyceum is running, and that the computer's firewall allows Node.js.";
            JSONObject reply = new JSONObject(answer.text());
            if (answer.status != 200) return reply.optString("error", "The computer refused the code.");
            prefs.edit().putString("hosts", hosts).putInt("port", Integer.parseInt(port)).putString("print", print).putString("key", reply.getString("key")).commit();
            return null;
        } catch (Exception e) {
            return "Pairing failed. Make a new code on the computer and try again.";
        }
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
            } catch (IOException e) {
                last = e;
            }
        }
        throw last;
    }

    private static Answer send(Network network, String host, int port, String print, String key, String method, String path, String body) throws IOException {
        // Opened on the Wi-Fi network itself, so it can't go out over mobile data.
        HttpsURLConnection c = (HttpsURLConnection) network.openConnection(new URL("https", host, port, path));
        c.setSSLSocketFactory(onlyTrust(print));
        // The certificate check above is stricter than a name check: exactly one certificate passes.
        c.setHostnameVerifier((name, session) -> true);
        c.setConnectTimeout(CONNECT_MS);
        c.setReadTimeout(READ_MS);
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setRequestMethod(method);
        c.setRequestProperty("User-Agent", "LyceumApp (Android)");
        if (key != null) c.setRequestProperty("Authorization", "Bearer " + key);
        if (body != null) {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setFixedLengthStreamingMode(bytes.length);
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

    private static String first(String host, String hosts) {
        List<String> order = new ArrayList<>();
        order.add(host);
        for (String h : hosts.split(",")) if (!h.equals(host)) order.add(h);
        return String.join(",", order);
    }

    private static String lastPrint;
    private static SSLSocketFactory lastFactory;

    /** Accept only the certificate with this SHA-256 fingerprint. Kept, so connections can be reused. */
    private static synchronized SSLSocketFactory onlyTrust(final String print) throws IOException {
        if (print.equals(lastPrint)) return lastFactory;
        final byte[] wanted = Base64.decode(print, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        X509TrustManager pin = new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException {
                throw new CertificateException("not a server");
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException {
                try {
                    byte[] got = MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded());
                    if (MessageDigest.isEqual(got, wanted)) return;
                } catch (Exception e) {
                    throw new CertificateException(e);
                }
                throw new CertificateException("not the paired computer");
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return new X509Certificate[0];
            }
        };
        try {
            SSLContext tls = SSLContext.getInstance("TLS");
            tls.init(null, new TrustManager[] {pin}, new SecureRandom());
            lastFactory = tls.getSocketFactory();
            lastPrint = print;
            return lastFactory;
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
