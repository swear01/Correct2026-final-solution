import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import tw.ecc.examai.LocalServer;

// Runs the phone's real LocalServer on a plain JVM and checks hotspot-only access, state long-poll,
// command forwarding and static viewer files.
public class ServerTest {
    static int fails = 0;
    static void check(String what, boolean ok) { System.out.println((ok ? "ok   " : "FAIL ") + what); if (!ok) fails++; }

    public static void main(String[] args) throws Exception {
        String assets = args[0];
        Map<String, String> store = new HashMap<>();
        SharedPreferences prefs = new SharedPreferences() {
            public String getString(String k, String d) { return store.getOrDefault(k, d); }
            public Editor edit() { return new Editor() {
                public Editor putString(String k, String v) { store.put(k, v); return this; }
                public void apply() {}
            }; }
        };
        Context ctx = new Context() {
            public SharedPreferences getSharedPreferences(String n, int m) { return prefs; }
            public AssetManager getAssets() { return new AssetManager(assets); }
        };
        List<String> cmds = new CopyOnWriteArrayList<>();
        LocalServer s = new LocalServer(ctx, cmds::add);
        s.start();
        Thread.sleep(300);
        check("infoJson has port, no pin", s.infoJson().contains("\"port\":8080") && !s.infoJson().contains("pin"));
        java.util.Map<String, String> all = new java.util.HashMap<>();
        for (java.net.NetworkInterface ni : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) all.put(ni.getName(), "cell");
        check("interfaces of a mobile-data network are never offered", LocalServer.ipv4s(all).isEmpty());
        check("infoJson lists kinds", s.infoJson().contains("\"kinds\":["));
        s.publish("{\"groups\":[{\"id\":1,\"title\":\"t\",\"runs\":[]}]}");

        HttpClient c = HttpClient.newHttpClient();
        String base = "http://127.0.0.1:8080";
        java.util.function.BiFunction<String, String, HttpResponse<String>> get = (path, p) -> {
            try {
                HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(base + path));
                return c.send(b.build(), HttpResponse.BodyHandlers.ofString());
            } catch (Exception e) { throw new RuntimeException(e); }
        };
        check("viewer page served without PIN", get.apply("/", null).statusCode() == 200 && get.apply("/", null).body().contains("viewer.js"));
        check("render.js served", get.apply("/render.js", null).body().contains("boardHTML"));
        check("katex served", get.apply("/katex.min.js", null).body().contains("renderToString"));
        HttpResponse<String> st = get.apply("/state", null);
        check("state served over loopback with no PIN", st.statusCode() == 200 && st.body().contains("\"title\":\"t\""));
        String v = st.headers().firstValue("x-version").orElse(null);
        if (v == null) { java.util.regex.Matcher m = java.util.regex.Pattern.compile("\"v\":(\\d+)").matcher(st.body()); v = m.find() ? m.group(1) : "?"; }
        check("same version -> 204", get.apply("/state?v=" + v, null).statusCode() == 204);
        HttpResponse<String> post = c.send(HttpRequest.newBuilder(URI.create(base + "/cmd"))
                .POST(HttpRequest.BodyPublishers.ofString("{\"action\":\"judge\",\"id\":3}")).build(), HttpResponse.BodyHandlers.ofString());
        Thread.sleep(200);
        check("POST /cmd forwarded to the app", post.statusCode() == 200 && cmds.contains("{\"action\":\"judge\",\"id\":3}"));
        // a connection on a non-hotspot address (this machine's LAN / Wi-Fi IP) is refused
        String lan = null;
        for (java.net.NetworkInterface ni : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces()))
            if (ni.isUp() && !ni.isLoopback() && !ni.getName().matches("^(ap|swlan|softap|wlan|wigig|wifi|rndis|usb|ncm).*"))
                for (java.net.InetAddress a : java.util.Collections.list(ni.getInetAddresses())) if (a instanceof java.net.Inet4Address && lan == null) lan = a.getHostAddress();
        if (lan != null) {
            int code = c.send(HttpRequest.newBuilder(URI.create("http://" + lan + ":8080/state")).build(), HttpResponse.BodyHandlers.ofString()).statusCode();
            check("non-hotspot address refused (403)", code == 403);
        } else System.out.println("skip: no LAN address for the hotspot-only check");
        s.stop();
        if (fails > 0) { System.out.println(fails + " failed"); System.exit(1); }
        System.out.println("all server tests passed");
        System.exit(0);
    }
}
