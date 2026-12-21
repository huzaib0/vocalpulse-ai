import math
import shutil
import subprocess
import tempfile
import wave
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import numpy as np


def find_ffmpeg() -> Optional[str]:
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg  # type: ignore

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception:
        pass
    return None


def _decode_wav_samples(wav_path: Path) -> Tuple[np.ndarray, int]:
    """Read PCM16 mono/stereo WAV file into normalized float32 mono samples."""
    with wave.open(str(wav_path), "rb") as wf:
        n_channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        n_frames = wf.getnframes()
        sr = wf.getframerate()
        raw = wf.readframes(n_frames)
    if sampwidth == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        raise ValueError(f"Unsupported WAV bit depth ({sampwidth * 8}-bit); install ffmpeg for this format.")
    if n_channels > 1:
        data = data.reshape(-1, n_channels).mean(axis=1)
    return data, sr


def analyze_voice_sample(audio_path: Path) -> Dict[str, Any]:
    """Decode an uploaded/recorded voice sample (via ffmpeg or native WAV fallback) and extract F0 pitch & timbre."""
    ffmpeg_bin = find_ffmpeg()
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        wav_path = Path(tmp.name)

    try:
        if ffmpeg_bin:
            cmd = [
                ffmpeg_bin,
                "-y",
                "-i",
                str(audio_path),
                "-ac",
                "1",
                "-ar",
                "16000",
                "-sample_fmt",
                "s16",
                str(wav_path),
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
            if proc.returncode != 0 or not wav_path.exists():
                raise RuntimeError(f"FFmpeg decode error: {proc.stderr[-300:]}")
            samples, sr = _decode_wav_samples(wav_path)
        elif audio_path.suffix.lower() == ".wav":
            samples, sr = _decode_wav_samples(audio_path)
        else:
            raise RuntimeError(
                "FFmpeg is not installed on this PC. Please record using the Mic button or upload a .wav sample."
            )

        duration_sec = round(len(samples) / max(sr, 1), 2)

        if len(samples) < sr * 0.4:
            raise ValueError("Voice sample is too short. Please provide at least 1–2 seconds of speech.")

        # Frame-based energy & autocorrelation F0 estimation
        frame_len = int(sr * 0.04)  # 40ms
        hop = int(sr * 0.02)        # 20ms
        min_lag = int(sr / 340)     # 340 Hz max
        max_lag = int(sr / 75)      # 75 Hz min

        f0_values = []
        centroids = []
        rms_all = np.sqrt(np.mean(samples ** 2))
        thresh = max(0.012, float(rms_all) * 0.35)

        window = np.hanning(frame_len)
        freqs = np.fft.rfftfreq(frame_len, d=1.0 / sr)

        for start in range(0, len(samples) - frame_len, hop):
            frame = samples[start : start + frame_len]
            rms = float(np.sqrt(np.mean(frame ** 2)))
            if rms < thresh:
                continue

            centered = frame - np.mean(frame)
            ac = np.correlate(centered, centered, mode="full")[frame_len - 1 :]
            if ac[0] <= 1e-8:
                continue
            ac_norm = ac / ac[0]
            seg = ac_norm[min_lag : min(max_lag, len(ac_norm))]
            if len(seg) == 0:
                continue
            peak_idx = int(np.argmax(seg))
            peak_val = float(seg[peak_idx])
            if peak_val > 0.38:
                lag = min_lag + peak_idx
                f0_values.append(sr / lag)

            mag = np.abs(np.fft.rfft(centered * window))
            mag_sum = float(np.sum(mag))
            if mag_sum > 1e-6:
                centroids.append(float(np.sum(freqs * mag) / mag_sum))

        median_f0 = float(np.median(f0_values)) if f0_values else 150.0
        centroid_hz = float(np.median(centroids)) if centroids else 1600.0

        inferred_gender = "Female" if median_f0 >= 165.0 else "Male"
        baseline_f0 = 205.0 if inferred_gender == "Female" else 122.0
        pitch_hz = int(max(-22, min(22, round((median_f0 - baseline_f0) * 0.35))))
        formant_shift = round(max(-0.14, min(0.14, (centroid_hz - 1650.0) / 7000.0)), 3)
        bass_db = round(max(-4.0, min(6.0, (1700.0 - centroid_hz) / 350.0)), 1)
        treble_db = round(max(-4.0, min(6.0, (centroid_hz - 1550.0) / 350.0)), 1)

        return {
            "durationSec": duration_sec,
            "f0Hz": round(median_f0, 1),
            "centroidHz": round(centroid_hz, 0),
            "inferredGender": inferred_gender,
            "pitch": pitch_hz,
            "formantShift": formant_shift,
            "bassDb": bass_db,
            "trebleDb": treble_db,
        }
    finally:
        if wav_path.exists():
            wav_path.unlink(missing_ok=True)


def pick_base_voice(gender: str, accent: str, style_hint: str = "") -> str:
    hint = f"{accent} {style_hint}".lower()
    is_female = gender.lower() == "female"

    if "hindi" in hint:
        return "hi-IN-SwaraNeural" if is_female else "hi-IN-MadhurNeural"
    if "urdu" in hint:
        return "ur-PK-UzmaNeural" if is_female else "ur-PK-AsadNeural"
    if "indian" in hint or "india" in hint:
        return "en-IN-NeerjaExpressiveNeural" if is_female else "en-IN-PrabhatNeural"
    if "british" in hint or "uk" in hint:
        return "en-GB-SoniaNeural" if is_female else "en-GB-RyanNeural"
    if "australian" in hint or "au" in hint:
        return "en-AU-NatashaNeural" if is_female else "en-AU-WilliamNeural"
    if "warm" in hint or "story" in hint or "cinematic" in hint or "deep" in hint:
        return "en-US-AvaMultilingualNeural" if is_female else "en-US-BrianMultilingualNeural"
    if "bright" in hint or "energetic" in hint or "young" in hint:
        return "en-US-EmmaMultilingualNeural" if is_female else "en-US-AndrewMultilingualNeural"
    return "en-US-AriaNeural" if is_female else "en-US-AndrewMultilingualNeural"


def design_voice_params(
    prompt: str,
    gender: str,
    age: str,
    accent: str,
    pitch: int,
    depth: int,
    speed: int,
    warmth: int,
    crispness: int,
    reverb: bool,
) -> Tuple[str, Dict[str, Any]]:
    p = prompt.lower()

    resolved_gender = gender
    if "female" in p or "woman" in p or "girl" in p:
        resolved_gender = "Female"
    elif "male" in p or "man" in p or "guy" in p:
        resolved_gender = "Male"

    resolved_accent = accent
    for key, label in [
        ("british", "British"),
        ("uk", "British"),
        ("indian", "Indian English"),
        ("hindi", "Hindi"),
        ("urdu", "Urdu"),
        ("australian", "Australian"),
        ("american", "American"),
    ]:
        if key in p:
            resolved_accent = label
            break

    auto_pitch = pitch
    auto_depth = depth
    auto_speed = speed
    auto_warmth = warmth
    auto_crisp = crispness

    if "deep" in p or "baritone" in p or "dark" in p or "mature" in p or age == "Mature":
        auto_pitch = max(-25, auto_pitch - 6)
        auto_depth = max(-15, auto_depth - 5)
        auto_warmth = min(8, auto_warmth + 3)
    if "young" in p or "bright" in p or age == "Young":
        auto_pitch = min(25, auto_pitch + 4)
        auto_depth = min(15, auto_depth + 3)
    if "calm" in p or "story" in p or "slow" in p:
        auto_speed = max(-35, auto_speed - 8)
    if "energetic" in p or "fast" in p or "promo" in p:
        auto_speed = min(45, auto_speed + 10)
    if "crisp" in p or "studio" in p or "podcast" in p:
        auto_crisp = min(8, auto_crisp + 3)

    base_voice = pick_base_voice(resolved_gender, resolved_accent, prompt)
    formant_shift = round(auto_depth / 100.0, 3)

    return base_voice, {
        "baseVoice": base_voice,
        "gender": resolved_gender,
        "accent": resolved_accent,
        "age": age,
        "rate": auto_speed,
        "pitch": auto_pitch,
        "formantShift": formant_shift,
        "bassDb": round(auto_warmth * 0.6, 1),
        "trebleDb": round(auto_crisp * 0.6, 1),
        "reverb": reverb or ("cinema" in p or "epic" in p or "hall" in p),
    }


_SILENCE_CACHE: Dict[int, bytes] = {}


def get_silence_mp3(duration_ms: int = 220) -> bytes:
    """Return a cached silent MP3 segment for natural human pause pacing between sentences."""
    if duration_ms in _SILENCE_CACHE:
        return _SILENCE_CACHE[duration_ms]
    ffmpeg_bin = find_ffmpeg()
    if not ffmpeg_bin:
        return b""
    sec = max(0.05, min(1.5, duration_ms / 1000.0))
    cmd = [
        ffmpeg_bin,
        "-y",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=24000:cl=mono",
        "-t",
        f"{sec:.3f}",
        "-codec:a",
        "libmp3lame",
        "-b:a",
        "48k",
        "-f",
        "mp3",
        "pipe:1",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=10)
        if proc.returncode == 0 and proc.stdout:
            _SILENCE_CACHE[duration_ms] = proc.stdout
            return proc.stdout
    except Exception:
        pass
    return b""


def apply_dsp_to_mp3(
    input_mp3: Path,
    output_mp3: Path,
    formant_shift: float = 0.0,
    bass_db: float = 0.0,
    treble_db: float = 0.0,
    reverb: bool = False,
    quality: str = "medium",
    style: str = "natural",
) -> None:
    """Apply smooth natural-pause timing, clear pronunciation EQ & studio warmth without muddiness or dead gaps."""
    q = (quality or "medium").lower()
    if q == "low":
        shutil.copyfile(input_mp3, output_mp3)
        return

    s = (style or "natural").lower()
    base_warmth = 0.6 if q == "medium" else 0.9 if q == "high" else 1.2
    clarity_db = 0.6 if q == "medium" else 0.9 if q == "high" else 1.1
    air_db = 0.4 if q == "medium" else 0.6 if q == "high" else 0.8
    bitrate = "160k" if q == "medium" else "192k" if q == "high" else "320k"

    if "warm" in s or "doc" in s or "cinema" in s:
        base_warmth += 0.5
        clarity_db = max(0.3, clarity_db - 0.2)
    elif "energetic" in s or "promo" in s or "shorts" in s:
        clarity_db += 0.4
        air_db += 0.4

    # Cap lowshelf gently so consonants & Hindi/English pronunciation stay crisp and never muddy
    eff_bass = max(-2.0, min(2.4, bass_db * 0.45 + base_warmth))
    eff_clarity = max(-1.5, min(2.2, treble_db * 0.4 + clarity_db))

    ffmpeg_bin = find_ffmpeg()
    if not ffmpeg_bin:
        shutil.copyfile(input_mp3, output_mp3)
        return

    # 1. Polyphase resample keeps neural vocal timbres smooth
    # 2. Tighten overlong dead-air pauses (>0.35s) down to crisp human breaths while keeping short comma pauses intact
    filters = [
        "aresample=44100:resampler=soxr",
        "silenceremove=start_periods=1:start_duration=0:start_threshold=-42dB:start_silence=0.05:stop_periods=-1:stop_duration=0.35:stop_threshold=-42dB",
    ]

    # Only warp formants on strong explicit Voice Design requests
    if abs(formant_shift) >= 0.09:
        factor = max(0.86, min(1.15, 1.0 + formant_shift))
        sr = 44100
        new_sr = int(sr * factor)
        tempo = max(0.5, min(2.0, 1.0 / factor))
        filters.append(f"asetrate={new_sr},aresample={sr}:resampler=soxr,atempo={tempo:.4f}")

    # Clean sub-rumble & mild boxy resonance (320Hz) while lifting articulation crispness (2.4kHz)
    filters.append("highpass=f=65")
    filters.append("equalizer=f=320:width_type=o:width=1.2:g=-1.2")

    if abs(eff_bass) > 0.15:
        filters.append(f"lowshelf=f=120:g={eff_bass:.1f}")
    if abs(eff_clarity) > 0.15:
        filters.append(f"equalizer=f=2400:width_type=o:width=1.6:g={eff_clarity:.1f}")
    if air_db > 0.15:
        filters.append(f"highshelf=f=9000:g={air_db:.1f}")

    if reverb:
        filters.append("aecho=0.88:0.78:37|53:0.04|0.025")

    # Gentle soft-knee compressor preserves smooth word flow and dynamic expression
    filters.append("acompressor=threshold=-20dB:ratio=2.0:attack=20:release=180:knee=5:makeup=1.2")
    filters.append("alimiter=limit=0.95")

    cmd = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(input_mp3),
        "-af",
        ",".join(filters),
        "-ar",
        "44100",
        "-codec:a",
        "libmp3lame",
        "-b:a",
        bitrate,
        str(output_mp3),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
        if proc.returncode != 0 or not output_mp3.exists():
            shutil.copyfile(input_mp3, output_mp3)
    except OSError:
        shutil.copyfile(input_mp3, output_mp3)
