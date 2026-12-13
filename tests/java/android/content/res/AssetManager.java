package android.content.res;
public class AssetManager {
    private final String dir;
    public AssetManager(String dir) { this.dir = dir; }
    public java.io.InputStream open(String name) throws java.io.IOException { return new java.io.FileInputStream(dir + "/" + name); }
}
