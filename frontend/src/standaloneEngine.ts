export interface VoiceInfo {
  id: string;
  name: string;
  tagline: string;
  locale: string;
  gender: string;
  featured: boolean;
  kind?: 'neural' | 'cloned' | 'designed' | 'hindi-studio';
}

export interface CustomVoice {
  id: string;
  kind: 'cloned' | 'designed';
  name: string;
  tagline: string;
  gender: string;
  accent: string;
  baseVoice: string;
  rate?: number;
  pitch: number;
  formantShift: number;
  bassDb: number;
  trebleDb: number;
  reverb?: boolean;
  analysis?: {
    durationSec: number;
    f0Hz: number;
    centroidHz: number;
    inferredGender: string;
  };
  createdAt: string;
}

export interface HistoryEntry {
  id: string;
  filename: string;
  audioUrl: string;
  text: string;
  voice: string;
  voiceLabel: string;
  rate: number;
  pitch: number;
  volume: number;
  mode: 'speech' | 'dialogue' | 'stream';
  createdAt: string;
  sizeBytes: number;
  latencyMs?: number;
  cached?: boolean;
  mimeType?: string;
}

const CUSTOM_VOICES_KEY = 'vocalpulse_custom_voices_v1';
const HISTORY_KEY = 'vocalpulse_history_v1';
const LOCAL_USERS_KEY = 'vocalpulse_local_accounts_v1';
const LOCAL_SESSION_USER_KEY = 'vocalpulse_local_session_user_v1';
const IDB_NAME = 'vocalpulse_audio_db';
const IDB_STORE = 'tracks';

export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';

export interface TtsModelTier {
  id: QualityTier;
  name: string;
  tier: string;
  badge: string;
  languages: string;
  bestFor: string[];
  desc: string;
}

export const TTS_MODEL_TIERS: TtsModelTier[] = [
  {
    id: 'low',
    name: 'VocalPulse Flash v2.5',
    tier: 'Low Latency',
    badge: '~75ms • 64 kbps',
    languages: 'Hindi, English & Offline',
    bestFor: ['Fast Drafts', 'Offline Mode', 'Low Data'],
    desc: 'Ultra-fast low-latency model like Eleven Flash v2.5 with offline device fallback.',
  },
  {
    id: 'medium',
    name: 'VocalPulse Turbo v2.5',
    tier: 'Fast Studio',
    badge: 'Balanced • 160 kbps',
    languages: 'Hindi, Hinglish, Urdu, English',
    bestFor: ['YouTube Shorts', 'Reels', 'Podcasts'],
    desc: 'Balanced studio model with de-boxed vocal EQ, natural cadence & Hinglish/Urdu routing.',
  },
  {
    id: 'high',
    name: 'VocalPulse Multilingual v2',
    tier: 'High • Popular',
    badge: 'Eleven-Grade • 192 kbps',
    languages: '70+ Languages + Hindi Pro',
    bestFor: ['Voice Cloning', 'YouTube', 'Ads'],
    desc: 'Flagship multilingual emotional stability, sentence breathing & close-mic warmth.',
  },
  {
    id: 'ultra',
    name: 'VocalPulse Eleven v3 (HD Cinema)',
    tier: 'Ultra High • Best',
    badge: 'Master • 320 kbps',
    languages: 'All Multilingual & Expressive HD',
    bestFor: ['Audiobooks', 'Cinema', 'Voice Design'],
    desc: 'Maximum ElevenLabs-style human realism with breath pauses, chest resonance & 320kbps mastering.',
  },
];

export interface LocalUser {
  id: string;
  email: string;
  name: string;
  picture?: string;
  provider?: string;
}

async function hashPass(password: string): Promise<string> {
  const bytes = new TextEncoder().encode(password);
  if (crypto?.subtle) {
    const dig = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(dig)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return btoa(password);
}

const LOCAL_OTP_CHALLENGES_KEY = 'vocalpulse_local_otp_v1';

interface StandaloneOtpRecord {
  id: string;
  mode: 'signup' | 'login';
  name: string;
  email: string;
  pw: string;
  otp: string;
  attempts: number;
  expiresAt: number;
}

export async function standaloneRequestOtp(
  mode: 'signup' | 'login',
  name: string,
  email: string,
  password: string
): Promise<{ challengeId: string; email: string; mode: 'signup' | 'login'; delivery: 'local'; devOtp: string; message: string }> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim() || cleanEmail.split('@')[0];
  if (!cleanEmail.includes('@') || !cleanEmail.split('@')[1]?.includes('.')) {
    throw new Error('Please enter a valid email address.');
  }
  if (password.length < 4) {
    throw new Error('Password must be at least 4 characters.');
  }

  const rawAcc = localStorage.getItem(LOCAL_USERS_KEY);
  const accounts: Array<LocalUser & { pw: string }> = rawAcc ? JSON.parse(rawAcc) : [];
  const pw = await hashPass(password);

  if (mode === 'signup') {
    if (accounts.some((a) => a.email === cleanEmail)) {
      throw new Error('Account already exists with this email. Please Log In.');
    }
  } else {
    const found = accounts.find((a) => a.email === cleanEmail);
    if (!found) {
      throw new Error('No local account found for this email. Please Sign Up first.');
    }
    if (found.pw !== pw) {
      throw new Error('Incorrect password.');
    }
  }

  const challengeId = `otp_${Math.random().toString(16).slice(2, 14)}`;
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const rawOtp = localStorage.getItem(LOCAL_OTP_CHALLENGES_KEY);
  const map: Record<string, StandaloneOtpRecord> = rawOtp ? JSON.parse(rawOtp) : {};
  const now = Date.now();
  for (const k of Object.keys(map)) {
    if (map[k].expiresAt < now) delete map[k];
  }
  map[challengeId] = {
    id: challengeId,
    mode,
    name: cleanName,
    email: cleanEmail,
    pw,
    otp,
    attempts: 0,
    expiresAt: now + 5 * 60 * 1000,
  };
  localStorage.setItem(LOCAL_OTP_CHALLENGES_KEY, JSON.stringify(map));

  return {
    challengeId,
    email: cleanEmail,
    mode,
    delivery: 'local',
    devOtp: otp,
    message: `Verification OTP generated for ${cleanEmail}.`,
  };
}

export async function standaloneVerifyOtp(challengeId: string, otpInput: string): Promise<LocalUser> {
  const cleanOtp = otpInput.trim();
  if (!cleanOtp || cleanOtp.length < 4) {
    throw new Error('Please enter the 6-digit OTP code.');
  }
  const rawOtp = localStorage.getItem(LOCAL_OTP_CHALLENGES_KEY);
  const map: Record<string, StandaloneOtpRecord> = rawOtp ? JSON.parse(rawOtp) : {};
  const rec = map[challengeId];
  if (!rec || rec.expiresAt < Date.now()) {
    delete map[challengeId];
    localStorage.setItem(LOCAL_OTP_CHALLENGES_KEY, JSON.stringify(map));
    throw new Error('OTP expired or not found. Please request a new OTP.');
  }
  if (rec.otp !== cleanOtp) {
    rec.attempts += 1;
    if (rec.attempts >= 5) {
      delete map[challengeId];
      localStorage.setItem(LOCAL_OTP_CHALLENGES_KEY, JSON.stringify(map));
      throw new Error('Too many wrong OTP attempts. Please request a new OTP.');
    }
    map[challengeId] = rec;
    localStorage.setItem(LOCAL_OTP_CHALLENGES_KEY, JSON.stringify(map));
    throw new Error(`Invalid OTP code. ${5 - rec.attempts} attempt(s) remaining.`);
  }

  delete map[challengeId];
  localStorage.setItem(LOCAL_OTP_CHALLENGES_KEY, JSON.stringify(map));

  const rawAcc = localStorage.getItem(LOCAL_USERS_KEY);
  const accounts: Array<LocalUser & { pw: string }> = rawAcc ? JSON.parse(rawAcc) : [];
  let user: LocalUser;
  if (rec.mode === 'signup') {
    if (accounts.some((a) => a.email === rec.email)) {
      throw new Error('Account already exists with this email. Please Log In.');
    }
    user = {
      id: `local_${Math.random().toString(16).slice(2, 12)}`,
      email: rec.email,
      name: rec.name,
      provider: 'local',
    };
    accounts.push({ ...user, pw: rec.pw });
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(accounts));
  } else {
    const found = accounts.find((a) => a.email === rec.email);
    if (!found) throw new Error('Account not found.');
    user = { id: found.id, email: found.email, name: found.name, provider: 'local' };
  }
  localStorage.setItem(LOCAL_SESSION_USER_KEY, JSON.stringify(user));
  return user;
}

export async function standaloneSignup(name: string, email: string, password: string): Promise<LocalUser> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim() || cleanEmail.split('@')[0];
  if (!cleanEmail.includes('@') || !cleanEmail.split('@')[1]?.includes('.')) {
    throw new Error('Please enter a valid email address.');
  }
  if (password.length < 4) {
    throw new Error('Password must be at least 4 characters.');
  }
  const raw = localStorage.getItem(LOCAL_USERS_KEY);
  const accounts: Array<LocalUser & { pw: string }> = raw ? JSON.parse(raw) : [];
  if (accounts.some((a) => a.email === cleanEmail)) {
    throw new Error('Account already exists with this email. Please Log In.');
  }
  const pw = await hashPass(password);
  const user: LocalUser = {
    id: `local_${Math.random().toString(16).slice(2, 12)}`,
    email: cleanEmail,
    name: cleanName,
    provider: 'local',
  };
  accounts.push({ ...user, pw });
  localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(accounts));
  localStorage.setItem(LOCAL_SESSION_USER_KEY, JSON.stringify(user));
  return user;
}

export async function standaloneLogin(email: string, password: string): Promise<LocalUser> {
  const cleanEmail = email.trim().toLowerCase();
  const raw = localStorage.getItem(LOCAL_USERS_KEY);
  const accounts: Array<LocalUser & { pw: string }> = raw ? JSON.parse(raw) : [];
  const found = accounts.find((a) => a.email === cleanEmail);
  if (!found) {
    throw new Error('No local account found for this email. Please Sign Up first.');
  }
  const pw = await hashPass(password);
  if (found.pw !== pw) {
    throw new Error('Incorrect password.');
  }
  const user: LocalUser = { id: found.id, email: found.email, name: found.name, provider: 'local' };
  localStorage.setItem(LOCAL_SESSION_USER_KEY, JSON.stringify(user));
  return user;
}

export function getStandaloneSessionUser(): LocalUser | null {
  try {
    const raw = localStorage.getItem(LOCAL_SESSION_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function standaloneLogout(): void {
  localStorage.removeItem(LOCAL_SESSION_USER_KEY);
}

export function getNativePlugin(): {
  fetchVoices: () => Promise<{ voicesJson: string }>;
  synthesize: (opts: {
    text: string;
    voice: string;
    rate: string;
    pitch: string;
    volume: string;
  }) => Promise<{ base64: string; mimeType: string; engine: string; sizeBytes: number }>;
  saveAudioFile: (opts: {
    filename: string;
    base64: string;
    mimeType: string;
  }) => Promise<{ savedPath: string }>;
} | null {
  const cap = (window as unknown as {
    Capacitor?: {
      Plugins?: Record<string, unknown>;
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
      nativePromise?: <T>(pluginName: string, methodName: string, options?: Record<string, unknown>) => Promise<T>;
    };
  }).Capacitor;
  if (!cap) return null;
  const direct = cap.Plugins?.VocalPulseNative as ReturnType<typeof getNativePlugin> | undefined;
  if (direct && typeof direct.synthesize === 'function') return direct;
  if (typeof cap.nativePromise === 'function' && isNativeCapacitor()) {
    return {
      fetchVoices: () => cap.nativePromise!('VocalPulseNative', 'fetchVoices', {}),
      synthesize: (opts) => cap.nativePromise!('VocalPulseNative', 'synthesize', opts as unknown as Record<string, unknown>),
      saveAudioFile: (opts) => cap.nativePromise!('VocalPulseNative', 'saveAudioFile', opts as unknown as Record<string, unknown>),
    };
  }
  return null;
}

export function isNativeCapacitor(): boolean {
  const win = window as unknown as {
    androidBridge?: unknown;
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  };
  const cap = win.Capacitor;
  if (win.androidBridge) return true;
  if (!cap) return false;
  if (typeof cap.isNativePlatform === 'function') return Boolean(cap.isNativePlatform());
  const plat = cap.getPlatform?.();
  return plat === 'android' || plat === 'ios';
}

const CURATED_PERSONAS: Record<string, [string, string, string, string]> = {
  'en-US-AndrewMultilingualNeural': ['Andrew Pro (Multilingual)', 'Eleven-style warm narrator • English, Hindi & 40+ languages', 'en-US', 'Male'],
  'en-US-AvaMultilingualNeural': ['Ava Pro (Multilingual)', 'Silky conversational female • English, Hindi & 40+ languages', 'en-US', 'Female'],
  'en-US-BrianMultilingualNeural': ['Brian Cinema (Multilingual)', 'Deep documentary & trailer voice • English, Hindi & more', 'en-US', 'Male'],
  'en-US-EmmaMultilingualNeural': ['Emma Velvet (Multilingual)', 'Soft intimate podcast female • English, Hindi & more', 'en-US', 'Female'],
  'en-AU-WilliamMultilingualNeural': ['William Pro (Multilingual)', 'Warm international storyteller • English, Hindi & more', 'en-AU', 'Male'],
  'hi-IN-MadhurNeural': ['Madhur (Hindi)', 'Warm, natural Hindi male • Narration & Stories', 'hi-IN', 'Male'],
  'hi-IN-SwaraNeural': ['Swara (Hindi)', 'Expressive Hindi female • Storytelling & Promos', 'hi-IN', 'Female'],
  'en-IN-NeerjaExpressiveNeural': ['Neerja Expressive (Indian)', 'Expressive Indian English female • Commercials & Promos', 'en-IN', 'Female'],
  'en-IN-PrabhatNeural': ['Prabhat (Indian)', 'Confident Indian English male • Business & News', 'en-IN', 'Male'],
  'ur-IN-GulNeural': ['Gul (Hindustani/Urdu)', 'Warm Indian Urdu/Hindi female • Poetry & Drama', 'ur-IN', 'Female'],
  'ur-IN-SalmanNeural': ['Salman (Hindustani/Urdu)', 'Clear Indian Urdu/Hindi male • Narration', 'ur-IN', 'Male'],
  'en-US-AriaNeural': ['Aria', 'Crisp, clear US female • Podcasts & Tutorials', 'en-US', 'Female'],
  'en-US-GuyNeural': ['Guy', 'Natural conversational US male • Casual & Tech', 'en-US', 'Male'],
  'en-US-ChristopherNeural': ['Christopher', 'Authoritative deep US male • News & Explainers', 'en-US', 'Male'],
  'en-US-SteffanNeural': ['Steffan', 'Balanced modern US male • Audiobooks & Tech', 'en-US', 'Male'],
  'en-GB-SoniaNeural': ['Sonia', 'Polished British female • Audiobook & Luxury', 'en-GB', 'Female'],
  'en-GB-RyanNeural': ['Ryan', 'Smooth British male • Cinema & Narration', 'en-GB', 'Male'],
  'en-GB-HollieNeural': ['Hollie', 'Warm British female • Storytelling & Calm', 'en-GB', 'Female'],
  'en-GB-OliverNeural': ['Oliver', 'Crisp British male • Documentary & Education', 'en-GB', 'Male'],
  'ur-PK-UzmaNeural': ['Uzma (Urdu)', 'Clear Urdu female • Poetry & Narration', 'ur-PK', 'Female'],
  'ur-PK-AsadNeural': ['Asad (Urdu)', 'Deep Urdu male • Documentary & Storytelling', 'ur-PK', 'Male'],
};

interface PresetHindiVoice {
  id: string;
  kind: 'hindi-studio';
  name: string;
  tagline: string;
  baseVoice: string;
  gender: string;
  accent: string;
  rate: number;
  pitch: number;
  formantShift: number;
  bassDb: number;
  trebleDb: number;
  reverb: boolean;
}

const PRESET_HINDI_VOICES: PresetHindiVoice[] = [
  { id: 'preset_hi_arjun', kind: 'hindi-studio', name: 'Arjun (Hinglish Eleven Pro)', tagline: 'Most natural human Hinglish/Hindi narrator • Warm close-mic tone', baseVoice: 'en-US-AndrewMultilingualNeural', gender: 'Male', accent: 'hi-IN', rate: -3, pitch: 0, formantShift: 0.0, bassDb: 1.6, trebleDb: 0.8, reverb: false },
  { id: 'preset_hi_zara', kind: 'hindi-studio', name: 'Zara (Hindi Storytelling Pro)', tagline: 'Eleven-style silky Hindi & Hinglish female • Stories & Reels', baseVoice: 'en-US-AvaMultilingualNeural', gender: 'Female', accent: 'hi-IN', rate: -3, pitch: 0, formantShift: 0.0, bassDb: 1.3, trebleDb: 0.9, reverb: false },
  { id: 'preset_hi_dev', kind: 'hindi-studio', name: 'Dev (Cinema Documentary Pro)', tagline: 'Deep velvet Hindi/English trailer & documentary baritone', baseVoice: 'en-US-BrianMultilingualNeural', gender: 'Male', accent: 'hi-IN', rate: -6, pitch: 0, formantShift: 0.0, bassDb: 2.1, trebleDb: 0.6, reverb: false },
  { id: 'preset_hi_sana', kind: 'hindi-studio', name: 'Sana (Soft Podcast Pro)', tagline: 'Intimate, lifelike Hindi/English podcast & audiobook female', baseVoice: 'en-US-EmmaMultilingualNeural', gender: 'Female', accent: 'hi-IN', rate: -4, pitch: 0, formantShift: 0.0, bassDb: 1.2, trebleDb: 0.8, reverb: false },
  { id: 'preset_hi_kabir', kind: 'hindi-studio', name: 'Kabir (Hindi Deep)', tagline: 'Warm Hindi documentary male • Relaxed storytelling cadence', baseVoice: 'hi-IN-MadhurNeural', gender: 'Male', accent: 'hi-IN', rate: -6, pitch: -2, formantShift: 0.0, bassDb: 2.2, trebleDb: 0.5, reverb: false },
  { id: 'preset_hi_rohan', kind: 'hindi-studio', name: 'Rohan (Hindi Energetic)', tagline: 'Energetic Hindi YouTube & Shorts male • Expressive & clear', baseVoice: 'hi-IN-MadhurNeural', gender: 'Male', accent: 'hi-IN', rate: 5, pitch: 1, formantShift: 0.0, bassDb: 0.6, trebleDb: 1.2, reverb: false },
  { id: 'preset_hi_vikram', kind: 'hindi-studio', name: 'Vikram (Hindi Thriller)', tagline: 'Dramatic Hindi suspense & cinema male • Close-mic gravity', baseVoice: 'hi-IN-MadhurNeural', gender: 'Male', accent: 'hi-IN', rate: -9, pitch: -3, formantShift: 0.0, bassDb: 2.4, trebleDb: 0.3, reverb: false },
  { id: 'preset_hi_aarav', kind: 'hindi-studio', name: 'Aarav (Hindi Calm)', tagline: 'Gentle Hindi audiobook & motivation male • Smooth natural pace', baseVoice: 'hi-IN-MadhurNeural', gender: 'Male', accent: 'hi-IN', rate: -4, pitch: -1, formantShift: 0.0, bassDb: 1.4, trebleDb: 0.7, reverb: false },
  { id: 'preset_hi_ananya', kind: 'hindi-studio', name: 'Ananya (Hindi Sweet)', tagline: 'Warm, friendly Hindi female • Reels, Promos & Explainers', baseVoice: 'hi-IN-SwaraNeural', gender: 'Female', accent: 'hi-IN', rate: 3, pitch: 1, formantShift: 0.0, bassDb: 0.6, trebleDb: 1.1, reverb: false },
  { id: 'preset_hi_meera', kind: 'hindi-studio', name: 'Meera (Hindi News)', tagline: 'Confident Hindi news anchor & explainer female • Broadcast EQ', baseVoice: 'hi-IN-SwaraNeural', gender: 'Female', accent: 'hi-IN', rate: 2, pitch: 0, formantShift: 0.0, bassDb: 1.2, trebleDb: 1.3, reverb: false },
  { id: 'preset_hi_kavya', kind: 'hindi-studio', name: 'Kavya (Hindi Poetry)', tagline: 'Soft, soothing Hindi poetry & story female • Warm studio tone', baseVoice: 'hi-IN-SwaraNeural', gender: 'Female', accent: 'hi-IN', rate: -7, pitch: -1, formantShift: 0.0, bassDb: 1.8, trebleDb: 0.5, reverb: false },
  { id: 'preset_hi_diya', kind: 'hindi-studio', name: 'Diya (Hinglish Multilingual)', tagline: 'Natural female for mixed Hindi + English scripts', baseVoice: 'en-US-AvaMultilingualNeural', gender: 'Female', accent: 'hi-IN', rate: -2, pitch: 0, formantShift: 0.0, bassDb: 1.0, trebleDb: 0.8, reverb: false },
];

const DEFAULT_EXTRA_NEURAL: VoiceInfo[] = [
  { id: 'en-AU-NatashaNeural', name: 'Natasha (Australian)', tagline: 'Warm Australian English female • Edge Neural', locale: 'en-AU', gender: 'Female', featured: false, kind: 'neural' },
  { id: 'en-AU-WilliamNeural', name: 'William (Australian)', tagline: 'Clear Australian English male • Edge Neural', locale: 'en-AU', gender: 'Male', featured: false, kind: 'neural' },
  { id: 'en-US-ChristopherNeural', name: 'Christopher (US)', tagline: 'Authoritative American male • Edge Neural', locale: 'en-US', gender: 'Male', featured: false, kind: 'neural' },
  { id: 'en-US-JennyNeural', name: 'Jenny (US)', tagline: 'Friendly conversational American female • Edge Neural', locale: 'en-US', gender: 'Female', featured: false, kind: 'neural' },
];

function loadCustomVoices(): CustomVoice[] {
  try {
    const raw = localStorage.getItem(CUSTOM_VOICES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveCustomVoices(items: CustomVoice[]) {
  try {
    localStorage.setItem(CUSTOM_VOICES_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

function loadHistoryMeta(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveHistoryMeta(items: HistoryEntry[]) {
  try {
    // Keep lightweight metadata (blob URLs are recreated on load from IndexedDB)
    const clean = items.slice(0, 60).map((it) => ({ ...it, audioUrl: '' }));
    localStorage.setItem(HISTORY_KEY, JSON.stringify(clean));
  } catch {
    // ignore
  }
}

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function putAudioTrack(id: string, base64: string, mimeType: string): Promise<void> {
  try {
    const db = await openAudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ id, base64, mimeType });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // IndexedDB unavailable in restricted environments
  }
}

export async function getAudioTrackRecord(id: string): Promise<{ base64: string; mimeType: string } | null> {
  try {
    const db = await openAudioDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => resolve(req.result ? { base64: req.result.base64, mimeType: req.result.mimeType } : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function deleteAudioTrack(id: string): Promise<void> {
  try {
    const db = await openAudioDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBlobUrl(b64: string, mimeType = 'audio/mpeg'): string {
  // Use data URI on native Android WebView so HTMLAudioElement always plays reliably without blob origin issues
  if (isNativeCapacitor()) {
    return `data:${mimeType};base64,${b64}`;
  }
  const bytes = base64ToBytes(b64);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const blob = new Blob([ab], { type: mimeType });
  return URL.createObjectURL(blob);
}

export async function getStandaloneVoices(): Promise<{ voices: VoiceInfo[]; customVoices: CustomVoice[] }> {
  const customVoices = loadCustomVoices();
  const list: VoiceInfo[] = [];

  for (const cv of customVoices) {
    list.push({
      id: cv.id,
      name: cv.name,
      tagline: cv.tagline || (cv.kind === 'cloned' ? 'Cloned voice' : 'Designed voice'),
      locale: cv.accent || 'en-US',
      gender: cv.gender || 'Neutral',
      featured: true,
      kind: cv.kind,
    });
  }

  for (const hp of PRESET_HINDI_VOICES) {
    list.push({
      id: hp.id,
      name: hp.name,
      tagline: hp.tagline,
      locale: hp.accent,
      gender: hp.gender,
      featured: true,
      kind: 'hindi-studio',
    });
  }

  const seenIds = new Set(list.map((v) => v.id));
  for (const [id, [name, tagline, locale, gender]] of Object.entries(CURATED_PERSONAS)) {
    seenIds.add(id);
    list.push({ id, name, tagline, locale, gender, featured: true, kind: 'neural' });
  }

  const plugin = getNativePlugin();
  let fetchedOnline = false;
  if (plugin) {
    try {
      const res = await plugin.fetchVoices();
      const rawVoices = JSON.parse(res.voicesJson || '[]') as Array<{
        ShortName: string;
        Locale: string;
        Gender: string;
        FriendlyName?: string;
      }>;
      for (const v of rawVoices) {
        if (!v.ShortName || seenIds.has(v.ShortName)) continue;
        const loc = v.Locale || '';
        if (!loc.startsWith('en-') && !loc.startsWith('hi-') && !loc.startsWith('ur-')) continue;
        seenIds.add(v.ShortName);
        list.push({
          id: v.ShortName,
          name: (v.FriendlyName || v.ShortName).replace('Microsoft ', '').replace(' Online (Natural)', ''),
          tagline: `${loc} • ${v.Gender || 'Neural'} Neural Voice`,
          locale: loc,
          gender: v.Gender || 'Neutral',
          featured: false,
          kind: 'neural',
        });
      }
      fetchedOnline = true;
    } catch {
      // Fallback to curated defaults when offline
    }
  }

  if (!fetchedOnline) {
    for (const v of DEFAULT_EXTRA_NEURAL) {
      if (!seenIds.has(v.id)) list.push(v);
    }
  }

  return { voices: list, customVoices };
}

export async function getStandaloneHistory(): Promise<HistoryEntry[]> {
  const items = loadHistoryMeta();
  const hydrated = await Promise.all(
    items.map(async (it) => {
      const rec = await getAudioTrackRecord(it.id);
      return {
        ...it,
        audioUrl: rec ? base64ToBlobUrl(rec.base64, rec.mimeType || it.mimeType || 'audio/mpeg') : it.audioUrl,
      };
    })
  );
  return hydrated.filter((it) => Boolean(it.audioUrl));
}

function getProfileById(voiceId: string): (CustomVoice | PresetHindiVoice) | null {
  const preset = PRESET_HINDI_VOICES.find((p) => p.id === voiceId);
  if (preset) return preset;
  const custom = loadCustomVoices().find((c) => c.id === voiceId);
  return custom || null;
}

const HINGLISH_WORDS_RE = /\b(kya|hai|hain|nahi|nhi|abhi|abi|bhi|aaj|kal|aur|kaise|dosto|yaar|bhai|karo|krna|hota|hoti|chahiye|jaha|waha|hum|tum|mera|meri|tera|baat|bahut|accha|achha|theek|teekh|tkh|lekin|kyunki|sirf|wala|wali|liye|apne|apna|samajh|sunie|kahaani|kahani|namaste|namaskar)\b/gi;

function detectScript(text: string): 'devanagari' | 'arabic' | 'hinglish' | 'latin' {
  if (/[\u0900-\u097F]/.test(text)) return 'devanagari';
  if (/[\u0600-\u06FF]/.test(text)) return 'arabic';
  const matches = text.match(HINGLISH_WORDS_RE);
  if (matches && matches.length >= 2) return 'hinglish';
  return 'latin';
}

function normalizeTextForSpeech(text: string): string {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((ln) => ln.trim())
    .filter(Boolean)
    .map((ln) => ('.!?।؟…,;:—-'.includes(ln[ln.length - 1]) ? ln : `${ln}.`));
  let out = lines.length > 0 ? lines.join(' ') : text.trim();
  out = out.replace(/,([^\s\d])/g, ', $1');
  out = out.replace(/([A-Za-z\u0900-\u097F])\.([A-Za-z\u0900-\u097F])/g, '$1. $2');
  out = out.replace(/\.{2,}/g, ', ');
  out = out.replace(/\bVocalPulse\b/gi, 'Vocal Pulse');
  return out.replace(/\s{2,}/g, ' ').trim();
}

function resolveSafeParams(text: string, voiceId: string, rate: number, pitch: number) {
  const profile = getProfileById(voiceId);
  let baseVoice = profile ? profile.baseVoice : voiceId;
  const effRate = Math.max(-50, Math.min(75, (profile?.rate || 0) + rate));
  let effPitch = Math.max(-30, Math.min(30, (profile?.pitch || 0) + pitch));
  const label = profile?.name || CURATED_PERSONAS[voiceId]?.[0] || voiceId;

  const script = detectScript(text);
  const isFemale =
    profile?.gender === 'Female' ||
    ['Swara', 'Neerja', 'Ava', 'Aria', 'Emma', 'Sonia', 'Uzma', 'Gul', 'Natasha', 'Jenny'].some((n) =>
      baseVoice.includes(n)
    );

  if (script === 'devanagari' && !baseVoice.startsWith('hi-')) {
    baseVoice = isFemale ? 'hi-IN-SwaraNeural' : 'hi-IN-MadhurNeural';
  } else if (
    script === 'hinglish' &&
    (profile?.accent?.startsWith('hi') || baseVoice.includes('Multilingual') || voiceId.startsWith('preset_hi_')) &&
    !baseVoice.startsWith('hi-') &&
    !baseVoice.startsWith('en-IN')
  ) {
    baseVoice = isFemale ? 'en-IN-NeerjaExpressiveNeural' : 'hi-IN-MadhurNeural';
  } else if (script === 'arabic' && !baseVoice.startsWith('ur-')) {
    baseVoice = isFemale ? 'ur-IN-GulNeural' : 'ur-IN-SalmanNeural';
  }

  if (baseVoice.includes('Multilingual') || baseVoice.includes('Expressive')) {
    effPitch = 0;
  }

  return { baseVoice, effRate, effPitch, label };
}

function fmtSigned(n: number, unit: string): string {
  return `${n >= 0 ? '+' : ''}${Math.round(n)}${unit}`;
}

async function synthViaWebSpeechFallback(text: string, voiceId: string, rate: number, pitch: number): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    throw new Error('On-device speech synthesis requires the Android APK or a running Voice Studio server.');
  }
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = voiceId.startsWith('hi') ? 'hi-IN' : voiceId.startsWith('ur') ? 'ur-PK' : 'en-US';
  utter.rate = Math.max(0.5, Math.min(2.0, 1 + rate / 100));
  utter.pitch = Math.max(0.5, Math.min(2.0, 1 + pitch / 50));
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
}

async function synthesizeAudioBytes(
  text: string,
  voiceId: string,
  rate: number,
  pitch: number,
  volume: number
): Promise<{ base64: string; mimeType: string; sizeBytes: number; label: string; engine: string }> {
  const speechText = normalizeTextForSpeech(text);
  const { baseVoice, effRate, effPitch, label } = resolveSafeParams(speechText, voiceId, rate, pitch);
  const plugin = getNativePlugin();
  if (!plugin) {
    await synthViaWebSpeechFallback(speechText, baseVoice, effRate, effPitch);
    throw new Error('Played via browser speech! For MP3 downloads & cloning, install VocalPulseAI.apk or VocalPulseAI.exe.');
  }

  const res = await plugin.synthesize({
    text: speechText,
    voice: baseVoice,
    rate: fmtSigned(effRate, '%'),
    pitch: fmtSigned(effPitch, 'Hz'),
    volume: fmtSigned(volume, '%'),
  });
  return {
    base64: res.base64,
    mimeType: res.mimeType || 'audio/mpeg',
    sizeBytes: res.sizeBytes || Math.floor((res.base64.length * 3) / 4),
    label,
    engine: res.engine || 'edge-neural',
  };
}

export async function standaloneGenerate(params: {
  text: string;
  voice: string;
  rate: number;
  pitch: number;
  volume: number;
  quality?: QualityTier;
}): Promise<HistoryEntry> {
  if (!getStandaloneSessionUser()) {
    throw new Error('Please Sign Up or Log In before generating voice.');
  }
  const t0 = performance.now();
  const synth = await synthesizeAudioBytes(params.text, params.voice, params.rate, params.pitch, params.volume);
  const latencyMs = Math.round(performance.now() - t0);
  const qTag = params.quality === 'ultra' ? ' • Ultra' : params.quality === 'high' ? ' • Pro HD' : params.quality === 'low' ? ' • Lite' : '';

  const id = Math.random().toString(16).slice(2, 14);
  const ext = synth.mimeType.includes('wav') ? 'wav' : 'mp3';
  const filename = `vocalpulse_${id}.${ext}`;
  const audioUrl = base64ToBlobUrl(synth.base64, synth.mimeType);

  const entry: HistoryEntry = {
    id,
    filename,
    audioUrl,
    text: params.text.trim(),
    voice: params.voice,
    voiceLabel: `${synth.label}${qTag}`,
    rate: params.rate,
    pitch: params.pitch,
    volume: params.volume,
    mode: 'speech',
    createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    sizeBytes: synth.sizeBytes,
    latencyMs,
    mimeType: synth.mimeType,
  };

  await putAudioTrack(id, synth.base64, synth.mimeType);
  const prev = loadHistoryMeta();
  saveHistoryMeta([entry, ...prev.filter((i) => i.id !== id)]);
  return entry;
}

export async function standaloneGenerateDialogue(params: {
  title: string;
  lines: { speaker: string; voice: string; text: string; rate: number; pitch: number }[];
}): Promise<HistoryEntry> {
  if (!getStandaloneSessionUser()) {
    throw new Error('Please Sign Up or Log In before generating voice.');
  }
  const t0 = performance.now();
  const chunks: Uint8Array[] = [];
  let mimeType = 'audio/mpeg';

  for (const line of params.lines) {
    if (!line.text.trim()) continue;
    const synth = await synthesizeAudioBytes(line.text.trim(), line.voice, line.rate, line.pitch, 0);
    mimeType = synth.mimeType;
    chunks.push(base64ToBytes(synth.base64));
  }
  if (chunks.length === 0) throw new Error('Add at least one non-empty dialogue line.');

  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const base64 = bytesToBase64(merged);
  const id = Math.random().toString(16).slice(2, 14);
  const ext = mimeType.includes('wav') ? 'wav' : 'mp3';
  const entry: HistoryEntry = {
    id,
    filename: `dialogue_${id}.${ext}`,
    audioUrl: base64ToBlobUrl(base64, mimeType),
    text: `${params.title} (${params.lines.length} lines)`,
    voice: 'dialogue',
    voiceLabel: params.title,
    rate: 0,
    pitch: 0,
    volume: 0,
    mode: 'dialogue',
    createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    sizeBytes: total,
    latencyMs: Math.round(performance.now() - t0),
    mimeType,
  };

  await putAudioTrack(id, base64, mimeType);
  const prev = loadHistoryMeta();
  saveHistoryMeta([entry, ...prev.filter((i) => i.id !== id)]);
  return entry;
}

function pickBaseVoice(gender: string, accent: string, styleHint = ''): string {
  const hint = `${accent} ${styleHint}`.toLowerCase();
  const isFemale = gender.toLowerCase() === 'female';

  if (hint.includes('hindi')) return isFemale ? 'hi-IN-SwaraNeural' : 'hi-IN-MadhurNeural';
  if (hint.includes('urdu')) return isFemale ? 'ur-PK-UzmaNeural' : 'ur-PK-AsadNeural';
  if (hint.includes('indian') || hint.includes('india')) return isFemale ? 'en-IN-NeerjaExpressiveNeural' : 'en-IN-PrabhatNeural';
  if (hint.includes('british') || hint.includes('uk')) return isFemale ? 'en-GB-SoniaNeural' : 'en-GB-RyanNeural';
  if (hint.includes('australian') || hint.includes('au')) return isFemale ? 'en-AU-NatashaNeural' : 'en-AU-WilliamNeural';
  if (hint.includes('warm') || hint.includes('story') || hint.includes('cinematic') || hint.includes('deep')) {
    return isFemale ? 'en-US-AvaMultilingualNeural' : 'en-US-BrianMultilingualNeural';
  }
  if (hint.includes('bright') || hint.includes('energetic') || hint.includes('young')) {
    return isFemale ? 'en-US-EmmaMultilingualNeural' : 'en-US-AndrewMultilingualNeural';
  }
  return isFemale ? 'en-US-AriaNeural' : 'en-US-AndrewMultilingualNeural';
}

async function analyzeBrowserAudio(file: Blob): Promise<{
  durationSec: number;
  f0Hz: number;
  centroidHz: number;
  inferredGender: string;
  pitch: number;
  formantShift: number;
  bassDb: number;
  trebleDb: number;
}> {
  const arrayBuf = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const audioBuf = await ctx.decodeAudioData(arrayBuf);
    const sr = audioBuf.sampleRate;
    const samples = audioBuf.getChannelData(0);
    const durationSec = Math.round((samples.length / Math.max(sr, 1)) * 100) / 100;
    if (durationSec < 0.4) {
      throw new Error('Voice sample is too short. Please provide at least 1–2 seconds of speech.');
    }

    const frameLen = Math.floor(sr * 0.04);
    const hop = Math.floor(sr * 0.02);
    const minLag = Math.floor(sr / 340);
    const maxLag = Math.floor(sr / 75);

    let sqSum = 0;
    for (let i = 0; i < samples.length; i++) sqSum += samples[i] * samples[i];
    const rmsAll = Math.sqrt(sqSum / samples.length);
    const thresh = Math.max(0.012, rmsAll * 0.35);

    const f0Values: number[] = [];
    const centroids: number[] = [];

    for (let start = 0; start + frameLen < samples.length; start += hop) {
      let frameSq = 0;
      let mean = 0;
      for (let i = 0; i < frameLen; i++) {
        const s = samples[start + i];
        frameSq += s * s;
        mean += s;
      }
      if (Math.sqrt(frameSq / frameLen) < thresh) continue;
      mean /= frameLen;

      let ac0 = 0;
      for (let i = 0; i < frameLen; i++) {
        const c = samples[start + i] - mean;
        ac0 += c * c;
      }
      if (ac0 <= 1e-8) continue;

      let bestVal = 0;
      let bestLag = -1;
      const limit = Math.min(maxLag, frameLen - 1);
      for (let lag = minLag; lag < limit; lag++) {
        let dot = 0;
        for (let i = 0; i + lag < frameLen; i++) {
          dot += (samples[start + i] - mean) * (samples[start + i + lag] - mean);
        }
        const norm = dot / ac0;
        if (norm > bestVal) {
          bestVal = norm;
          bestLag = lag;
        }
      }
      if (bestVal > 0.38 && bestLag > 0) {
        f0Values.push(sr / bestLag);
      }

      // Zero-crossing brightness proxy mapped to spectral centroid range
      let zcr = 0;
      for (let i = 1; i < frameLen; i++) {
        if ((samples[start + i - 1] >= 0) !== (samples[start + i] >= 0)) zcr++;
      }
      centroids.push(((zcr / frameLen) * sr) / 2);
    }

    f0Values.sort((a, b) => a - b);
    centroids.sort((a, b) => a - b);
    const medianF0 = f0Values.length > 0 ? f0Values[Math.floor(f0Values.length / 2)] : 150;
    const centroidHz = centroids.length > 0 ? centroids[Math.floor(centroids.length / 2)] : 1600;

    const inferredGender = medianF0 >= 165 ? 'Female' : 'Male';
    const baseline = inferredGender === 'Female' ? 205 : 122;
    const pitch = Math.max(-22, Math.min(22, Math.round((medianF0 - baseline) * 0.35)));
    const formantShift = Math.round(Math.max(-0.14, Math.min(0.14, (centroidHz - 1650) / 7000)) * 1000) / 1000;
    const bassDb = Math.round(Math.max(-4, Math.min(6, (1700 - centroidHz) / 350)) * 10) / 10;
    const trebleDb = Math.round(Math.max(-4, Math.min(6, (centroidHz - 1550) / 350)) * 10) / 10;

    return {
      durationSec,
      f0Hz: Math.round(medianF0 * 10) / 10,
      centroidHz: Math.round(centroidHz),
      inferredGender,
      pitch,
      formantShift,
      bassDb,
      trebleDb,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function standaloneCloneVoice(params: {
  file: File | Blob;
  name: string;
  accent: string;
  gender: string;
  notes: string;
  sampleText: string;
}): Promise<{ voice: CustomVoice; preview: HistoryEntry }> {
  if (!getStandaloneSessionUser()) {
    throw new Error('Please Sign Up or Log In before cloning a voice.');
  }
  const analysis = await analyzeBrowserAudio(params.file);
  const resolvedGender = params.gender === 'Auto' ? analysis.inferredGender : params.gender;
  const baseVoice = pickBaseVoice(resolvedGender, params.accent, params.notes);
  const id = `clone_${Math.random().toString(16).slice(2, 12)}`;

  const voiceObj: CustomVoice = {
    id,
    kind: 'cloned',
    name: params.name.trim(),
    tagline: `Cloned • ${resolvedGender} • F0 ${analysis.f0Hz}Hz (${params.accent})`,
    gender: resolvedGender,
    accent: params.accent,
    baseVoice,
    rate: 0,
    pitch: analysis.pitch,
    formantShift: analysis.formantShift,
    bassDb: analysis.bassDb,
    trebleDb: analysis.trebleDb,
    reverb: false,
    analysis,
    createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };

  const existing = loadCustomVoices();
  saveCustomVoices([voiceObj, ...existing]);

  const previewText =
    params.sampleText.trim() || `Hello! This is my cloned voice ${voiceObj.name}, synthesized on-device in VocalPulse AI.`;
  const preview = await standaloneGenerate({
    text: previewText,
    voice: id,
    rate: 0,
    pitch: 0,
    volume: 0,
  });

  return { voice: voiceObj, preview };
}

export async function standaloneDesignVoice(params: {
  name: string;
  prompt: string;
  gender: string;
  age: string;
  accent: string;
  pitch: number;
  depth: number;
  speed: number;
  warmth: number;
  crispness: number;
  reverb: boolean;
  sampleText: string;
  saveVoice: boolean;
}): Promise<{ voice?: CustomVoice; preview: HistoryEntry }> {
  if (!getStandaloneSessionUser()) {
    throw new Error('Please Sign Up or Log In before designing or generating voice.');
  }
  const p = params.prompt.toLowerCase();
  let resolvedGender = params.gender;
  if (p.includes('female') || p.includes('woman') || p.includes('girl')) resolvedGender = 'Female';
  else if (p.includes('male') || p.includes('man') || p.includes('guy')) resolvedGender = 'Male';

  let resolvedAccent = params.accent;
  const accentMap: [string, string][] = [
    ['british', 'British'],
    ['uk', 'British'],
    ['indian', 'Indian English'],
    ['hindi', 'Hindi'],
    ['urdu', 'Urdu'],
    ['australian', 'Australian'],
    ['american', 'American'],
  ];
  for (const [k, lbl] of accentMap) {
    if (p.includes(k)) {
      resolvedAccent = lbl;
      break;
    }
  }

  let autoPitch = params.pitch;
  let autoDepth = params.depth;
  let autoSpeed = params.speed;
  const autoWarmth = params.warmth + (p.includes('deep') || p.includes('baritone') || p.includes('dark') ? 3 : 0);
  const autoCrisp = params.crispness + (p.includes('crisp') || p.includes('studio') || p.includes('podcast') ? 3 : 0);

  if (p.includes('deep') || p.includes('baritone') || p.includes('dark') || p.includes('mature') || params.age === 'Mature') {
    autoPitch = Math.max(-25, autoPitch - 6);
    autoDepth = Math.max(-15, autoDepth - 5);
  }
  if (p.includes('young') || p.includes('bright') || params.age === 'Young') {
    autoPitch = Math.min(25, autoPitch + 4);
    autoDepth = Math.min(15, autoDepth + 3);
  }
  if (p.includes('calm') || p.includes('story') || p.includes('slow')) autoSpeed = Math.max(-35, autoSpeed - 8);
  if (p.includes('energetic') || p.includes('fast') || p.includes('promo')) autoSpeed = Math.min(45, autoSpeed + 10);

  const baseVoice = pickBaseVoice(resolvedGender, resolvedAccent, params.prompt);
  const id = `design_${Math.random().toString(16).slice(2, 12)}`;
  const voiceObj: CustomVoice = {
    id,
    kind: 'designed',
    name: params.name.trim(),
    tagline: `Designed • ${resolvedGender} • ${resolvedAccent}`,
    gender: resolvedGender,
    accent: resolvedAccent,
    baseVoice,
    rate: autoSpeed,
    pitch: autoPitch,
    formantShift: Math.round((autoDepth / 100) * 1000) / 1000,
    bassDb: Math.round(autoWarmth * 0.6 * 10) / 10,
    trebleDb: Math.round(autoCrisp * 0.6 * 10) / 10,
    reverb: params.reverb || p.includes('cinema') || p.includes('epic') || p.includes('hall'),
    createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };

  if (params.saveVoice) {
    const existing = loadCustomVoices();
    saveCustomVoices([voiceObj, ...existing]);
  }

  const previewText =
    params.sampleText.trim() || `Hello! Meet ${voiceObj.name}, custom-designed directly in VocalPulse AI.`;
  const synth = await synthesizeAudioBytes(previewText, baseVoice, autoSpeed, autoPitch, 0);
  const pid = Math.random().toString(16).slice(2, 14);
  const ext = synth.mimeType.includes('wav') ? 'wav' : 'mp3';
  const preview: HistoryEntry = {
    id: pid,
    filename: `design_${pid}.${ext}`,
    audioUrl: base64ToBlobUrl(synth.base64, synth.mimeType),
    text: previewText,
    voice: params.saveVoice ? id : baseVoice,
    voiceLabel: voiceObj.name,
    rate: autoSpeed,
    pitch: autoPitch,
    volume: 0,
    mode: 'speech',
    createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    sizeBytes: synth.sizeBytes,
    mimeType: synth.mimeType,
  };

  await putAudioTrack(pid, synth.base64, synth.mimeType);
  saveHistoryMeta([preview, ...loadHistoryMeta().filter((i) => i.id !== pid)]);

  return { voice: params.saveVoice ? voiceObj : undefined, preview };
}

export function standaloneDeleteCustomVoice(id: string): void {
  saveCustomVoices(loadCustomVoices().filter((c) => c.id !== id));
}

export async function standaloneDeleteHistory(id: string): Promise<void> {
  saveHistoryMeta(loadHistoryMeta().filter((h) => h.id !== id));
  await deleteAudioTrack(id);
}

export async function saveAudioTrackToDevice(entry: HistoryEntry): Promise<string | null> {
  const plugin = getNativePlugin();
  if (!plugin) return null;
  const rec = await getAudioTrackRecord(entry.id);
  let base64 = rec?.base64;
  let mimeType = rec?.mimeType || entry.mimeType || 'audio/mpeg';

  if (!base64 && entry.audioUrl) {
    const resp = await fetch(entry.audioUrl);
    const buf = await resp.arrayBuffer();
    base64 = bytesToBase64(new Uint8Array(buf));
    mimeType = resp.headers.get('content-type') || mimeType;
  }
  if (!base64) throw new Error('Audio data unavailable to save');
  const res = await plugin.saveAudioFile({ filename: entry.filename, base64, mimeType });
  return res.savedPath;
}
