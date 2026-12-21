import asyncio
import hashlib
import io
import json
import os
import re
import socket
import time
import uuid
import zipfile
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import edge_tts
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .auth import CloudAuthManager, build_auth_router
from .voice_engine import (
    analyze_voice_sample,
    apply_dsp_to_mp3,
    design_voice_params,
    get_silence_mp3,
    pick_base_voice,
)

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("VOCALPULSE_DATA_DIR") or BASE_DIR)
OUTPUTS_DIR = DATA_DIR / "outputs"
VOICES_DIR = DATA_DIR / "voices"
SAMPLES_DIR = VOICES_DIR / "samples"
OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
SAMPLES_DIR.mkdir(parents=True, exist_ok=True)

HISTORY_FILE = OUTPUTS_DIR / "history.json"
CUSTOM_VOICES_FILE = VOICES_DIR / "custom_voices.json"
DIST_DIR = BASE_DIR / "frontend" / "dist"
auth_manager = CloudAuthManager(DATA_DIR)

CURATED_PERSONAS = {
    "en-US-AndrewMultilingualNeural": ("Andrew Pro (Multilingual)", "Eleven-style warm narrator • English, Hindi & 40+ languages"),
    "en-US-AvaMultilingualNeural": ("Ava Pro (Multilingual)", "Silky conversational female • English, Hindi & 40+ languages"),
    "en-US-BrianMultilingualNeural": ("Brian Cinema (Multilingual)", "Deep documentary & trailer voice • English, Hindi & more"),
    "en-US-EmmaMultilingualNeural": ("Emma Velvet (Multilingual)", "Soft intimate podcast female • English, Hindi & more"),
    "en-AU-WilliamMultilingualNeural": ("William Pro (Multilingual)", "Warm international storyteller • English, Hindi & more"),
    "hi-IN-MadhurNeural": ("Madhur (Hindi)", "Warm, natural Hindi male • Narration & Stories"),
    "hi-IN-SwaraNeural": ("Swara (Hindi)", "Expressive Hindi female • Storytelling & Promos"),
    "en-IN-NeerjaExpressiveNeural": ("Neerja Expressive (Indian)", "Expressive Indian English female • Commercials & Promos"),
    "en-IN-PrabhatNeural": ("Prabhat (Indian)", "Confident Indian English male • Business & News"),
    "ur-IN-GulNeural": ("Gul (Hindustani/Urdu)", "Warm Indian Urdu/Hindi female • Poetry & Drama"),
    "ur-IN-SalmanNeural": ("Salman (Hindustani/Urdu)", "Clear Indian Urdu/Hindi male • Narration"),
    "en-US-AriaNeural": ("Aria", "Crisp, clear US female • Podcasts & Tutorials"),
    "en-US-GuyNeural": ("Guy", "Natural conversational US male • Casual & Tech"),
    "en-US-ChristopherNeural": ("Christopher", "Authoritative deep US male • News & Explainers"),
    "en-US-SteffanNeural": ("Steffan", "Balanced modern US male • Audiobooks & Tech"),
    "en-GB-SoniaNeural": ("Sonia", "Polished British female • Audiobook & Luxury"),
    "en-GB-RyanNeural": ("Ryan", "Smooth British male • Cinema & Narration"),
    "en-GB-HollieNeural": ("Hollie", "Warm British female • Storytelling & Calm"),
    "en-GB-OliverNeural": ("Oliver", "Crisp British male • Documentary & Education"),
    "ur-PK-UzmaNeural": ("Uzma (Urdu)", "Clear Urdu female • Poetry & Narration"),
    "ur-PK-AsadNeural": ("Asad (Urdu)", "Deep Urdu male • Documentary & Storytelling"),
}

# Built-in studio-tuned Hindi & Hinglish voice personas (organic neural timbre without robotic pitch warping)
PRESET_HINDI_VOICES: List[dict] = [
    {
        "id": "preset_hi_arjun",
        "kind": "hindi-studio",
        "name": "Arjun (Hinglish Eleven Pro)",
        "tagline": "Most natural human Hinglish/Hindi narrator • Warm close-mic tone",
        "baseVoice": "en-US-AndrewMultilingualNeural",
        "gender": "Male",
        "accent": "hi-IN",
        "rate": -3,
        "pitch": 0,
        "formantShift": 0.0,
        "bassDb": 1.6,
        "trebleDb": 0.8,
        "reverb": False,
    },
    {
        "id": "preset_hi_zara",
        "kind": "hindi-studio",
        "name": "Zara (Hindi Storytelling Pro)",
        "tagline": "Eleven-style silky Hindi & Hinglish female • Stories & Reels",
        "baseVoice": "en-US-AvaMultilingualNeural",
        "gender": "Female",
        "accent": "hi-IN",
        "rate": -3,
        "pitch": 0,
        "formantShift": 0.0,
        "bassDb": 1.3,
        "trebleDb": 0.9,
        "reverb": False,
    },
    {
        "id": "preset_hi_dev",
        "kind": "hindi-studio",
        "name": "Dev (Cinema Documentary Pro)",
        "tagline": "Deep velvet Hindi/English trailer & documentary baritone",
        "baseVoice": "en-US-BrianMultilingualNeural",
        "gender": "Male",
        "accent": "hi-IN",
        "rate": -6,
        "pitch": 0,
        "formantShift": 0.0,
        "bassDb": 2.1,
        "trebleDb": 0.6,
        "reverb": False,
    },
    {
        "id": "preset_hi_sana",
        "kind": "hindi-studio",
        "name": "Sana (Soft Podcast Pro)",
        "tagline": "Intimate, lifelike Hindi/English podcast & audiobook female",
        "baseVoice": "en-US-EmmaMultilingualNeural",
        "gender": "Female",
        "accent": "hi-IN",
        "rate": -4,
        "pitch": 0,
        "formantShift": 0.0,
        "bassDb": 1.2,
        "trebleDb": 0.8,
        "reverb": False,
    },
    {
        "id": "preset_hi_kabir",
        "kind": "hindi-studio",
        "name": "Kabir (Hindi Deep)",
        "tagline": "Warm Hindi documentary male • Relaxed storytelling cadence",
        "baseVoice": "hi-IN-MadhurNeural",
        "gender": "Male",
        "accent": "hi-IN",
        "rate": -6,
        "pitch": -2,
        "formantShift": 0.0,
        "bassDb": 2.2,
        "trebleDb": 0.5,
        "reverb": False,
    },
    {
        "id": "preset_hi_rohan",
        "kind": "hindi-studio",
        "name": "Rohan (Hindi Energetic)",
        "tagline": "Energetic Hindi YouTube & Shorts male • Expressive & clear",
        "baseVoice": "hi-IN-MadhurNeural",
        "gender": "Male",
        "accent": "hi-IN",
        "rate": 5,
        "pitch": 1,
        "formantShift": 0.0,
        "bassDb": 0.6,
        "trebleDb": 1.2,
        "reverb": False,
    },
    {
        "id": "preset_hi_vikram",
        "kind": "hindi-studio",
        "name": "Vikram (Hindi Thriller)",
        "tagline": "Dramatic Hindi suspense & cinema male • Close-mic gravity",
        "baseVoice": "hi-IN-MadhurNeural",
        "gender": "Male",
        "accent": "hi-IN",
        "rate": -9,
        "pitch": -3,
        "formantShift": 0.0,
        "bassDb": 2.4,
        "trebleDb": 0.3,
        "reverb": False,
    },
    {
        "id": "preset_hi_aarav",
        "kind": "hindi-studio",
        "name": "Aarav (Hindi Calm)",
        "tagline": "Gentle Hindi audiobook & motivation male • Smooth natural pace",
        "baseVoice": "hi-IN-MadhurNeural",
        "gender": "Male",
        "accent": "hi-IN",
        "rate": -4,
        "pitch": -1,
        "formantShift": 0.0,
        "bassDb": 1.4,
        "trebleDb": 0.7,
        "reverb": False,
    },
    {
        "id": "preset_hi_ananya",
        "kind": "hindi-studio",
        "name": "Ananya (Hindi Sweet)",
        "tagline": "Warm, friendly Hindi female • Reels, Promos & Explainers",
        "baseVoice": "hi-IN-SwaraNeural",
        "gender": "Female",
        "accent": "hi-IN",
        "rate": 3,
        "pitch": 1,
        "formantShift": 0.0,
        "bassDb": 0.6,
        "trebleDb": 1.1,
        "reverb": False,
    },
    {
        "id": "preset_hi_meera",
        "kind": "hindi-studio",
        "name": "Meera (Hindi News)",
        "tagline": "Confident Hindi news anchor & explainer female • Broadcast EQ",
        "baseVoice": "hi-IN-SwaraNeural",
        "gender": "Female",
        "accent": "hi-IN",
        "rate": 2,
        "pitch": 0,
        "formantShift": 0.0,
        "bassDb": 1.2,
        "trebleDb": 1.3,
        "reverb": False,
    },
    {
        "id": "preset_hi_kavya",
        "kind": "hindi-studio",
        "name": "Kavya (Hindi Poetry)",
        "tagline": "Soft, soothing Hindi poetry & story female • Warm studio tone",
        "baseVoice": "hi-IN-SwaraNeural",
        "gender": "Female",
        "accent": "hi-IN",
        "rate": -7,
        "pitch": -1,
        "formantShift": 0.0,
        "bassDb": 1.8,
        "trebleDb": 0.5,
        "reverb": False,
    },
    {
        "id": "preset_hi_diya",
        "kind": "hindi-studio",
        "name": "Diya (Hinglish Multilingual)",
        "tagline": "Natural female for mixed Hindi + English scripts",
        "baseVoice": "en-US-AvaMultilingualNeural",
        "gender": "Female",
        "accent": "hi-IN",
        "rate": -2,
        "pitch": 0,
        "formantShift": 0.0,
        "bassDb": 1.0,
        "trebleDb": 0.8,
        "reverb": False,
    },
]
PRESET_HINDI_BY_ID = {p["id"]: p for p in PRESET_HINDI_VOICES}

_voices_cache: Optional[list] = None
_cache_index: Dict[str, str] = {}


async def ensure_voices_loaded() -> list:
    global _voices_cache
    if _voices_cache is None:
        raw_voices = await edge_tts.list_voices()
        enriched = []
        for v in raw_voices:
            short = v["ShortName"]
            persona = CURATED_PERSONAS.get(short)
            locale = v.get("Locale", "")
            friendly = (
                persona[0]
                if persona
                else short.split("-")[-1].replace("Neural", "").replace("Multilingual", "")
            )
            tagline = (
                persona[1] if persona else f"{v.get('Gender', '')} Neural Voice ({locale})"
            )
            enriched.append(
                {
                    "id": short,
                    "name": friendly,
                    "tagline": tagline,
                    "locale": locale,
                    "gender": v.get("Gender", "Unknown"),
                    "featured": short in CURATED_PERSONAS,
                    "kind": "neural",
                }
            )
        enriched.sort(key=lambda x: (not x["featured"], x["locale"], x["name"]))
        _voices_cache = enriched
    return _voices_cache


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        await ensure_voices_loaded()
    except Exception:
        pass
    yield


app = FastAPI(
    title="VocalPulse AI — Human Voice Studio",
    version="2.4.0",
    contact={"name": "Huzaib"},
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(build_auth_router(auth_manager))


def require_auth_user(request: Request) -> dict:
    """Require an authenticated user session before allowing any voice generation."""
    user = auth_manager.get_user_from_request(request)
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Please Sign Up or Log In before generating voice.",
        )
    return user


def resolve_user_storage(request: Optional[Request]) -> Tuple[Path, Path, Path, Path, Path, str]:
    """Return user-scoped (outputs_dir, voices_dir, samples_dir, history_file, custom_voices_file, user_id)."""
    user = auth_manager.get_user_from_request(request) if request is not None else None
    if not user:
        return OUTPUTS_DIR, VOICES_DIR, SAMPLES_DIR, HISTORY_FILE, CUSTOM_VOICES_FILE, "guest"
    uid = os.path.basename(user["id"])
    u_root = DATA_DIR / "users" / uid
    u_out = u_root / "outputs"
    u_voices = u_root / "voices"
    u_samples = u_voices / "samples"
    u_out.mkdir(parents=True, exist_ok=True)
    u_samples.mkdir(parents=True, exist_ok=True)
    return u_out, u_voices, u_samples, u_out / "history.json", u_voices / "custom_voices.json", uid


class GenerateRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=8000)
    voice: str = "en-US-AndrewMultilingualNeural"
    rate: int = Field(0, ge=-50, le=75)
    pitch: int = Field(0, ge=-30, le=30)
    volume: int = Field(0, ge=-50, le=50)
    quality: str = "high"
    style: str = "natural"


TTS_MODEL_TIERS = [
    {
        "id": "low",
        "name": "VocalPulse Flash v2.5",
        "tier": "Low Latency",
        "badge": "~75ms • 64 kbps",
        "languages": "Hindi, English & Offline Device",
        "bestFor": ["Real-time drafts", "Offline TTS", "Low data"],
        "desc": "Ultra-fast conversational model like Eleven Flash v2.5 with automatic offline fallback.",
    },
    {
        "id": "medium",
        "name": "VocalPulse Turbo v2.5",
        "tier": "Fast Studio",
        "badge": "Balanced • 160 kbps",
        "languages": "Hindi, Hinglish, Urdu, English",
        "bestFor": ["YouTube Shorts", "Reels", "Podcasts"],
        "desc": "Balanced studio model with de-boxed vocal EQ, natural cadence & Hinglish/Urdu routing.",
    },
    {
        "id": "high",
        "name": "VocalPulse Multilingual v2",
        "tier": "High • Popular",
        "badge": "Eleven-Grade • 192 kbps",
        "languages": "70+ Languages + Hindi Pro",
        "bestFor": ["Voice Cloning", "Narration", "Commercials"],
        "desc": "Flagship multilingual emotional stability, human sentence breathing & close-mic studio warmth.",
    },
    {
        "id": "ultra",
        "name": "VocalPulse Eleven v3 (HD Cinema)",
        "tier": "Ultra High • Best",
        "badge": "Master • 320 kbps",
        "languages": "All Multilingual & Expressive HD",
        "bestFor": ["Audiobooks", "Documentaries", "Voice Design"],
        "desc": "Maximum human realism with natural breath pauses, chest resonance, air silk EQ & 320kbps mastering.",
    },
]


class DialogueLine(BaseModel):
    speaker: str = "Speaker"
    voice: str
    text: str = Field(..., min_length=1, max_length=2500)
    rate: int = Field(0, ge=-50, le=75)
    pitch: int = Field(0, ge=-30, le=30)


class DialogueRequest(BaseModel):
    title: str = "Multi-Speaker Dialogue"
    lines: List[DialogueLine] = Field(..., min_length=1, max_length=30)


class VoiceDesignRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    prompt: str = Field(..., min_length=2, max_length=600)
    gender: str = "Male"
    age: str = "Adult"
    accent: str = "American"
    pitch: int = Field(0, ge=-25, le=25)
    depth: int = Field(0, ge=-15, le=15)
    speed: int = Field(0, ge=-40, le=50)
    warmth: int = Field(0, ge=-8, le=8)
    crispness: int = Field(0, ge=-8, le=8)
    reverb: bool = False
    sampleText: Optional[str] = None
    saveVoice: bool = False


def fmt_rate(rate: int) -> str:
    return f"{rate:+d}%"


def fmt_pitch(pitch: int) -> str:
    return f"{pitch:+d}Hz"


def fmt_volume(volume: int) -> str:
    return f"{volume:+d}%"


def load_json(path: Path) -> list:
    if not path.exists():
        return []
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []


def save_json(path: Path, data: list) -> None:
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def get_voice_profile(voice_id: str, custom_voices_file: Optional[Path] = None) -> Optional[dict]:
    if voice_id in PRESET_HINDI_BY_ID:
        return PRESET_HINDI_BY_ID[voice_id]
    target = custom_voices_file or CUSTOM_VOICES_FILE
    for item in load_json(target):
        if item.get("id") == voice_id:
            return item
    return None


def make_cache_key(
    text: str,
    voice: str,
    rate: int,
    pitch: int,
    volume: int,
    quality: str = "high",
    style: str = "natural",
) -> str:
    payload = f"{text.strip()}|{voice}|{rate}|{pitch}|{volume}|{quality}|{style}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


_HINGLISH_WORDS_RE = re.compile(
    r"\b(?:kya|hai|hain|nahi|nhi|abhi|abi|bhi|aaj|kal|aur|kaise|dosto|yaar|bhai|karo|krna|hota|hoti|chahiye|jaha|waha|hum|tum|mera|meri|tera|baat|bahut|accha|achha|theek|teekh|tkh|lekin|kyunki|sirf|wala|wali|liye|apne|apna|samajh|sunie|kahaani|kahani|namaste|namaskar)\b",
    re.IGNORECASE,
)


def detect_script(text: str) -> str:
    if re.search(r"[\u0900-\u097F]", text):
        return "devanagari"
    if re.search(r"[\u0600-\u06FF]", text):
        return "arabic"
    if len(_HINGLISH_WORDS_RE.findall(text)) >= 2:
        return "hinglish"
    return "latin"


def normalize_text_for_speech(text: str) -> str:
    """Fix spacing/line-break punctuation and tricky compound names so TTS pauses and pronounces naturally."""
    t = text.replace("\r\n", "\n").strip()
    # Fix missing period at end of non-empty lines followed by newline so paragraph breaks pause naturally
    lines = []
    for raw_line in t.split("\n"):
        ln = raw_line.strip()
        if not ln:
            continue
        if ln[-1] not in ".!?।؟…,;:—-":
            ln = ln + "."
        lines.append(ln)
    t = " ".join(lines) if lines else t
    # Normalize missing spaces after commas/periods before words (preserves decimals like 2.5 or URLs)
    t = re.sub(r",([^\s\d])", r", \1", t)
    t = re.sub(r"(?<=[A-Za-z\u0900-\u097F])\.(?=[A-Za-z\u0900-\u097F])", ". ", t)
    # Prevent multi-dots from causing long stalls
    t = re.sub(r"\.{2,}", ", ", t)
    # Improve pronunciation of camelCase / tech tokens
    t = re.sub(r"\bVocalPulse\b", "Vocal Pulse", t, flags=re.IGNORECASE)
    t = re.sub(r"\s{2,}", " ", t).strip()
    return t


def resolve_safe_edge_params(
    text: str,
    voice_id: str,
    rate: int,
    pitch: int,
    custom_voices_file: Optional[Path] = None,
) -> Tuple[str, int, int, Optional[dict], str]:
    """
    Resolve profile + authentic native pronunciation:
    - Routes Devanagari & Roman-Hindi/Hinglish on Hindi/Multilingual presets to native Indian Hindi Neural voices so Hindi words pronounce authentically instead of with a US accent.
    - Routes Urdu/Arabic script to Urdu Neural voice.
    - Prevents 1006 ConnectionClosedBeforeAudio by keeping SSML pitch=0 on Multilingual/Expressive voices.
    """
    profile = get_voice_profile(voice_id, custom_voices_file=custom_voices_file)
    base_voice = profile["baseVoice"] if profile else voice_id
    eff_rate = max(-50, min(75, (int(profile.get("rate", 0)) if profile else 0) + rate))
    eff_pitch = max(-30, min(30, (int(profile.get("pitch", 0)) if profile else 0) + pitch))
    label = (
        profile.get("name", voice_id)
        if profile
        else (CURATED_PERSONAS.get(voice_id, (voice_id,))[0])
    )

    script = detect_script(text)
    is_female = (
        (profile and profile.get("gender") == "Female")
        or any(n in base_voice for n in ("Swara", "Neerja", "Ava", "Aria", "Emma", "Sonia", "Uzma", "Gul"))
    )

    if script == "devanagari":
        # Native Indian Hindi Neural pronounces Hindi accurately instead of American-accented Multilingual
        if not base_voice.startswith("hi-"):
            base_voice = "hi-IN-SwaraNeural" if is_female else "hi-IN-MadhurNeural"
            label = f"{label} → Hindi"
    elif script == "hinglish" and (
        (profile and profile.get("accent", "").startswith("hi"))
        or "Multilingual" in base_voice
        or voice_id.startswith("preset_hi_")
    ):
        if not base_voice.startswith(("hi-", "en-IN")):
            base_voice = "en-IN-NeerjaExpressiveNeural" if is_female else "hi-IN-MadhurNeural"
    elif script == "arabic":
        if not base_voice.startswith(("ur-", "ar-")):
            base_voice = "ur-IN-GulNeural" if is_female else "ur-IN-SalmanNeural"
            label = f"{label} → Urdu"

    # Multilingual & Expressive voices reject non-zero SSML pitch on Edge TTS
    if "Multilingual" in base_voice or "Expressive" in base_voice:
        eff_pitch = 0

    return base_voice, eff_rate, eff_pitch, profile, label


def split_into_fast_chunks(text: str, max_chars: int = 1100, sentence_mode: bool = False) -> List[str]:
    """Keep paragraphs cohesive up to 1100 chars in one neural call for smooth prosody; never split mid-abbreviation/decimal."""
    cleaned = text.strip()
    if len(cleaned) <= max_chars and not sentence_mode:
        return [cleaned]
    sentences = [
        s.strip()
        for s in re.split(r"(?<!\bMr)(?<!\bMrs)(?<!\bMs)(?<!\bDr)(?<![0-9])(?<=[.!?।؟…])\s+", cleaned)
        if s.strip()
    ]
    chunks: List[str] = []
    current = ""
    for sent in sentences:
        if len(current) + len(sent) + 1 <= max_chars:
            current = f"{current} {sent}".strip()
        else:
            if current:
                chunks.append(current)
            current = sent
    if current:
        chunks.append(current)
    return chunks or [cleaned]


async def synth_raw_bytes(text: str, voice: str, rate: int, pitch: int, volume: int) -> bytes:
    """Synthesize bytes with automatic fallback retry and clean SSML args."""
    attempts = [
        (voice, rate, pitch, volume),
        (voice, 0, 0, 0),
    ]
    script = detect_script(text)
    fallback_voice = (
        "hi-IN-SwaraNeural"
        if script == "devanagari"
        else "ur-IN-GulNeural"
        if script == "arabic"
        else "en-US-AriaNeural"
    )
    if fallback_voice != voice:
        attempts.append((fallback_voice, 0, 0, 0))

    last_err: Optional[Exception] = None
    for v, r, p, vol in attempts:
        try:
            kwargs = {"text": text.strip(), "voice": v}
            if r != 0:
                kwargs["rate"] = fmt_rate(r)
            if p != 0:
                kwargs["pitch"] = fmt_pitch(p)
            if vol != 0:
                kwargs["volume"] = fmt_volume(vol)
            comm = edge_tts.Communicate(**kwargs)
            buf = bytearray()
            async for chunk in comm.stream():
                if chunk.get("type") == "audio":
                    buf.extend(chunk["data"])
            if len(buf) > 0:
                return bytes(buf)
        except Exception as exc:
            last_err = exc
            await asyncio.sleep(0.15)

    raise RuntimeError(str(last_err or "Speech synthesis returned empty audio"))


def _synth_offline_pyttsx3(text: str, out_wav: Path, rate: int = 0) -> bytes:
    """Offline Windows SAPI5 / local fallback synthesis via pyttsx3."""
    import pyttsx3
    eng = pyttsx3.init()
    try:
        base_rate = int(eng.getProperty("rate") or 175)
        eng.setProperty("rate", max(90, min(300, int(base_rate * (1 + rate / 100.0)))))
        eng.save_to_file(text.strip(), str(out_wav))
        eng.runAndWait()
    finally:
        try:
            eng.stop()
        except Exception:
            pass
    if not out_wav.exists() or out_wav.stat().st_size == 0:
        raise RuntimeError("Offline device TTS returned empty audio")
    return out_wav.read_bytes()


async def synthesize_with_profile(
    text: str,
    voice_id: str,
    out_path: Path,
    rate: int = 0,
    pitch: int = 0,
    volume: int = 0,
    custom_voices_file: Optional[Path] = None,
    quality: str = "high",
    style: str = "natural",
) -> str:
    speech_text = normalize_text_for_speech(text)
    base_voice, eff_rate, eff_pitch, profile, label = resolve_safe_edge_params(
        speech_text, voice_id, rate, pitch, custom_voices_file=custom_voices_file
    )
    q = (quality or "high").lower()

    try:
        # Synthesize up to 1,100 chars in one cohesive pass so pauses & intonation flow smoothly without splice gaps
        chunks = split_into_fast_chunks(speech_text, max_chars=1100, sentence_mode=False)
        if len(chunks) == 1:
            audio_bytes = await synth_raw_bytes(chunks[0], base_voice, eff_rate, eff_pitch, volume)
        else:
            parts = await asyncio.gather(
                *[synth_raw_bytes(c, base_voice, eff_rate, eff_pitch, volume) for c in chunks]
            )
            audio_bytes = b"".join(parts)
    except Exception as online_exc:
        if q == "low":
            wav_tmp = out_path.with_suffix(".offline.wav")
            try:
                wav_bytes = await asyncio.to_thread(_synth_offline_pyttsx3, speech_text, wav_tmp, eff_rate)
                out_path.write_bytes(wav_bytes)
                return f"{label} (Offline)"
            except Exception:
                raise online_exc
        raise

    if not profile and q == "low":
        out_path.write_bytes(audio_bytes)
        return label

    raw_tmp = out_path.with_suffix(".raw.mp3")
    try:
        raw_tmp.write_bytes(audio_bytes)
        apply_dsp_to_mp3(
            raw_tmp,
            out_path,
            formant_shift=float(profile.get("formantShift", 0.0)) if profile else 0.0,
            bass_db=float(profile.get("bassDb", 0.0)) if profile else 0.0,
            treble_db=float(profile.get("trebleDb", 0.0)) if profile else 0.0,
            reverb=bool(profile.get("reverb", False)) if profile else False,
            quality=q,
            style=style,
        )
    finally:
        if raw_tmp.exists():
            raw_tmp.unlink(missing_ok=True)

    return label


def get_lan_ip() -> Tuple[str, List[Dict[str, str]]]:
    """
    Detect the real Wi-Fi / Ethernet LAN IPv4 address on Windows, ignoring VPN/virtual adapters
    such as Cloudflare WARP (172.16.0.2), vEthernet, VirtualBox, or Bluetooth.
    """
    candidates: List[Dict[str, str]] = []
    try:
        import subprocess
        out = subprocess.check_output(["ipconfig"], text=True, errors="ignore", timeout=5)
        current_adapter = "Network"
        for raw_line in out.splitlines():
            line = raw_line.strip()
            if raw_line and not raw_line.startswith(" ") and line.endswith(":"):
                current_adapter = line.rstrip(":")
            elif "IPv4 Address" in line and ":" in line:
                ip = line.split(":", 1)[1].strip()
                if ip and ip != "127.0.0.1":
                    candidates.append({"adapter": current_adapter, "ip": ip})
    except Exception:
        pass

    ignored_keywords = ("cloudflare", "warp", "vethernet", "vmware", "virtual", "wsl", "bluetooth", "tailscale", "zerotier")
    preferred = [
        c for c in candidates
        if not any(k in c["adapter"].lower() for k in ignored_keywords) and c["ip"] != "172.16.0.2"
    ]
    wifi = [c for c in preferred if "wi-fi" in c["adapter"].lower() or "wlan" in c["adapter"].lower()]
    if wifi:
        return wifi[0]["ip"], candidates
    if preferred:
        return preferred[0]["ip"], candidates

    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip, candidates
    except Exception:
        return "127.0.0.1", candidates


@app.get("/api/health")
def health():
    return {"status": "ok", "engine": "edge-tts-turbo-stream", "publisher": "Huzaib"}


@app.get("/api/models")
def list_models():
    return {"models": TTS_MODEL_TIERS}


@app.get("/api/network-info")
def network_info():
    lan_ip, adapters = get_lan_ip()
    return {
        "localUrl": "http://127.0.0.1:8010",
        "mobileUrl": f"http://{lan_ip}:8010",
        "lanIp": lan_ip,
        "adapters": adapters,
        "outputsDir": str(OUTPUTS_DIR),
        "projectDir": str(BASE_DIR),
    }


@app.get("/api/download-app")
def download_portable_app():
    """Package VocalPulse AI into a downloadable ZIP for laptop backup/sharing."""
    mem = io.BytesIO()
    with zipfile.ZipFile(mem, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in ("Launch-VocalPulse.bat", "requirements.txt", "README.md"):
            p = BASE_DIR / rel
            if p.exists():
                zf.write(p, f"VocalPulse-AI/{rel}")
        for folder in (BASE_DIR / "backend", BASE_DIR / "frontend" / "dist"):
            if folder.exists():
                for fpath in folder.rglob("*"):
                    if fpath.is_file() and "__pycache__" not in fpath.parts:
                        zf.write(fpath, f"VocalPulse-AI/{fpath.relative_to(BASE_DIR)}")
    mem.seek(0)
    return Response(
        content=mem.read(),
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=VocalPulse-AI-App.zip"},
    )


@app.get("/api/voices")
async def list_voices(request: Request):
    neural = await ensure_voices_loaded()
    _, _, _, _, custom_file, _ = resolve_user_storage(request)
    custom_raw = load_json(custom_file)
    custom_items = [
        {
            "id": c["id"],
            "name": c["name"],
            "tagline": c["tagline"],
            "locale": c.get("accent", "Custom"),
            "gender": c.get("gender", "Custom"),
            "featured": True,
            "kind": c.get("kind", "designed"),
        }
        for c in custom_raw
    ]
    hindi_presets = [
        {
            "id": p["id"],
            "name": p["name"],
            "tagline": p["tagline"],
            "locale": p["accent"],
            "gender": p["gender"],
            "featured": True,
            "kind": "hindi-studio",
        }
        for p in PRESET_HINDI_VOICES
    ]
    return {"voices": custom_items + hindi_presets + neural, "customVoices": custom_raw}


@app.get("/api/stream")
async def stream_speech(
    request: Request,
    text: str = Query(..., min_length=1, max_length=8000),
    voice: str = Query("en-US-AndrewMultilingualNeural"),
    rate: int = Query(0, ge=-50, le=75),
    pitch: int = Query(0, ge=-30, le=30),
    volume: int = Query(0, ge=-50, le=50),
    id: Optional[str] = Query(None),
):
    require_auth_user(request)
    out_dir, _, _, history_file, custom_file, uid = resolve_user_storage(request)
    cache_key = f"{uid}:{make_cache_key(text, voice, rate, pitch, volume)}"
    cached_filename = _cache_index.get(cache_key)
    if cached_filename:
        cached_path = out_dir / cached_filename
        if cached_path.exists():
            def cached_iter():
                with cached_path.open("rb") as f:
                    while True:
                        block = f.read(16384)
                        if not block:
                            break
                        yield block

            return StreamingResponse(
                cached_iter(),
                media_type="audio/mpeg",
                headers={"X-VoxCraft-Cache": "HIT", "Cache-Control": "no-store"},
            )

    speech_text = normalize_text_for_speech(text)
    base_voice, eff_rate, eff_pitch, _profile, voice_label = resolve_safe_edge_params(
        speech_text, voice, rate, pitch, custom_voices_file=custom_file
    )

    file_id = (id or uuid.uuid4().hex[:12])[:16]
    filename = f"voice_{file_id}.mp3"
    out_path = out_dir / filename

    async def audio_generator():
        collected = bytearray()
        streamed_ok = False
        try:
            kwargs = {"text": speech_text, "voice": base_voice}
            if eff_rate != 0:
                kwargs["rate"] = fmt_rate(eff_rate)
            if eff_pitch != 0:
                kwargs["pitch"] = fmt_pitch(eff_pitch)
            if volume != 0:
                kwargs["volume"] = fmt_volume(volume)
            comm = edge_tts.Communicate(**kwargs)
            async for chunk in comm.stream():
                if chunk.get("type") == "audio":
                    data = chunk["data"]
                    collected.extend(data)
                    yield data
            if len(collected) > 0:
                streamed_ok = True
        except Exception:
            streamed_ok = False

        # Automatic fallback recovery if streaming errored before sending audio
        if not streamed_ok:
            try:
                fallback_bytes = await synth_raw_bytes(speech_text, base_voice, eff_rate, eff_pitch, volume)
                collected.extend(fallback_bytes)
                yield fallback_bytes
                streamed_ok = True
            except Exception:
                return

        if streamed_ok and collected:
            out_path.write_bytes(bytes(collected))
            _cache_index[cache_key] = filename
            entry = {
                "id": file_id,
                "filename": filename,
                "audioUrl": f"/api/audio/{filename}",
                "text": text.strip(),
                "voice": voice,
                "voiceLabel": voice_label,
                "rate": rate,
                "pitch": pitch,
                "volume": volume,
                "mode": "stream",
                "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "sizeBytes": len(collected),
            }
            history = load_json(history_file)
            if not any(h.get("id") == file_id for h in history):
                history.insert(0, entry)
                save_json(history_file, history[:80])

    return StreamingResponse(
        audio_generator(),
        media_type="audio/mpeg",
        headers={"X-VoxCraft-Cache": "MISS", "Cache-Control": "no-store"},
    )


@app.post("/api/clone-voice")
async def clone_voice(
    request: Request,
    name: str = Form(...),
    accent: str = Form("Indian English"),
    genderOverride: str = Form("Auto"),
    notes: str = Form(""),
    sample: UploadFile = File(...),
):
    require_auth_user(request)
    _, _, samples_dir, _, custom_file, _ = resolve_user_storage(request)
    voice_id = f"clone_{uuid.uuid4().hex[:10]}"
    ext = Path(sample.filename or "sample.webm").suffix or ".webm"
    sample_path = samples_dir / f"{voice_id}{ext}"

    content = await sample.read()
    if len(content) < 2000:
        raise HTTPException(status_code=400, detail="Audio sample is empty or too short.")
    sample_path.write_bytes(content)

    try:
        profile = analyze_voice_sample(sample_path)
    except Exception as exc:
        sample_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc))

    resolved_gender = profile["inferredGender"] if genderOverride == "Auto" else genderOverride
    base_voice = pick_base_voice(resolved_gender, accent, notes)

    custom_entry = {
        "id": voice_id,
        "kind": "cloned",
        "name": name.strip(),
        "tagline": f"Cloned Profile ({profile['f0Hz']} Hz • {resolved_gender} • {accent})",
        "baseVoice": base_voice,
        "gender": resolved_gender,
        "accent": accent,
        "rate": 0,
        "pitch": profile["pitch"],
        "formantShift": profile["formantShift"],
        "bassDb": profile["bassDb"],
        "trebleDb": profile["trebleDb"],
        "reverb": False,
        "analysis": profile,
        "sampleFile": sample_path.name,
        "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }

    custom_list = load_json(custom_file)
    custom_list.insert(0, custom_entry)
    save_json(custom_file, custom_list)
    return custom_entry


@app.post("/api/design-voice")
async def design_voice(req: VoiceDesignRequest, request: Request):
    require_auth_user(request)
    out_dir, _, _, _, custom_file, _ = resolve_user_storage(request)
    base_voice, params = design_voice_params(
        prompt=req.prompt,
        gender=req.gender,
        age=req.age,
        accent=req.accent,
        pitch=req.pitch,
        depth=req.depth,
        speed=req.speed,
        warmth=req.warmth,
        crispness=req.crispness,
        reverb=req.reverb,
    )

    preview_id = uuid.uuid4().hex[:10]
    preview_filename = f"design_preview_{preview_id}.mp3"
    preview_path = out_dir / preview_filename
    raw_tmp = out_dir / f"_raw_{preview_id}.mp3"

    sample_text = (
        req.sampleText.strip()
        if req.sampleText and req.sampleText.strip()
        else f"Hello! This is {req.name}. {req.prompt[:120]}"
    )

    try:
        safe_voice, eff_rate, eff_pitch, _, _ = resolve_safe_edge_params(
            sample_text, base_voice, params["rate"], params["pitch"]
        )
        audio_bytes = await synth_raw_bytes(sample_text, safe_voice, eff_rate, eff_pitch, 0)
        raw_tmp.write_bytes(audio_bytes)
        apply_dsp_to_mp3(
            raw_tmp,
            preview_path,
            formant_shift=params["formantShift"],
            bass_db=params["bassDb"],
            treble_db=params["trebleDb"],
            reverb=params["reverb"],
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Voice design synthesis failed: {exc}")
    finally:
        if raw_tmp.exists():
            raw_tmp.unlink(missing_ok=True)

    saved_voice = None
    if req.saveVoice:
        voice_id = f"design_{uuid.uuid4().hex[:10]}"
        saved_voice = {
            "id": voice_id,
            "kind": "designed",
            "name": req.name.strip(),
            "tagline": f"Designed ({params['gender']} • {params['accent']}): {req.prompt[:65]}",
            **params,
            "prompt": req.prompt,
            "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        }
        custom_list = load_json(custom_file)
        custom_list.insert(0, saved_voice)
        save_json(custom_file, custom_list)

    return {
        "audioUrl": f"/api/audio/{preview_filename}",
        "filename": preview_filename,
        "params": params,
        "savedVoice": saved_voice,
    }


@app.delete("/api/custom-voices/{voice_id}")
def delete_custom_voice(voice_id: str, request: Request):
    require_auth_user(request)
    _, _, samples_dir, _, custom_file, _ = resolve_user_storage(request)
    items = load_json(custom_file)
    remaining = []
    for item in items:
        if item.get("id") == voice_id:
            sf = item.get("sampleFile")
            if sf:
                sp = samples_dir / os.path.basename(sf)
                if sp.exists():
                    sp.unlink(missing_ok=True)
        else:
            remaining.append(item)
    save_json(custom_file, remaining)
    return {"ok": True}


@app.post("/api/generate")
async def generate_speech(req: GenerateRequest, request: Request):
    require_auth_user(request)
    t0 = time.perf_counter()
    out_dir, _, _, history_file, custom_file, uid = resolve_user_storage(request)
    cache_key = f"{uid}:{make_cache_key(req.text, req.voice, req.rate, req.pitch, req.volume, req.quality, req.style)}"
    cached_filename = _cache_index.get(cache_key)
    if cached_filename and (out_dir / cached_filename).exists():
        history = load_json(history_file)
        for h in history:
            if h.get("filename") == cached_filename:
                return {**h, "cached": True, "latencyMs": round((time.perf_counter() - t0) * 1000)}

    file_id = uuid.uuid4().hex[:12]
    filename = f"voice_{file_id}.mp3"
    out_path = out_dir / filename

    try:
        voice_label = await synthesize_with_profile(
            text=req.text,
            voice_id=req.voice,
            out_path=out_path,
            rate=req.rate,
            pitch=req.pitch,
            volume=req.volume,
            custom_voices_file=custom_file,
            quality=req.quality,
            style=req.style,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Voice synthesis failed: {exc}")

    if not out_path.exists() or out_path.stat().st_size == 0:
        raise HTTPException(status_code=500, detail="Generated audio file was empty.")

    _cache_index[cache_key] = filename
    latency_ms = round((time.perf_counter() - t0) * 1000)

    entry = {
        "id": file_id,
        "filename": filename,
        "audioUrl": f"/api/audio/{filename}",
        "text": req.text.strip(),
        "voice": req.voice,
        "voiceLabel": voice_label,
        "rate": req.rate,
        "pitch": req.pitch,
        "volume": req.volume,
        "mode": "speech",
        "latencyMs": latency_ms,
        "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "sizeBytes": out_path.stat().st_size,
    }
    history = load_json(history_file)
    history.insert(0, entry)
    save_json(history_file, history[:80])
    return entry


@app.post("/api/generate-dialogue")
async def generate_dialogue(req: DialogueRequest, request: Request):
    require_auth_user(request)
    t0 = time.perf_counter()
    out_dir, _, _, history_file, custom_file, _ = resolve_user_storage(request)
    file_id = uuid.uuid4().hex[:12]
    filename = f"dialogue_{file_id}.mp3"
    out_path = out_dir / filename

    part_paths = [out_dir / f"_tmp_{file_id}_{idx}.mp3" for idx in range(len(req.lines))]
    try:
        await asyncio.gather(
            *[
                synthesize_with_profile(
                    text=line.text,
                    voice_id=line.voice,
                    out_path=part_paths[idx],
                    rate=line.rate,
                    pitch=line.pitch,
                    custom_voices_file=custom_file,
                )
                for idx, line in enumerate(req.lines)
            ]
        )
        with out_path.open("wb") as merged:
            for pp in part_paths:
                merged.write(pp.read_bytes())
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Dialogue synthesis failed: {exc}")
    finally:
        for pp in part_paths:
            if pp.exists():
                pp.unlink(missing_ok=True)

    entry = {
        "id": file_id,
        "filename": filename,
        "audioUrl": f"/api/audio/{filename}",
        "text": " | ".join(f"{l.speaker}: {l.text.strip()}" for l in req.lines),
        "voice": req.lines[0].voice,
        "voiceLabel": f"Dialogue ({len(req.lines)} lines)",
        "rate": 0,
        "pitch": 0,
        "volume": 0,
        "mode": "dialogue",
        "latencyMs": round((time.perf_counter() - t0) * 1000),
        "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "sizeBytes": out_path.stat().st_size,
    }
    history = load_json(history_file)
    history.insert(0, entry)
    save_json(history_file, history[:80])
    return entry


@app.get("/api/audio/{filename}")
def get_audio(filename: str, request: Request):
    safe_name = os.path.basename(filename)
    out_dir, _, _, _, _, _ = resolve_user_storage(request)
    path = out_dir / safe_name
    if not path.exists():
        # Check user folders when <audio src> plays without custom headers, or guest folder
        users_root = DATA_DIR / "users"
        if users_root.exists():
            for match in users_root.glob(f"*/outputs/{safe_name}"):
                if match.is_file():
                    path = match
                    break
        if not path.exists():
            path = OUTPUTS_DIR / safe_name
    if not path.exists():
        raise HTTPException(status_code=404, detail="Audio file not found")
    return FileResponse(path, media_type="audio/mpeg", filename=safe_name)


@app.get("/api/history")
def get_history(request: Request):
    user = auth_manager.get_user_from_request(request)
    if not user:
        return {"items": []}
    _, _, _, history_file, _, _ = resolve_user_storage(request)
    return {"items": load_json(history_file)}


@app.delete("/api/history/{item_id}")
def delete_history_item(item_id: str, request: Request):
    require_auth_user(request)
    out_dir, _, _, history_file, _, _ = resolve_user_storage(request)
    history = load_json(history_file)
    remaining = []
    for item in history:
        if item.get("id") == item_id:
            audio_path = out_dir / os.path.basename(item.get("filename", ""))
            if audio_path.exists():
                audio_path.unlink(missing_ok=True)
        else:
            remaining.append(item)
    save_json(history_file, remaining)
    return {"ok": True}


if DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(DIST_DIR), html=True), name="static")
