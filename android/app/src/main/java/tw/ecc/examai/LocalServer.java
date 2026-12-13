package tw.ecc.examai;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.util.HashMap;
import java.util.Map;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Tiny read-only HTTP server so a computer on the phone's hotspot can watch the answers.
 * Serves viewer.html / viewer.js / render.js from assets, the latest answer snapshot at
 * GET /state, and forwards POST /cmd (retry / follow-up) to the page. Every data route
 * needs the 6-digit PIN shown on the phone. API keys are never part of anything served.
 */
public class LocalServer {
    public interface CommandHandler { void onCommand(String json); }

    static final int PORT = 8080;
    private static final int MAX_FAILS = 10;
    private static final long LOCKOUT_MS = 60_000;

    private final Context ctx;
    private final CommandHandler handler;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private final String pin;
    private volatile ServerSocket socket;
    private volatile String state = "{}";
    private volatile long version = 0;
    private volatile long lastSeen = 0;
    private int fails = 0;
    private long lockedUntil = 0;

    public LocalServer(Context ctx, CommandHandler handler) {
        this.ctx = ctx;
        this.handler = handler;
        SharedPreferences prefs = ctx.getSharedPreferences("server", Context.MODE_PRIVATE);
        String p = prefs.getString("pin", null);
        if (p == null) {
            p = String.format(Locale.ROOT, "%06d", new SecureRandom().nextInt(1_000_000));
            prefs.edit().putString("pin", p).apply();
        }
        this.pin = p;
    }

    public void start() {
        Thread t = new Thread(() -> {
            try (ServerSocket ss = new ServerSocket()) {
                ss.setReuseAddress(true);
                ss.bind(new InetSocketAddress(PORT));
                socket = ss;
                while (!ss.isClosed()) {
                    Socket c = ss.accept();
                    pool.execute(() -> handle(c));
                }
            } catch (Exception ignored) { }
        }, "viewer-server");
        t.setDaemon(true);
        t.start();
    }

    public void stop() {
        try { if (socket != null) socket.close(); } catch (Exception ignored) { }
        pool.shutdownNow();
    }

    public synchronized void publish(String json) {
        if (json != null && !json.equals(state)) { state = json; version++; }
    }

    /** iface name -> "cell" | "wifi" | "vpn" | "eth", filled by the activity from ConnectivityManager. */
    public volatile Map<String, String> netKinds = new HashMap<>();

    public String infoJson() {
        StringBuilder sb = new StringBuilder("{\"port\":").append(PORT).append(",\"pin\":\"").append(pin).append("\",\"ips\":[");
        List<String[]> ips = ipv4s(netKinds);
        for (int i = 0; i < ips.size(); i++) sb.append(i > 0 ? "," : "").append('"').append(ips.get(i)[0]).append('"');
        sb.append("],\"ifs\":[");   // interface names, so the app can label hotspot / Wi-Fi / USB
        for (int i = 0; i < ips.size(); i++) sb.append(i > 0 ? "," : "").append('"').append(ips.get(i)[1].replaceAll("[^A-Za-z0-9_.-]", "")).append('"');
        sb.append("],\"kinds\":[");
        for (int i = 0; i < ips.size(); i++) sb.append(i > 0 ? "," : "").append('"').append(ips.get(i)[2]).append('"');
        long seen = lastSeen == 0 ? -1 : System.currentTimeMillis() - lastSeen;
        return sb.append("],\"lastSeenMs\":").append(seen).append('}').toString();
    }

    private static final java.util.regex.Pattern CELL_NAME =
        java.util.regex.Pattern.compile("^(rmnet|r_rmnet|ccmni|v4-|clat|dummy|seth|sipa|pdp|ppp|wwan|qmi|tun|ipsec|ims|epdg|rev_rmnet|cc2mni|mhi)");

    /** Addresses a PC could reach: hotspot / USB tethering first, then Wi-Fi. Mobile data (carrier NAT, e.g. 10.x) is dropped. */
    public static List<String[]> ipv4s(Map<String, String> kinds) {
        List<String[]> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName(), k = kinds == null ? null : kinds.get(name);
                if ("cell".equals(k) || "vpn".equals(k) || CELL_NAME.matcher(name).find()) continue;
                String kind = k != null ? k                                     // a network the phone itself uses
                    : name.matches("^(rndis|usb|ncm).*") ? "usb"
                    : name.matches("^(ap|swlan|softap|wlan|wigig|wifi).*") ? "ap" // a Wi-Fi iface the phone does not use as a client = its hotspot
                    : name.startsWith("bt") ? "bt" : "other";
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (!(a instanceof Inet4Address)) continue;
                    byte[] b = a.getAddress();
                    int b0 = b[0] & 255, b1 = b[1] & 255;
                    if (b0 == 192 && b1 == 0) continue;                         // 464xlat
                    if (b0 == 100 && b1 >= 64 && b1 < 128) continue;            // carrier-grade NAT
                    if (b0 == 169 && b1 == 254) continue;                       // link-local
                    out.add(new String[]{a.getHostAddress(), name, kind});
                }
            }
        } catch (Exception ignored) { }
        List<String> order = java.util.Arrays.asList("ap", "usb", "eth", "wifi", "bt", "other");
        out.sort((x, y) -> order.indexOf(x[2]) - order.indexOf(y[2]));
        return out;
    }

    // ------------------------------------------------------------------ HTTP

    private void handle(Socket c) {
        try (Socket s = c) {
            s.setSoTimeout(10_000);
            InputStream in = s.getInputStream();
            String head = readHead(in);
            if (head == null) return;
            String[] lines = head.split("\r\n");
            String[] rl = lines[0].split(" ");
            if (rl.length < 2) return;
            String method = rl[0], target = rl[1];
            String path = target.contains("?") ? target.substring(0, target.indexOf('?')) : target;
            String query = target.contains("?") ? target.substring(target.indexOf('?') + 1) : "";
            String givenPin = "";
            int len = 0;
            for (int i = 1; i < lines.length; i++) {
                int k = lines[i].indexOf(':');
                if (k < 0) continue;
                String name = lines[i].substring(0, k).trim().toLowerCase(Locale.ROOT), val = lines[i].substring(k + 1).trim();
                if (name.equals("x-pin")) givenPin = val;
                if (name.equals("content-length")) try { len = Integer.parseInt(val); } catch (NumberFormatException ignored) { }
            }
            OutputStream out = s.getOutputStream();

            if (method.equals("GET") && (path.equals("/") || path.equals("/index.html"))) { asset(out, "viewer.html", "text/html; charset=utf-8"); return; }
            if (method.equals("GET") && path.equals("/viewer.js")) { asset(out, "viewer.js", "text/javascript; charset=utf-8"); return; }
            if (method.equals("GET") && path.equals("/render.js")) { asset(out, "render.js", "text/javascript; charset=utf-8"); return; }
            if (method.equals("GET") && path.equals("/katex.min.js")) { asset(out, "katex.min.js", "text/javascript; charset=utf-8"); return; }
            if (method.equals("GET") && path.equals("/icon.svg")) { asset(out, "icon.svg", "image/svg+xml"); return; }

            if (path.equals("/state") || path.equals("/cmd")) {
                int auth = checkPin(givenPin);
                if (auth == 429) { send(out, 429, "text/plain", "locked".getBytes(StandardCharsets.UTF_8)); return; }
                if (auth != 200) { send(out, 401, "text/plain", "bad pin".getBytes(StandardCharsets.UTF_8)); return; }
                lastSeen = System.currentTimeMillis();
                if (method.equals("GET") && path.equals("/state")) {
                    long v = -1;
                    for (String kv : query.split("&")) if (kv.startsWith("v=")) try { v = Long.parseLong(kv.substring(2)); } catch (NumberFormatException ignored) { }
                    String st; long ver;
                    synchronized (this) { st = state; ver = version; }
                    if (v == ver) { send(out, 204, "text/plain", new byte[0]); return; }
                    send(out, 200, "application/json; charset=utf-8", ("{\"v\":" + ver + ",\"state\":" + st + "}").getBytes(StandardCharsets.UTF_8));
                    return;
                }
                if (method.equals("POST") && path.equals("/cmd") && len > 0 && len <= 16_384) {
                    byte[] body = new byte[len];
                    int got = 0;
                    while (got < len) { int r = in.read(body, got, len - got); if (r < 0) break; got += r; }
                    handler.onCommand(new String(body, 0, got, StandardCharsets.UTF_8));
                    send(out, 200, "text/plain", "ok".getBytes(StandardCharsets.UTF_8));
                    return;
                }
            }
            send(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) { }
    }

    private synchronized int checkPin(String given) {
        long now = System.currentTimeMillis();
        if (now < lockedUntil) return 429;
        boolean ok = MessageDigest.isEqual(given.getBytes(StandardCharsets.UTF_8), pin.getBytes(StandardCharsets.UTF_8));
        if (ok) { fails = 0; return 200; }
        if (++fails >= MAX_FAILS) { fails = 0; lockedUntil = now + LOCKOUT_MS; }
        return 401;
    }

    private static String readHead(InputStream in) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int prev3 = 0, c;
        while ((c = in.read()) >= 0) {
            b.write(c);
            prev3 = (prev3 << 8 | c) & 0xFFFFFFFF;
            if (prev3 == 0x0D0A0D0A) return b.toString("UTF-8");
            if (b.size() > 16_384) return null;
        }
        return null;
    }

    private void asset(OutputStream out, String name, String type) throws Exception {
        try (InputStream a = ctx.getAssets().open(name)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192]; int r;
            while ((r = a.read(buf)) > 0) b.write(buf, 0, r);
            send(out, 200, type, b.toByteArray());
        }
    }

    private static void send(OutputStream out, int code, String type, byte[] body) throws Exception {
        String reason = code == 200 ? "OK" : code == 204 ? "No Content" : code == 401 ? "Unauthorized" : code == 429 ? "Too Many Requests" : "Not Found";
        String h = "HTTP/1.1 " + code + " " + reason + "\r\n"
            + "Content-Type: " + type + "\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "Cache-Control: no-store\r\n"
            + "X-Content-Type-Options: nosniff\r\n"
            + "Referrer-Policy: no-referrer\r\n"
            + "Connection: close\r\n\r\n";
        out.write(h.getBytes(StandardCharsets.UTF_8));
        out.write(body);
        out.flush();
    }
}
