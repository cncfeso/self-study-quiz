package com.cncfeso.selfstudyquiz;

import android.content.Context;
import android.util.Log;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** One Node instance per process, independent of activity rotation and recreation. */
final class LearningHost {
    final int port;
    final String key;
    final String origin;
    private static CompletableFuture<LearningHost> instance;
    private static native int run(String root, String data, String cache);

    private LearningHost(JSONObject state) throws Exception {
        port = state.getInt("port");
        key = state.getString("key");
        if (port < 1024 || port > 65535 || !key.matches("[0-9a-f]{64}"))
            throw new IOException("Invalid startup information");
        origin = "http://127.0.0.1:" + port;
    }

    static synchronized CompletableFuture<LearningHost> start(Context ctx) {
        if (instance != null) return instance;
        final Context app = ctx.getApplicationContext();
        final CompletableFuture<LearningHost> future = new CompletableFuture<>();
        instance = future;
        new Thread(() -> {
            try {
                File data = new File(app.getFilesDir(), "data");
                if (!data.isDirectory() && !data.mkdirs()) throw new IOException("Data directory");
                final File ready = new File(data, ".private/native.json");
                final File error = new File(data, ".startup-error");
                if ((ready.exists() && !ready.delete()) || (error.exists() && !error.delete()))
                    throw new IOException("Stale launch state");
                final File root = prepare(app);
                System.loadLibrary("c++_shared");
                System.loadLibrary("node");
                System.loadLibrary("quiz");
                Thread engine = new Thread(null, () -> {
                    try {
                        int code = run(root.getPath(), data.getPath(), app.getCacheDir().getPath());
                        future.completeExceptionally(new IOException("Runtime exited: " + code));
                    } catch (Throwable failure) {
                        future.completeExceptionally(failure);
                    }
                }, "QuizEngine", 8L * 1024 * 1024);
                engine.start();
                for (int i = 0; i < 450 && !future.isDone(); i++) {
                    if (ready.isFile()) {
                        future.complete(new LearningHost(new JSONObject(read(new FileInputStream(ready)))));
                        return;
                    }
                    if (error.isFile()) {
                        if ((app.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0)
                            Log.e("QuizHost", read(new FileInputStream(error)));
                        throw new IOException("Service initialization");
                    }
                    Thread.sleep(100);
                }
                future.completeExceptionally(new IOException("Service timeout"));
            } catch (Throwable failure) {
                future.completeExceptionally(failure);
            }
        }, "QuizStartup").start();
        return instance;
    }

    private static String read(InputStream source) throws IOException {
        try (InputStream in = source; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] bytes = new byte[4096];
            for (int n; (n = in.read(bytes)) != -1;) {
                out.write(bytes, 0, n);
                if (out.size() > 16384) throw new IOException("Unexpected launch file");
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8).trim();
        }
    }

    // Only replace our bundled read-only resources. A failed upgrade cannot touch learning data.
    private static File prepare(Context context) throws Exception {
        File root = new File(context.getNoBackupFilesDir(), "engines");
        String digest = read(context.getAssets().open("runtime.sha256"));
        if (!digest.matches("[a-f0-9]{64}")) throw new IOException("Invalid manifest");
        File current = new File(root, digest);
        if (new File(current, "bootstrap.cjs").isFile() && new File(current, "dist/index.html").isFile())
            return current;
        File stage = new File(root, "staging");
        clear(stage);
        if (!stage.mkdirs()) throw new IOException("Installation directory");
        String prefix = stage.getCanonicalPath() + File.separator;
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        try (DigestInputStream input = new DigestInputStream(context.getAssets().open("runtime.zip"), hash);
             ZipInputStream zip = new ZipInputStream(new BufferedInputStream(input, 65536))) {
            byte[] buffer = new byte[65536];
            for (ZipEntry item; (item = zip.getNextEntry()) != null;) {
                if (item.isDirectory()) continue;
                File out = new File(stage, item.getName());
                if (!out.getCanonicalPath().startsWith(prefix)) throw new IOException("Invalid path");
                File parent = out.getParentFile();
                if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("Cannot create directory");
                try (FileOutputStream stream = new FileOutputStream(out)) {
                    for (int n; (n = zip.read(buffer)) != -1;) stream.write(buffer, 0, n);
                }
                zip.closeEntry();
            }
            // Digest the central directory too. Bytes buffered by the zip reader already passed through input.
            while (input.read(buffer) != -1) { }
        }
        StringBuilder result = new StringBuilder(64);
        for (byte b : hash.digest()) result.append(String.format(Locale.ROOT, "%02x", b & 255));
        if (!digest.equals(result.toString())) throw new IOException("Damaged runtime");
        clear(current);
        if (!stage.renameTo(current)) throw new IOException("Cannot activate new runtime");
        File[] old = root.listFiles();
        if (old != null) for (File f : old)
            if (!f.equals(current) && f.getName().matches("[a-f0-9]{64}")) clear(f);
        return current;
    }

    private static void clear(File f) {
        if (f.isDirectory()) {
            File[] contents = f.listFiles();
            if (contents != null) for (File child : contents) clear(child);
        }
        if (f.exists()) f.delete();
    }
}
