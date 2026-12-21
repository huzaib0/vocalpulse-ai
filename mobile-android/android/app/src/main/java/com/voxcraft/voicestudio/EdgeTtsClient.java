package com.voxcraft.voicestudio;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;

/**
 * Pure Java client for Microsoft Edge Online Neural TTS (voice list + WSS synthesis + Sec-MS-GEC v2 DRM).
 */
public final class EdgeTtsClient {
    public static final String BASE_URL = "speech.platform.bing.com/consumer/speech/synthesize/readaloud";
    public static final String TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
    public static final String WSS_URL = "wss://" + BASE_URL + "/edge/v1?TrustedClientToken=" + TRUSTED_CLIENT_TOKEN;
    public static final String VOICE_LIST_URL = "https://" + BASE_URL + "/voices/list?trustedclienttoken=" + TRUSTED_CLIENT_TOKEN;
    public static final String CHROMIUM_FULL_VERSION = "143.0.3650.75";
    public static final String CHROMIUM_MAJOR_VERSION = "143";
    public static final String SEC_MS_GEC_VERSION = "2-" + CHROMIUM_FULL_VERSION;

    private static final double WIN_EPOCH = 11644473600.0;
    private static final double S_TO_NS = 1e9;
    private static final long U32_MASK = 0xFFFFFFFFL;

    private static final long[] SHA256_INITIAL = {
        0x6A09E667L, 0xBB67AE85L, 0x3C6EF372L, 0xA54FF53AL,
        0x510E527FL, 0x9B05688CL, 0x1F83D9ABL, 0x5BE0CD19L,
    };
    private static final long[] SHA256_STATE = {
        0xFD9FBEA2L, 0x91243CE7L, 0xBE499094L, 0xCD2E1E0AL,
        0x6C006F49L, 0x04BD35ABL, 0xFEB0A7E4L, 0x03EFFBD2L,
    };
    private static final long[] SHA256_SCHEDULE = {
        0xEB24BF9EL, 0x1558691FL, 0xA0C09EE2L, 0x0CFA32BAL,
        0xA622EE8CL, 0xD1DD9491L, 0xC0DD25A0L, 0xF9E70AB6L,
        0xF0C31573L, 0x7058CE4EL, 0x7188E606L, 0x00E5AB33L,
        0xD258B060L, 0x72766564L,
    };
    private static final long[] SHA256_ROUND_CONSTANTS = {
        0x428A2F98L, 0x71374491L, 0xB5C0FBCFL, 0xE9B5DBA5L, 0x3956C25BL, 0x59F111F1L, 0x923F82A4L, 0xAB1C5ED5L,
        0xD807AA98L, 0x12835B01L, 0x243185BEL, 0x550C7DC3L, 0x72BE5D74L, 0x80DEB1FEL, 0x9BDC06A7L, 0xC19BF174L,
        0xE49B69C1L, 0xEFBE4786L, 0x0FC19DC6L, 0x240CA1CCL, 0x2DE92C6FL, 0x4A7484AAL, 0x5CB0A9DCL, 0x76F988DAL,
        0x983E5152L, 0xA831C66DL, 0xB00327C8L, 0xBF597FC7L, 0xC6E00BF3L, 0xD5A79147L, 0x06CA6351L, 0x14292967L,
        0x27B70A85L, 0x2E1B2138L, 0x4D2C6DFCL, 0x53380D13L, 0x650A7354L, 0x766A0ABBL, 0x81C2C92EL, 0x92722C85L,
        0xA2BFE8A1L, 0xA81A664BL, 0xC24B8B70L, 0xC76C51A3L, 0xD192E819L, 0xD6990624L, 0xF40E3585L, 0x106AA070L,
        0x19A4C116L, 0x1E376C08L, 0x2748774CL, 0x34B0BCB5L, 0x391C0CB3L, 0x4ED8AA4AL, 0x5B9CCA4FL, 0x682E6FF3L,
        0x748F82EEL, 0x78A5636FL, 0x84C87814L, 0x8CC70208L, 0x90BEFFFAL, 0xA4506CEBL, 0xBEF9A3F7L, 0xC67178F2L,
    };
    private static final long SHA256_ADJUSTMENT = 0xC9DC06A7L;
    private static final long[] SHA256_BLOCK_CONSTANTS;
    private static final long SHA256_SIGMA0_ADJUSTMENT = 0x059C0B80L;
    private static final long SHA256_SIGMA1_ADJUSTMENT = 0x000B92C0L;

    static {
        SHA256_BLOCK_CONSTANTS = SHA256_ROUND_CONSTANTS.clone();
        SHA256_BLOCK_CONSTANTS[14] = SHA256_ADJUSTMENT;
    }

    private static final long[][] CS64_COEFFICIENTS = {
        {0xE82E91B1L, 0xB32700D0L},
        {0x44DE24C6L, 0x88DFF51DL},
        {0x3BEB65BCL, 0x29514038L},
        {0xC89C5933L, 0xB328CBDFL},
        {0x8D1EC211L, 0xD405B4D5L},
        {0x314EF5D5L, 0x26E55F3CL},
        {0xE92491B1L, 0x607801C6L},
        {0xF0A5B9D5L, 0x82B2C1FBL},
        {0x06064CF3L, 0xFA51A3DAL},
        {0xDA79FA60L, 0x207CC464L},
        {0xBED20560L, 0x3C3C74F3L},
        {0x89F9C9F8L, 0xD2D14B61L},
        {0x35FA38C6L, 0xBB04A2C1L},
        {0xCB49E3C6L, 0xC5626167L},
    };
    private static final long CS64_FACTOR = 0x82893933L;
    private static final long CS64_ADJUSTMENT0 = 0xF2F90B1AL;
    private static final long CS64_ADJUSTMENT1 = 0x0B1A0000L;

    private static volatile double clockSkewSeconds = 0.0;
    private static final SecureRandom RNG = new SecureRandom();
    private static final OkHttpClient HTTP_CLIENT = new OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build();

    private EdgeTtsClient() {}

    private static long rol16(long v) {
        v &= U32_MASK;
        return ((v << 16) | (v >>> 16)) & U32_MASK;
    }

    private static long rotr32(long v, int bits) {
        v &= U32_MASK;
        return ((v >>> bits) | (v << (32 - bits))) & U32_MASK;
    }

    private static long sigma0(long v) {
        v &= U32_MASK;
        return ((v >>> 7) ^ (v << 25) ^ (v >>> 18) ^ (v << 14) ^ (v >>> 3)) & U32_MASK;
    }

    private static long sigma1(long v) {
        v &= U32_MASK;
        return ((v >>> 17) ^ (v << 15) ^ (v >>> 19) ^ (v << 13) ^ (v >>> 10)) & U32_MASK;
    }

    private static void expandSha256Schedule(List<Long> words, int firstWord) {
        for (int i = firstWord; i < 64; i++) {
            long x = words.get(i - 2);
            long y = words.get(i - 15);
            long s1 = (x >>> 17) ^ (x << 15) ^ (x >>> 19) ^ (x << 13) ^ (x >>> 10);
            long s0 = (y >>> 7) ^ (y << 25) ^ (y >>> 18) ^ (y << 14) ^ (y >>> 3);
            words.add((s1 + words.get(i - 7) + s0 + words.get(i - 16)) & U32_MASK);
        }
    }

    private static long[] sha256Rounds(long[] state, List<Long> words, int firstRound) {
        long a = state[0], b = state[1], c = state[2], d = state[3];
        long e = state[4], f = state[5], g = state[6], h = state[7];
        long[] constants = (firstRound == 14) ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS;
        int aligned = Math.min(64, ((firstRound + 7) / 8) * 8);

        for (int i = firstRound; i < aligned; i++) {
            long s1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
            long ch = (g ^ (e & (f ^ g))) & U32_MASK;
            long t1 = (h + s1 + ch + constants[i] + words.get(i)) & U32_MASK;
            long s0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
            long maj = ((a & b) | (c & (a | b))) & U32_MASK;
            long t2 = (s0 + maj) & U32_MASK;

            long nextA = (t1 + t2) & U32_MASK;
            long nextE = (d + t1) & U32_MASK;
            h = g; g = f; f = e; e = nextE;
            d = c; c = b; b = a; a = nextA;
        }

        for (int i = aligned; i < 64; i += 8) {
            long t1;
            t1 = (h + (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) + (g ^ (e & (f ^ g))) + constants[i] + words.get(i)) & U32_MASK;
            d = (d + t1) & U32_MASK;
            h = (t1 + (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) + ((a & b) | (c & (a | b)))) & U32_MASK;

            t1 = (g + (rotr32(d, 6) ^ rotr32(d, 11) ^ rotr32(d, 25)) + (f ^ (d & (e ^ f))) + constants[i + 1] + words.get(i + 1)) & U32_MASK;
            c = (c + t1) & U32_MASK;
            g = (t1 + (rotr32(h, 2) ^ rotr32(h, 13) ^ rotr32(h, 22)) + ((h & a) | (b & (h | a)))) & U32_MASK;

            t1 = (f + (rotr32(c, 6) ^ rotr32(c, 11) ^ rotr32(c, 25)) + (e ^ (c & (d ^ e))) + constants[i + 2] + words.get(i + 2)) & U32_MASK;
            b = (b + t1) & U32_MASK;
            f = (t1 + (rotr32(g, 2) ^ rotr32(g, 13) ^ rotr32(g, 22)) + ((g & h) | (a & (g | h)))) & U32_MASK;

            t1 = (e + (rotr32(b, 6) ^ rotr32(b, 11) ^ rotr32(b, 25)) + (d ^ (b & (c ^ d))) + constants[i + 3] + words.get(i + 3)) & U32_MASK;
            a = (a + t1) & U32_MASK;
            e = (t1 + (rotr32(f, 2) ^ rotr32(f, 13) ^ rotr32(f, 22)) + ((f & g) | (h & (f | g)))) & U32_MASK;

            t1 = (d + (rotr32(a, 6) ^ rotr32(a, 11) ^ rotr32(a, 25)) + (c ^ (a & (b ^ c))) + constants[i + 4] + words.get(i + 4)) & U32_MASK;
            h = (h + t1) & U32_MASK;
            d = (t1 + (rotr32(e, 2) ^ rotr32(e, 13) ^ rotr32(e, 22)) + ((e & f) | (g & (e | f)))) & U32_MASK;

            t1 = (c + (rotr32(h, 6) ^ rotr32(h, 11) ^ rotr32(h, 25)) + (b ^ (h & (a ^ b))) + constants[i + 5] + words.get(i + 5)) & U32_MASK;
            g = (g + t1) & U32_MASK;
            c = (t1 + (rotr32(d, 2) ^ rotr32(d, 13) ^ rotr32(d, 22)) + ((d & e) | (f & (d | e)))) & U32_MASK;

            t1 = (b + (rotr32(g, 6) ^ rotr32(g, 11) ^ rotr32(g, 25)) + (a ^ (g & (h ^ a))) + constants[i + 6] + words.get(i + 6)) & U32_MASK;
            f = (f + t1) & U32_MASK;
            b = (t1 + (rotr32(c, 2) ^ rotr32(c, 13) ^ rotr32(c, 22)) + ((c & d) | (e & (c | d)))) & U32_MASK;

            t1 = (a + (rotr32(f, 6) ^ rotr32(f, 11) ^ rotr32(f, 25)) + (h ^ (f & (g ^ h))) + constants[i + 7] + words.get(i + 7)) & U32_MASK;
            e = (e + t1) & U32_MASK;
            a = (t1 + (rotr32(b, 2) ^ rotr32(b, 13) ^ rotr32(b, 22)) + ((b & c) | (d & (b | c)))) & U32_MASK;
        }
        return new long[]{a, b, c, d, e, f, g, h};
    }

    private static long[] sha256Init(byte[] prefix7) {
        List<Long> words = new ArrayList<>(64);
        for (int i = 0; i < 14; i++) words.add(0L);
        long w14 = ((prefix7[0] & 0xFFL) << 16) | ((prefix7[1] & 0xFFL) << 8) | (prefix7[2] & 0xFFL);
        long w15 = ((prefix7[3] & 0xFFL) << 24) | ((prefix7[4] & 0xFFL) << 16) | ((prefix7[5] & 0xFFL) << 8) | (prefix7[6] & 0xFFL);
        words.add(w14);
        words.add(w15);

        for (int i = 16; i < 30; i++) {
            long val = SHA256_SCHEDULE[i - 16];
            if (i - 2 >= 14) {
                long s1 = sigma1(words.get(i - 2));
                val += (i == 16) ? (s1 ^ SHA256_SIGMA1_ADJUSTMENT) : s1;
            }
            if (i - 7 >= 14) {
                val += words.get(i - 7);
            }
            if (i - 15 >= 14) {
                long s0 = sigma0(words.get(i - 15));
                val += (i == 29) ? (s0 ^ SHA256_SIGMA0_ADJUSTMENT) : s0;
            }
            words.add(val & U32_MASK);
        }
        words.add((sigma1(words.get(28)) + words.get(23) + sigma0(words.get(15)) + words.get(14)
            + SHA256_ADJUSTMENT - SHA256_ROUND_CONSTANTS[14]) & U32_MASK);
        expandSha256Schedule(words, 31);
        long[] working = sha256Rounds(SHA256_STATE, words, 14);
        long[] out = new long[8];
        for (int i = 0; i < 8; i++) out[i] = (SHA256_INITIAL[i] + working[i]) & U32_MASK;
        return out;
    }

    private static byte[] sha256Digest(byte[] data) {
        if (data.length < 7) throw new IllegalArgumentException("Token data must be >= 7 bytes");
        long length = 57L + data.length;
        int zeroPad = Math.floorMod(55L - length, 64);
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        bos.write(data, 7, data.length - 7);
        bos.write(0x80);
        for (int i = 0; i < zeroPad; i++) bos.write(0x00);
        ByteBuffer lenBuf = ByteBuffer.allocate(8).order(ByteOrder.BIG_ENDIAN).putLong(length * 8L);
        bos.write(lenBuf.array(), 0, 8);
        byte[] padded = bos.toByteArray();

        byte[] p7 = new byte[7];
        System.arraycopy(data, 0, p7, 0, 7);
        long[] state = sha256Init(p7);

        for (int off = 0; off < padded.length; off += 64) {
            List<Long> words = new ArrayList<>(64);
            ByteBuffer bb = ByteBuffer.wrap(padded, off, 64).order(ByteOrder.BIG_ENDIAN);
            for (int w = 0; w < 16; w++) words.add(bb.getInt() & U32_MASK);
            expandSha256Schedule(words, 16);
            long[] working = sha256Rounds(state, words, 0);
            for (int i = 0; i < 8; i++) state[i] = (state[i] + working[i]) & U32_MASK;
        }
        ByteBuffer out = ByteBuffer.allocate(32).order(ByteOrder.BIG_ENDIAN);
        for (long s : state) out.putInt((int) s);
        return out.array();
    }

    private static List<Long> wordsLe4Even(byte[] data) {
        int rem = Math.floorMod(-data.length, 4);
        byte[] padded = new byte[data.length + rem];
        System.arraycopy(data, 0, padded, 0, data.length);
        List<Long> words = new ArrayList<>(padded.length / 4 + 1);
        ByteBuffer bb = ByteBuffer.wrap(padded).order(ByteOrder.LITTLE_ENDIAN);
        while (bb.hasRemaining()) words.add(bb.getInt() & U32_MASK);
        if ((words.size() & 1) == 1) words.add(0L);
        return words;
    }

    private static long[] cs64Digest(byte[] data, byte[] digest) {
        ByteBuffer bb = ByteBuffer.wrap(digest).order(ByteOrder.LITTLE_ENDIAN);
        long keyA = (bb.getInt() & U32_MASK) | 1L;
        long keyB = (bb.getInt() & U32_MASK) | 1L;
        long f0 = (keyA * CS64_FACTOR) & U32_MASK;
        long f1 = (keyB * CS64_FACTOR) & U32_MASK;

        List<Long> terms = new ArrayList<>();
        List<Long> offsets = new ArrayList<>();
        for (int i = 0; i < CS64_COEFFICIENTS.length; i++) {
            terms.add((CS64_COEFFICIENTS[i][0] * ((i % 2 == 0) ? f0 : f1)) & U32_MASK);
            offsets.add(CS64_COEFFICIENTS[i][1]);
        }

        byte[] prefixed = new byte[data.length + 1];
        prefixed[0] = 0;
        System.arraycopy(data, 0, prefixed, 1, data.length);
        List<Long> evenWords = wordsLe4Even(prefixed);
        for (int i = 0; i < evenWords.size(); i++) {
            long word = evenWords.get(i);
            long term = word * ((i % 2 == 0) ? keyA : keyB);
            long offset = rol16(word) * ((i % 2 == 0) ? 0xEF0569FBL : 0xC31713DBL);
            if (i == 0) {
                term += CS64_ADJUSTMENT0 * f0;
                offset += CS64_ADJUSTMENT1;
            }
            terms.add(term & U32_MASK);
            offsets.add(offset & U32_MASK);
        }

        long swapAcc = 0, swapLast = 0, state = 0, acc = 0;
        for (int i = 0; i < terms.size(); i += 2) {
            long x = terms.get(i);
            long y = terms.get(i + 1);
            long t = rol16((offsets.get(i) + x) & U32_MASK);
            long q = (t * 0x76F50F34L) & U32_MASK;
            swapAcc = (swapAcc + ((rol16(q) * 0xC3EFEA97L + q) & U32_MASK)) & U32_MASK;

            t = rol16((offsets.get(i + 1) + y) & U32_MASK);
            q = (t * 0x1881CE3CL) & U32_MASK;
            swapLast = (rol16(q) * 0x35BD1EC9L + q) & U32_MASK;
            swapAcc = (swapAcc + swapLast) & U32_MASK;

            state = (state * keyA + x) & U32_MASK;
            state = (rol16(state) * 0xCF98B111L) & U32_MASK;
            state = (rol16(state) * 0x87085B9FL) & U32_MASK;
            state = (rol16(state) * 0x12CEB96DL) & U32_MASK;
            state = (rol16(state) * 0x257E1D83L) & U32_MASK;
            acc += state;

            t = (state * keyB + y) & U32_MASK;
            t = (rol16(t) * 0xA27416F5L) & U32_MASK;
            t = (rol16(t) * 0xD38396FFL) & U32_MASK;
            state = (rol16((rol16(t) * 0x7C932B89L) & U32_MASK) * 0xBFA49F69L) & U32_MASK;
            acc += state;
        }
        return new long[]{(swapLast ^ state) & U32_MASK, (swapAcc ^ acc) & U32_MASK};
    }

    private static String toHexUpper(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) sb.append(String.format(Locale.US, "%02X", b & 0xFF));
        return sb.toString();
    }

    public static String generateSecMsGecV2(double unixSeconds) {
        double ticks = unixSeconds + WIN_EPOCH;
        ticks -= (ticks % 300.0);
        ticks *= (S_TO_NS / 100.0);
        String payload = String.format(Locale.US, "%.0f%s", ticks, TRUSTED_CLIENT_TOKEN);
        byte[] data = payload.getBytes(StandardCharsets.US_ASCII);
        byte[] digest = sha256Digest(data);
        long[] cs = cs64Digest(data, digest);
        byte[] csBytes = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
            .putInt((int) cs[0]).putInt((int) cs[1]).array();
        return toHexUpper(csBytes) + "-" + toHexUpper(digest);
    }

    public static String generateSecMsGecNow() {
        double now = (System.currentTimeMillis() / 1000.0) + clockSkewSeconds;
        return generateSecMsGecV2(now);
    }

    private static String generateMuid() {
        byte[] b = new byte[16];
        RNG.nextBytes(b);
        return toHexUpper(b);
    }

    private static String dateString() {
        SimpleDateFormat sdf = new SimpleDateFormat("EEE MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date());
    }

    private static String xmlEscape(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
            .replace("'", "&apos;");
    }

    private static String sanitizeText(String text) {
        StringBuilder sb = new StringBuilder(text.length());
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if ((ch <= 8) || (ch >= 11 && ch <= 12) || (ch >= 14 && ch <= 31)) {
                sb.append(' ');
            } else {
                sb.append(ch);
            }
        }
        return sb.toString().trim();
    }

    public static String fetchVoicesJson() throws IOException {
        Request req = new Request.Builder()
            .url(VOICE_LIST_URL)
            .header("Authority", "speech.platform.bing.com")
            .header("Sec-CH-UA", "\" Not;A Brand\";v=\"99\", \"Microsoft Edge\";v=\"" + CHROMIUM_MAJOR_VERSION + "\", \"Chromium\";v=\"" + CHROMIUM_MAJOR_VERSION + "\"")
            .header("Sec-CH-UA-Mobile", "?0")
            .header("Accept", "*/*")
            .header("Sec-Fetch-Site", "none")
            .header("Sec-Fetch-Mode", "cors")
            .header("Sec-Fetch-Dest", "empty")
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" + CHROMIUM_MAJOR_VERSION + ".0.0.0 Safari/537.36 Edg/" + CHROMIUM_MAJOR_VERSION + ".0.0.0")
            .header("Accept-Language", "en-US,en;q=0.9")
            .build();
        try (Response resp = HTTP_CLIENT.newCall(req).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                throw new IOException("Voice list HTTP " + resp.code());
            }
            return resp.body().string();
        }
    }

    private static List<String> splitTextForTts(String text, int maxUtf8Bytes) {
        List<String> chunks = new ArrayList<>();
        String remaining = sanitizeText(text);
        while (!remaining.isEmpty()) {
            if (remaining.getBytes(StandardCharsets.UTF_8).length <= maxUtf8Bytes) {
                chunks.add(remaining);
                break;
            }
            // Binary/linear trim by UTF-8 byte budget (important for 3-byte Hindi Devanagari chars)
            int end = Math.min(remaining.length(), maxUtf8Bytes);
            while (end > 1 && remaining.substring(0, end).getBytes(StandardCharsets.UTF_8).length > maxUtf8Bytes) {
                end -= Math.max(1, (end - 1) / 8);
            }
            while (end < remaining.length()
                && remaining.substring(0, end + 1).getBytes(StandardCharsets.UTF_8).length <= maxUtf8Bytes) {
                end++;
            }
            // Avoid splitting a surrogate pair
            if (end > 1 && end < remaining.length() && Character.isHighSurrogate(remaining.charAt(end - 1))) {
                end--;
            }

            int splitAt = -1;
            int minBound = Math.max(1, end / 2);
            for (int i = end - 1; i >= minBound; i--) {
                char c = remaining.charAt(i);
                if (c == '।' || c == '.' || c == '!' || c == '?' || c == '\n') {
                    splitAt = i + 1;
                    break;
                }
            }
            if (splitAt < 0) {
                for (int i = end - 1; i >= minBound; i--) {
                    if (Character.isWhitespace(remaining.charAt(i))) {
                        splitAt = i + 1;
                        break;
                    }
                }
            }
            if (splitAt < 1) splitAt = Math.max(1, end);
            String part = remaining.substring(0, splitAt).trim();
            if (!part.isEmpty()) chunks.add(part);
            remaining = remaining.substring(splitAt).trim();
        }
        return chunks;
    }

    public static byte[] synthesizeMp3(String text, String voice, String rate, String pitch, String volume) throws Exception {
        List<String> chunks = splitTextForTts(text, 1600);
        if (chunks.isEmpty()) throw new IOException("Text is empty");
        ByteArrayOutputStream combined = new ByteArrayOutputStream();
        for (String chunk : chunks) {
            byte[] part = null;
            Exception lastErr = null;
            for (int attempt = 0; attempt < 3; attempt++) {
                try {
                    part = synthesizeOnce(chunk, voice, rate, pitch, volume);
                    lastErr = null;
                    break;
                } catch (ClockSkewException skewEx) {
                    lastErr = skewEx;
                } catch (Exception ex) {
                    lastErr = ex;
                    try { Thread.sleep(600L * (attempt + 1)); } catch (InterruptedException ignored) {}
                }
            }
            if (part == null) {
                throw (lastErr != null) ? lastErr : new IOException("TTS synthesis failed");
            }
            combined.write(part);
        }
        return combined.toByteArray();
    }

    private static final class ClockSkewException extends Exception {
        ClockSkewException(String msg) { super(msg); }
    }

    private static byte[] synthesizeOnce(String text, String voice, String rate, String pitch, String volume) throws Exception {
        String cleanText = xmlEscape(sanitizeText(text));
        String connId = UUID.randomUUID().toString().replace("-", "");
        String reqId = UUID.randomUUID().toString().replace("-", "");
        String url = WSS_URL
            + "&ConnectionId=" + connId
            + "&Sec-MS-GEC=" + generateSecMsGecNow()
            + "&Sec-MS-GEC-Version=" + SEC_MS_GEC_VERSION;

        Request req = new Request.Builder()
            .url(url)
            .header("Pragma", "no-cache")
            .header("Cache-Control", "no-cache")
            .header("Origin", "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold")
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" + CHROMIUM_MAJOR_VERSION + ".0.0.0 Safari/537.36 Edg/" + CHROMIUM_MAJOR_VERSION + ".0.0.0")
            .header("Accept-Language", "en-US,en;q=0.9")
            .header("Cookie", "muid=" + generateMuid() + ";")
            .build();

        ByteArrayOutputStream audioOut = new ByteArrayOutputStream();
        CountDownLatch latch = new CountDownLatch(1);
        AtomicBoolean turnEnded = new AtomicBoolean(false);
        AtomicReference<Throwable> errRef = new AtomicReference<>();

        WebSocket ws = HTTP_CLIENT.newWebSocket(req, new WebSocketListener() {
            @Override
            public void onOpen(WebSocket webSocket, Response response) {
                String ts = dateString();
                String configMsg = "X-Timestamp:" + ts + "\r\n"
                    + "Content-Type:application/json; charset=utf-8\r\n"
                    + "Path:speech.config\r\n\r\n"
                    + "{\"context\":{\"synthesis\":{\"audio\":{\"metadataoptions\":{"
                    + "\"sentenceBoundaryEnabled\":\"false\",\"wordBoundaryEnabled\":\"false\""
                    + "},\"outputFormat\":\"audio-24khz-48kbitrate-mono-mp3\"}}}}\r\n";
                webSocket.send(configMsg);

                String[] vParts = voice.split("-");
                String xmlLang = (vParts.length >= 2) ? (vParts[0] + "-" + vParts[1]) : "en-US";
                String ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='" + xmlEscape(xmlLang) + "'>"
                    + "<voice name='" + xmlEscape(voice) + "'>"
                    + "<prosody pitch='" + xmlEscape(pitch) + "' rate='" + xmlEscape(rate) + "' volume='" + xmlEscape(volume) + "'>"
                    + cleanText
                    + "</prosody></voice></speak>";
                String ssmlMsg = "X-RequestId:" + reqId + "\r\n"
                    + "Content-Type:application/ssml+xml\r\n"
                    + "X-Timestamp:" + ts + "Z\r\n"
                    + "Path:ssml\r\n\r\n"
                    + ssml;
                webSocket.send(ssmlMsg);
            }

            @Override
            public void onMessage(WebSocket webSocket, String message) {
                if (message.contains("Path:turn.end")) {
                    turnEnded.set(true);
                    webSocket.close(1000, "done");
                    latch.countDown();
                }
            }

            @Override
            public void onMessage(WebSocket webSocket, ByteString bytes) {
                byte[] data = bytes.toByteArray();
                if (data.length < 2) return;
                int headerLen = ((data[0] & 0xFF) << 8) | (data[1] & 0xFF);
                if (headerLen + 2 >= data.length) return;
                String header = new String(data, 2, headerLen, StandardCharsets.UTF_8);
                if (header.contains("Path:audio") && header.contains("Content-Type:audio/mpeg")) {
                    int audioStart = headerLen + 2;
                    audioOut.write(data, audioStart, data.length - audioStart);
                }
            }

            @Override
            public void onClosing(WebSocket webSocket, int code, String reason) {
                webSocket.close(1000, null);
                latch.countDown();
            }

            @Override
            public void onClosed(WebSocket webSocket, int code, String reason) {
                latch.countDown();
            }

            @Override
            public void onFailure(WebSocket webSocket, Throwable t, Response response) {
                if (turnEnded.get()) {
                    latch.countDown();
                    return;
                }
                if (response != null && response.code() == 403) {
                    String dateHeader = response.header("Date");
                    if (dateHeader != null) {
                        try {
                            SimpleDateFormat rfc = new SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US);
                            Date srv = rfc.parse(dateHeader);
                            if (srv != null) {
                                clockSkewSeconds += (srv.getTime() / 1000.0) - ((System.currentTimeMillis() / 1000.0) + clockSkewSeconds);
                                errRef.set(new ClockSkewException("Adjusted clock skew"));
                                latch.countDown();
                                return;
                            }
                        } catch (Exception ignored) {}
                    }
                }
                errRef.set(t != null ? t : new IOException("WebSocket failure"));
                latch.countDown();
            }
        });

        boolean completed = latch.await(60, TimeUnit.SECONDS);
        if (!completed) {
            ws.cancel();
            throw new IOException("TTS synthesis timed out");
        }
        Throwable err = errRef.get();
        if (err != null) {
            if (err instanceof ClockSkewException) throw (ClockSkewException) err;
            throw new IOException("Edge TTS error: " + err.getMessage(), err);
        }
        byte[] result = audioOut.toByteArray();
        if (result.length == 0) {
            throw new IOException("No audio received for voice " + voice);
        }
        return result;
    }
}
