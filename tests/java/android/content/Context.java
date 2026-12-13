package android.content;
// Minimal stand-in so LocalServer.java compiles and runs on a plain JVM in CI.
public abstract class Context {
    public static final int MODE_PRIVATE = 0;
    public abstract SharedPreferences getSharedPreferences(String name, int mode);
    public abstract android.content.res.AssetManager getAssets();
}
