package com.voxcraft.voicestudio;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "VocalPulseNative")
public class VocalPulsePlugin extends Plugin {
    private static final ExecutorService EXECUTOR = Executors.newCachedThreadPool();

    @PluginMethod
    public void fetchVoices(PluginCall call) {
        EXECUTOR.execute(() -> {
            try {
                String json = EdgeTtsClient.fetchVoicesJson();
                JSObject ret = new JSObject();
                ret.put("voicesJson", json);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed to load online voices: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void synthesize(PluginCall call) {
        final String text = call.getString("text", "");
        final String voice = call.getString("voice", "hi-IN-MadhurNeural");
        final String rate = call.getString("rate", "+0%");
        final String pitch = call.getString("pitch", "+0Hz");
        final String volume = call.getString("volume", "+0%");

        if (text == null || text.trim().isEmpty()) {
            call.reject("Text is empty");
            return;
        }

        EXECUTOR.execute(() -> {
            try {
                byte[] mp3 = EdgeTtsClient.synthesizeMp3(text, voice, rate, pitch, volume);
                JSObject ret = new JSObject();
                ret.put("base64", Base64.encodeToString(mp3, Base64.NO_WRAP));
                ret.put("mimeType", "audio/mpeg");
                ret.put("engine", "edge-neural");
                ret.put("sizeBytes", mp3.length);
                call.resolve(ret);
            } catch (Exception onlineErr) {
                // Offline fallback using Android built-in TextToSpeech
                try {
                    byte[] wav = synthesizeOfflineAndroid(text, voice, rate, pitch);
                    JSObject ret = new JSObject();
                    ret.put("base64", Base64.encodeToString(wav, Base64.NO_WRAP));
                    ret.put("mimeType", "audio/wav");
                    ret.put("engine", "android-offline");
                    ret.put("sizeBytes", wav.length);
                    call.resolve(ret);
                } catch (Exception offlineErr) {
                    call.reject(
                        "TTS failed (online: " + onlineErr.getMessage() + "; offline: " + offlineErr.getMessage() + ")",
                        onlineErr
                    );
                }
            }
        });
    }

    @PluginMethod
    public void saveAudioFile(PluginCall call) {
        final String filename = call.getString("filename", "vocalpulse_audio.mp3");
        final String base64 = call.getString("base64", "");
        final String mimeType = call.getString("mimeType", "audio/mpeg");

        if (base64 == null || base64.isEmpty()) {
            call.reject("No audio data to save");
            return;
        }

        EXECUTOR.execute(() -> {
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                String savedLocation;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                    values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/VocalPulseAI");
                    ContentResolver resolver = getContext().getContentResolver();
                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        throw new IllegalStateException("Could not create MediaStore entry");
                    }
                    try (OutputStream os = resolver.openOutputStream(uri)) {
                        if (os == null) throw new IllegalStateException("Null MediaStore OutputStream");
                        os.write(bytes);
                    }
                    savedLocation = "Downloads/VocalPulseAI/" + filename;
                } else {
                    File dir = new File(getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "VocalPulseAI");
                    if (!dir.exists()) dir.mkdirs();
                    File outFile = new File(dir, filename);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(bytes);
                    }
                    savedLocation = outFile.getAbsolutePath();
                }

                JSObject ret = new JSObject();
                ret.put("savedPath", savedLocation);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Save failed: " + e.getMessage(), e);
            }
        });
    }

    private byte[] synthesizeOfflineAndroid(String text, String voice, String rateStr, String pitchStr) throws Exception {
        File outFile = new File(getContext().getCacheDir(), "vp_offline_" + UUID.randomUUID() + ".wav");
        CountDownLatch initLatch = new CountDownLatch(1);
        CountDownLatch synthLatch = new CountDownLatch(1);
        AtomicBoolean initOk = new AtomicBoolean(false);
        AtomicBoolean synthOk = new AtomicBoolean(false);

        final TextToSpeech[] holder = new TextToSpeech[1];
        Handler mainHandler = new Handler(Looper.getMainLooper());
        mainHandler.post(() -> {
            try {
                holder[0] = new TextToSpeech(getContext().getApplicationContext(), status -> {
                    initOk.set(status == TextToSpeech.SUCCESS);
                    initLatch.countDown();
                });
            } catch (Exception e) {
                initLatch.countDown();
            }
        });

        try {
            if (!initLatch.await(8, TimeUnit.SECONDS) || !initOk.get()) {
                throw new IllegalStateException("Android offline TTS engine unavailable");
            }

            TextToSpeech tts = holder[0];
            Locale locale = voice.startsWith("hi") ? new Locale("hi", "IN")
                : voice.startsWith("ur") ? new Locale("ur", "IN")
                : voice.startsWith("en-IN") ? new Locale("en", "IN")
                : voice.startsWith("en-GB") ? Locale.UK
                : Locale.US;
            tts.setLanguage(locale);

            float rate = 1.0f;
            try {
                int r = Integer.parseInt(rateStr.replace("%", "").replace("+", "").trim());
                rate = Math.max(0.5f, Math.min(2.0f, 1.0f + (r / 100.0f)));
            } catch (Exception ignored) {}
            float pitch = 1.0f;
            try {
                int p = Integer.parseInt(pitchStr.replace("Hz", "").replace("+", "").trim());
                pitch = Math.max(0.6f, Math.min(1.6f, 1.0f + (p / 60.0f)));
            } catch (Exception ignored) {}
            tts.setSpeechRate(rate);
            tts.setPitch(pitch);

            String utteranceId = UUID.randomUUID().toString();
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) {
                    if (utteranceId.equals(id)) {
                        synthOk.set(true);
                        synthLatch.countDown();
                    }
                }
                @Override public void onError(String id) {
                    if (utteranceId.equals(id)) synthLatch.countDown();
                }
            });

            int res = tts.synthesizeToFile(text, null, outFile, utteranceId);
            if (res != TextToSpeech.SUCCESS) {
                throw new IllegalStateException("synthesizeToFile returned error " + res);
            }
            if (!synthLatch.await(25, TimeUnit.SECONDS) || !synthOk.get() || !outFile.exists()) {
                throw new IllegalStateException("Offline TTS timed out");
            }

            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            try (FileInputStream fis = new FileInputStream(outFile)) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = fis.read(buf)) > 0) bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        } finally {
            CountDownLatch shutdownLatch = new CountDownLatch(1);
            mainHandler.post(() -> {
                try {
                    if (holder[0] != null) {
                        holder[0].stop();
                        holder[0].shutdown();
                    }
                } catch (Exception ignored) {
                } finally {
                    shutdownLatch.countDown();
                }
            });
            try { shutdownLatch.await(2, TimeUnit.SECONDS); } catch (InterruptedException ignored) {}
            if (outFile.exists()) outFile.delete();
        }
    }
}
