import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  ChevronRight,
  Copy,
  CopyCheck,
  Download,
  History,
  Laptop,
  Library,
  Loader2,
  LogIn,
  LogOut,
  MessageSquareText,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Upload,
  User,
  Volume2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';

import {
  type CustomVoice,
  type HistoryEntry,
  type QualityTier,
  TTS_MODEL_TIERS,
  type VoiceInfo,
  getNativePlugin,
  getStandaloneHistory,
  getStandaloneSessionUser,
  getStandaloneVoices,
  isNativeCapacitor,
  saveAudioTrackToDevice,
  standaloneCloneVoice,
  standaloneDeleteCustomVoice,
  standaloneDeleteHistory,
  standaloneDesignVoice,
  standaloneGenerate,
  standaloneGenerateDialogue,
  standaloneLogout,
  standaloneRequestOtp,
  standaloneVerifyOtp,
} from './standaloneEngine';

interface DialogueLine {
  id: string;
  speaker: string;
  voice: string;
  text: string;
  rate: number;
  pitch: number;
}

interface NetworkInfo {
  localUrl: string;
  mobileUrl: string;
  lanIp: string;
  adapters?: { adapter: string; ip: string }[];
  outputsDir: string;
  projectDir: string;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const ORB_GRADIENTS = [
  'linear-gradient(135deg, #60a5fa, #818cf8)',
  'linear-gradient(135deg, #f472b6, #a855f7)',
  'linear-gradient(135deg, #34d399, #0ea5e9)',
  'linear-gradient(135deg, #fbbf24, #f97316)',
  'linear-gradient(135deg, #2dd4bf, #6366f1)',
  'linear-gradient(135deg, #fb7185, #ec4899)',
];

function getVoiceOrbGradient(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return ORB_GRADIENTS[hash % ORB_GRADIENTS.length];
}
const SERVER_URL_KEY = 'vocalpulse_server_url';
const AUTH_TOKEN_KEY = 'vocalpulse_auth_token';

interface AuthUser {
  id: string;
  email: string;
  name: string;
  picture?: string;
  provider?: string;
}

function getInitialServerUrl(): string {
  try {
    const saved = localStorage.getItem(SERVER_URL_KEY);
    if (saved !== null) return saved;
  } catch {
    // ignore
  }
  return '';
}

function getInitialAuthToken(): string {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

const SCRIPT_PRESETS = [
  {
    label: 'YouTube Narrator',
    voice: 'en-US-AndrewMultilingualNeural',
    text: 'Welcome back to the channel! Today, we are exploring something truly extraordinary that sounds just like a real human voice.',
  },
  {
    label: 'Hindi Storyteller',
    voice: 'hi-IN-MadhurNeural',
    text: 'नमस्ते दोस्तों! आज की कहानी बहुत ही खास है। ध्यान से सुनिए, क्योंकि हर मोड़ पर एक नया राज़ छुपा है।',
  },
  {
    label: 'Hindi Female Promo',
    voice: 'preset_hi_ananya',
    text: 'नमस्कार! अब आप कुछ ही सेकंड में बिल्कुल असली इंसान जैसी हिंदी और इंग्लिश आवाज़ बना सकते हैं।',
  },
  {
    label: 'Hindi Deep Doc',
    voice: 'preset_hi_kabir',
    text: 'हिमालय की इन शांत वादियों में हर सुबह एक नई कहानी लेकर आती है, जो सदियों से चली आ रही है।',
  },
  {
    label: 'Urdu Poetry',
    voice: 'ur-IN-GulNeural',
    text: 'السلام علیکم! آج ہم ایک خوبصورت کہانی اور شاعری سنیں گے جو دل کو چھو لے گی۔',
  },
];

const TONE_PRESETS = [
  { label: 'Natural', rate: -2, pitch: 0 },
  { label: 'Warm & Calm', rate: -6, pitch: 0 },
  { label: 'Energetic Promo', rate: 6, pitch: 1 },
  { label: 'Deep Documentary', rate: -8, pitch: -2 },
  { label: 'Fast Shorts', rate: 10, pitch: 0 },
];

const DESIGN_PROMPTS = [
  'Deep, warm cinematic Hindi male narrator with calm storytelling cadence',
  'Bright, energetic young Indian female commercial host for reels and promos',
  'Mature authoritative male documentary speaker with rich bass presence',
  'Warm, gentle Hindi female storyteller with soft soothing tone',
];

const ACCENT_OPTIONS = [
  'Hindi',
  'Indian English',
  'American',
  'British',
  'Urdu',
  'Australian',
];

export function App() {
  const [tab, setTab] = useState<'speech' | 'cloning' | 'design' | 'dialogue' | 'voices' | 'history'>('speech');
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [customVoices, setCustomVoices] = useState<CustomVoice[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(true);

  // Speech Studio state
  const [text, setText] = useState(SCRIPT_PRESETS[0].text);
  const [selectedVoice, setSelectedVoice] = useState('en-US-AndrewMultilingualNeural');
  const [rate, setRate] = useState(0);
  const [pitch, setPitch] = useState(0);
  const [volume, setVolume] = useState(0);
  const [fastStream, setFastStream] = useState(true);
  const [qualityTier, setQualityTier] = useState<QualityTier>('high');
  const [voiceStyle, setVoiceStyle] = useState<string>('Natural');
  const [latencyLabel, setLatencyLabel] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // App Download / Cloud / Google Auth Modal state
  const [showGetApp, setShowGetApp] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showModelModal, setShowModelModal] = useState(false);
  const [showVoicePicker, setShowVoicePicker] = useState(false);
  const [rightTab, setRightTab] = useState<'settings' | 'history'>('settings');
  const [serverUrl, setServerUrl] = useState<string>(getInitialServerUrl);
  const [standaloneMode, setStandaloneMode] = useState<boolean>(() => isNativeCapacitor() && !getInitialServerUrl());
  const [networkInfo, setNetworkInfo] = useState<NetworkInfo | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [authToken, setAuthToken] = useState<string>(getInitialAuthToken);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authMode, setAuthMode] = useState<'signup' | 'login'>('signup');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [otpChallengeId, setOtpChallengeId] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpDelivery, setOtpDelivery] = useState<'email' | 'local'>('local');
  const [otpHintCode, setOtpHintCode] = useState('');
  const [otpStatusMsg, setOtpStatusMsg] = useState('');
  const [modalAuthError, setModalAuthError] = useState<string | null>(null);
  const [googleConfigured, setGoogleConfigured] = useState<boolean>(false);
  const [authPolling, setAuthPolling] = useState<boolean>(false);
  const pollTimerRef = useRef<number | null>(null);

  // Voice Cloning state
  const [cloneName, setCloneName] = useState('My Custom Voice');
  const [cloneAccent, setCloneAccent] = useState('Hindi');
  const [cloneGender, setCloneGender] = useState('Auto');
  const [cloneNotes, setCloneNotes] = useState('');
  const [cloneFile, setCloneFile] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  // Voice Designing state
  const [designName, setDesignName] = useState('Hindi Cinema Narrator');
  const [designPrompt, setDesignPrompt] = useState(DESIGN_PROMPTS[0]);
  const [designGender, setDesignGender] = useState('Male');
  const [designAge, setDesignAge] = useState('Adult');
  const [designAccent, setDesignAccent] = useState('Hindi');
  const [designPitch, setDesignPitch] = useState(-4);
  const [designDepth, setDesignDepth] = useState(-4);
  const [designSpeed, setDesignSpeed] = useState(-5);
  const [designWarmth, setDesignWarmth] = useState(3);
  const [designCrispness, setDesignCrispness] = useState(2);
  const [designReverb, setDesignReverb] = useState(false);
  const [designSampleText, setDesignSampleText] = useState(
    'नमस्ते दोस्तों! आज हम एक बेहद खास कहानी की शुरुआत करने जा रहे हैं।'
  );

  // Voice Library filter state
  const [voiceSearch, setVoiceSearch] = useState('');
  const [localeFilter, setLocaleFilter] = useState('all');

  // Dialogue Studio state
  const [dialogueLines, setDialogueLines] = useState<DialogueLine[]>([
    {
      id: 'l1',
      speaker: 'Aarav (Host)',
      voice: 'preset_hi_aarav',
      text: 'नमस्ते अनन्या! आज के पॉडकास्ट में आपका स्वागत है।',
      rate: 0,
      pitch: 0,
    },
    {
      id: 'l2',
      speaker: 'Ananya (Guest)',
      voice: 'preset_hi_ananya',
      text: 'धन्यवाद आरव! आज हम एआई और आवाज़ की दुनिया पर बात करेंगे।',
      rate: 2,
      pitch: 0,
    },
  ]);

  // Audio player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [activeTrack, setActiveTrack] = useState<HistoryEntry | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const apiUrl = (path: string, overrideBase?: string) => {
    const base = (overrideBase ?? serverUrl).trim().replace(/\/+$/, '');
    return base ? `${base}${path}` : path;
  };

  const authHeaders = (extra?: Record<string, string>, tokenOverride?: string): Record<string, string> => {
    const tok = (tokenOverride ?? authToken).trim();
    return tok ? { ...extra, Authorization: `Bearer ${tok}` } : { ...extra };
  };

  const resolveAudioUrl = (audioUrl: string) => {
    if (audioUrl.startsWith('http') || audioUrl.startsWith('blob:') || audioUrl.startsWith('data:')) {
      return audioUrl;
    }
    const base = apiUrl(audioUrl);
    const tok = authToken.trim();
    if (!tok || base.includes('token=')) return base;
    return `${base}${base.includes('?') ? '&' : '?'}token=${encodeURIComponent(tok)}`;
  };

  const requireSignedIn = (): boolean => {
    if (authUser) return true;
    setAuthMode('signup');
    setShowAuthModal(true);
    setError('Please Sign Up or Log In before generating voice.');
    return false;
  };

  const shouldUseStandalone = (overrideUrl?: string) => {
    const activeUrl = (overrideUrl ?? serverUrl).trim();
    if (isNativeCapacitor() && !activeUrl) return true;
    return standaloneMode && !activeUrl;
  };

  const syncAuthStatus = async (overrideUrl?: string, tokenOverride?: string) => {
    const activeUrl = (overrideUrl ?? serverUrl).trim();
    if (isNativeCapacitor() && !activeUrl) {
      setGoogleConfigured(false);
      return;
    }
    try {
      const cfg = await fetch(apiUrl('/api/auth/config', activeUrl)).then((r) => r.json());
      setGoogleConfigured(Boolean(cfg.googleConfigured));
      const tok = (tokenOverride ?? authToken).trim();
      if (tok) {
        const meRes = await fetch(apiUrl('/api/auth/me', activeUrl), {
          headers: authHeaders(undefined, tok),
        });
        if (meRes.ok) {
          const me = await meRes.json();
          setAuthUser(me.user || null);
        } else {
          setAuthUser(null);
        }
      } else {
        setAuthUser(null);
      }
    } catch {
      // Cloud server unreachable right now
    }
  };

  const refreshData = async (overrideUrl?: string, tokenOverride?: string) => {
    const activeUrl = (overrideUrl ?? serverUrl).trim().replace(/\/+$/, '');
    const mkUrl = (p: string) => (activeUrl ? `${activeUrl}${p}` : p);

    if (shouldUseStandalone(overrideUrl)) {
      setStandaloneMode(true);
      const localU = getStandaloneSessionUser();
      if (localU) setAuthUser(localU);
      const [vData, hItems] = await Promise.all([getStandaloneVoices(), getStandaloneHistory()]);
      setVoices(vData.voices);
      setCustomVoices(vData.customVoices);
      setHistory(hItems);
      if (!activeTrack && hItems.length > 0) setActiveTrack(hItems[0]);
      return;
    }

    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 8000);
      const headers = authHeaders(undefined, tokenOverride);
      const [vData, hData] = await Promise.all([
        fetch(mkUrl('/api/voices'), { signal: controller.signal, headers }).then((r) => r.json()),
        fetch(mkUrl('/api/history'), { signal: controller.signal, headers }).then((r) => r.json()),
      ]);
      window.clearTimeout(timer);
      setStandaloneMode(false);
      if (vData.voices) setVoices(vData.voices);
      if (vData.customVoices) setCustomVoices(vData.customVoices);
      if (hData.items) {
        setHistory(hData.items);
        if (!activeTrack && hData.items.length > 0) setActiveTrack(hData.items[0]);
      }
      await syncAuthStatus(activeUrl, tokenOverride);
    } catch {
      // Seamless automatic switch to On-Device Standalone mode when server is unreachable
      setStandaloneMode(true);
      const localU = getStandaloneSessionUser();
      if (localU) setAuthUser(localU);
      const [vData, hItems] = await Promise.all([getStandaloneVoices(), getStandaloneHistory()]);
      setVoices(vData.voices);
      setCustomVoices(vData.customVoices);
      setHistory(hItems);
      if (!activeTrack && hItems.length > 0) setActiveTrack(hItems[0]);
      if (activeUrl) {
        throw new Error(`Cloud server ${activeUrl} unreachable — switched to On-Device Mode.`);
      }
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlTok = params.get('auth_token');
    let initialTok = authToken;
    if (urlTok) {
      initialTok = urlTok;
      setAuthToken(urlTok);
      localStorage.setItem(AUTH_TOKEN_KEY, urlTok);
      params.delete('auth_token');
      const clean = `${window.location.pathname}${params.toString() ? '?' + params.toString() : ''}`;
      window.history.replaceState({}, '', clean);
      setNotice('Signed in with Google!');
    }

    refreshData(undefined, initialTok)
      .catch(() => {})
      .finally(() => setLoadingVoices(false));

    if (!isNativeCapacitor() || serverUrl.trim()) {
      fetch(apiUrl('/api/network-info'))
        .then((r) => r.json())
        .then((info) => setNetworkInfo(info))
        .catch(() => {});
    }

    const capApp = (window as unknown as {
      Capacitor?: { Plugins?: { App?: { addListener?: (ev: string, fn: (d: { url?: string }) => void) => void } } };
    }).Capacitor?.Plugins?.App;
    capApp?.addListener?.('appUrlOpen', (data) => {
      if (!data?.url) return;
      try {
        const parsed = new URL(data.url);
        const tok = parsed.searchParams.get('token');
        if (tok) {
          setAuthToken(tok);
          localStorage.setItem(AUTH_TOKEN_KEY, tok);
          setAuthPolling(false);
          setShowAuthModal(false);
          refreshData(undefined, tok);
          setNotice('Signed in with Google!');
        }
      } catch {
        // ignore malformed deep links
      }
    });

    const onInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    return () => {
      window.removeEventListener('beforeinstallprompt', onInstallPrompt);
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const t = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [recording]);

  const currentVoiceObj = useMemo(
    () => voices.find((v) => v.id === selectedVoice) || voices[0],
    [voices, selectedVoice]
  );

  const locales = useMemo(() => {
    const set = new Set<string>();
    for (const v of voices) {
      if (v.kind === 'cloned' || v.kind === 'designed' || v.kind === 'hindi-studio') continue;
      const prefix = v.locale.split('-').slice(0, 2).join('-');
      if (prefix) set.add(prefix);
    }
    return ['all', 'hindi-all', 'custom', ...Array.from(set).sort()];
  }, [voices]);

  const filteredVoices = useMemo(() => {
    const q = voiceSearch.trim().toLowerCase();
    return voices.filter((v) => {
      if (localeFilter === 'custom' && v.kind !== 'cloned' && v.kind !== 'designed') return false;
      if (
        localeFilter === 'hindi-all' &&
        !v.locale.startsWith('hi') &&
        v.kind !== 'hindi-studio' &&
        !v.tagline.toLowerCase().includes('hindi')
      ) {
        return false;
      }
      if (
        localeFilter !== 'all' &&
        localeFilter !== 'custom' &&
        localeFilter !== 'hindi-all' &&
        !v.locale.startsWith(localeFilter)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.tagline.toLowerCase().includes(q) ||
        v.locale.toLowerCase().includes(q) ||
        v.id.toLowerCase().includes(q)
      );
    });
  }, [voices, voiceSearch, localeFilter]);

  const playUrl = (entry: HistoryEntry) => {
    setActiveTrack(entry);
    const el = audioRef.current;
    if (!el) return;
    el.src = resolveAudioUrl(entry.audioUrl);
    el.load();
    el.play().catch(() => {});
  };

  const generateBuffered = async (
    targetText: string,
    targetVoice: string,
    targetRate: number,
    targetPitch: number,
    targetVolume: number
  ) => {
    setGenerating(true);
    setError(null);
    try {
      if (standaloneMode || (isNativeCapacitor() && !serverUrl.trim())) {
        const created = await standaloneGenerate({
          text: targetText,
          voice: targetVoice,
          rate: targetRate,
          pitch: targetPitch,
          volume: targetVolume,
          quality: qualityTier,
        });
        if (created.latencyMs !== undefined) {
          setLatencyLabel(`⚡ On-Device in ${created.latencyMs} ms`);
        }
        setHistory((prev) => [created, ...prev.filter((i) => i.id !== created.id)]);
        playUrl(created);
        return;
      }

      const res = await fetch(apiUrl('/api/generate'), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          text: targetText,
          voice: targetVoice,
          rate: targetRate,
          pitch: targetPitch,
          volume: targetVolume,
          quality: qualityTier,
          style: voiceStyle,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || 'Speech generation failed');
      }
      const created = await res.json();
      if (created.latencyMs !== undefined) {
        setLatencyLabel(
          created.cached ? `⚡ Cached (${created.latencyMs} ms)` : `⚡ Ready in ${created.latencyMs} ms`
        );
      }
      setHistory((prev) => [created, ...prev.filter((i) => i.id !== created.id)]);
      playUrl(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate voice');
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerateSpeech = async () => {
    if (!requireSignedIn()) return;
    if (!text.trim()) return;
    setError(null);
    setNotice(null);

    const isDspProfile =
      currentVoiceObj?.kind === 'cloned' ||
      currentVoiceObj?.kind === 'designed' ||
      currentVoiceObj?.kind === 'hindi-studio';

    // Use buffered ElevenLabs-style DSP mastering when quality tier >= Medium, custom EQ/formant active, long script, or standalone device mode
    if (
      standaloneMode ||
      isNativeCapacitor() ||
      !fastStream ||
      qualityTier !== 'low' ||
      isDspProfile ||
      text.trim().length > 1800
    ) {
      await generateBuffered(text, selectedVoice, rate, pitch, volume);
      return;
    }

    const trackId = Math.random().toString(16).slice(2, 14);
    const t0 = performance.now();
    const params = new URLSearchParams({
      text: text.trim(),
      voice: selectedVoice,
      rate: String(rate),
      pitch: String(pitch),
      volume: String(volume),
      id: trackId,
      token: authToken.trim(),
    });
    const streamUrl = apiUrl(`/api/stream?${params.toString()}`);
    const downloadUrl = apiUrl(`/api/audio/voice_${trackId}.mp3`);
    const el = audioRef.current;

    if (!el) {
      await generateBuffered(text, selectedVoice, rate, pitch, volume);
      return;
    }

    setGenerating(true);
    setLatencyLabel('⚡ Streaming...');
    setActiveTrack({
      id: trackId,
      filename: `voice_${trackId}.mp3`,
      audioUrl: downloadUrl,
      text: text.trim(),
      voice: selectedVoice,
      voiceLabel: currentVoiceObj?.name || selectedVoice,
      rate,
      pitch,
      volume,
      mode: 'stream',
      createdAt: 'Just now',
      sizeBytes: 0,
    });

    const cleanupListeners = () => {
      el.removeEventListener('playing', onStart);
      el.removeEventListener('ended', onDone);
      el.removeEventListener('error', onStreamError);
    };

    const onStart = () => {
      const ms = Math.round(performance.now() - t0);
      setLatencyLabel(`⚡ Started in ${ms} ms`);
      setGenerating(false);
    };

    const onDone = () => {
      cleanupListeners();
      refreshData().catch(() => {});
    };

    const onStreamError = () => {
      cleanupListeners();
      // Automatic fallback to reliable buffered synthesis if stream failed
      generateBuffered(text, selectedVoice, rate, pitch, volume);
    };

    el.addEventListener('playing', onStart);
    el.addEventListener('ended', onDone);
    el.addEventListener('error', onStreamError);
    el.src = streamUrl;
    el.play().catch(() => {
      // Wait briefly for error or retry via buffered if blocked
    });
    window.setTimeout(() => {
      refreshData().catch(() => {});
    }, 2800);
  };

  const handlePreviewVoice = async (voice: VoiceInfo) => {
    if (!requireSignedIn()) return;
    setError(null);
    const isHindi =
      voice.locale.startsWith('hi') ||
      voice.kind === 'hindi-studio' ||
      voice.tagline.toLowerCase().includes('hindi');
    const isUrdu = voice.locale.startsWith('ur');
    const sampleText = isHindi
      ? `नमस्ते, मैं ${voice.name.split(' ')[0]} हूँ। आपकी कहानी और वीडियो के लिए बिल्कुल तैयार हूँ।`
      : isUrdu
        ? `السلام علیکم، میں ${voice.name.split(' ')[0]} ہوں۔`
        : `Hi! I'm ${voice.name}. I sound just like a real human speaker for your videos and projects.`;

    await generateBuffered(sampleText, voice.id, 0, 0, 0);
  };

  const startMicRecording = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      mr.onstop = () => {
        const mime = mr.mimeType || 'audio/webm';
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(recordedChunksRef.current, { type: mime });
        const file = new File([blob], `mic_sample_${Date.now()}.${ext}`, { type: mime });
        setCloneFile(file);
        stream.getTracks().forEach((t) => t.stop());
      };
      mediaRecorderRef.current = mr;
      setRecordSeconds(0);
      setRecording(true);
      mr.start();
    } catch {
      setError('Microphone permission denied or unavailable. You can upload an MP3/WAV file instead.');
    }
  };

  const stopMicRecording = () => {
    mediaRecorderRef.current?.stop();
    setRecording(false);
  };

  const handleCloneSubmit = async () => {
    if (!requireSignedIn()) return;
    if (!cloneFile || !cloneName.trim()) {
      setError('Please record or upload a voice sample and enter a voice name.');
      return;
    }
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      if (standaloneMode || (isNativeCapacitor() && !serverUrl.trim())) {
        const res = await standaloneCloneVoice({
          file: cloneFile,
          name: cloneName,
          accent: cloneAccent,
          gender: cloneGender,
          notes: cloneNotes,
          sampleText: `नमस्ते, यह ${cloneName.trim()} की क्लोन की गई आवाज़ है।`,
        });
        await refreshData();
        setSelectedVoice(res.voice.id);
        setCloneFile(null);
        playUrl(res.preview);
        setNotice(
          `Cloned "${res.voice.name}" on-device! Measured pitch: ${res.voice.analysis?.f0Hz} Hz (${res.voice.gender}). Selected in Studio.`
        );
        return;
      }

      const fd = new FormData();
      fd.append('name', cloneName.trim());
      fd.append('accent', cloneAccent);
      fd.append('genderOverride', cloneGender);
      fd.append('notes', cloneNotes);
      fd.append('sample', cloneFile);

      const res = await fetch(apiUrl('/api/clone-voice'), {
        method: 'POST',
        headers: authHeaders(),
        body: fd,
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || 'Voice cloning failed');
      }
      const cloned: CustomVoice = await res.json();
      await refreshData();
      setSelectedVoice(cloned.id);
      setCloneFile(null);
      setNotice(
        `Cloned "${cloned.name}"! Measured pitch: ${cloned.analysis?.f0Hz} Hz (${cloned.gender}). Selected in Studio.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clone voice');
    } finally {
      setGenerating(false);
    }
  };

  const handleDesignVoice = async (saveVoice: boolean) => {
    if (!requireSignedIn()) return;
    if (!designName.trim() || !designPrompt.trim()) {
      setError('Please enter a voice name and description prompt.');
      return;
    }
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      if (standaloneMode || (isNativeCapacitor() && !serverUrl.trim())) {
        const res = await standaloneDesignVoice({
          name: designName,
          prompt: designPrompt,
          gender: designGender,
          age: designAge,
          accent: designAccent,
          pitch: designPitch,
          depth: designDepth,
          speed: designSpeed,
          warmth: designWarmth,
          crispness: designCrispness,
          reverb: designReverb,
          sampleText: designSampleText,
          saveVoice,
        });
        playUrl(res.preview);
        if (saveVoice && res.voice) {
          await refreshData();
          setSelectedVoice(res.voice.id);
          setNotice(`Saved designed voice "${res.voice.name}" on-device!`);
        }
        return;
      }

      const res = await fetch(apiUrl('/api/design-voice'), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          name: designName,
          prompt: designPrompt,
          gender: designGender,
          age: designAge,
          accent: designAccent,
          pitch: designPitch,
          depth: designDepth,
          speed: designSpeed,
          warmth: designWarmth,
          crispness: designCrispness,
          reverb: designReverb,
          sampleText: designSampleText,
          saveVoice,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || 'Voice design failed');
      }
      const data = await res.json();
      playUrl({
        id: 'preview',
        filename: data.filename,
        audioUrl: data.audioUrl,
        text: designSampleText,
        voice: 'design',
        voiceLabel: `${designName} (Designed)`,
        rate: designSpeed,
        pitch: designPitch,
        volume: 0,
        mode: 'speech',
        createdAt: 'Just now',
        sizeBytes: 0,
      });
      if (saveVoice && data.savedVoice) {
        await refreshData();
        setSelectedVoice(data.savedVoice.id);
        setNotice(`Saved designed voice "${data.savedVoice.name}"!`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to design voice');
    } finally {
      setGenerating(false);
    }
  };

  const handleDeleteCustomVoice = async (id: string) => {
    if (standaloneMode || (isNativeCapacitor() && !serverUrl.trim())) {
      standaloneDeleteCustomVoice(id);
      await refreshData();
      return;
    }
    await fetch(apiUrl(`/api/custom-voices/${id}`), { method: 'DELETE', headers: authHeaders() });
    await refreshData();
  };

  const handleGenerateDialogue = async () => {
    if (!requireSignedIn()) return;
    const valid = dialogueLines.filter((l) => l.text.trim().length > 0);
    if (valid.length === 0) return;
    setGenerating(true);
    setError(null);
    try {
      if (standaloneMode || (isNativeCapacitor() && !serverUrl.trim())) {
        const created = await standaloneGenerateDialogue({
          title: 'Dialogue',
          lines: valid.map((l) => ({
            speaker: l.speaker,
            voice: l.voice,
            text: l.text,
            rate: l.rate,
            pitch: l.pitch,
          })),
        });
        if (created.latencyMs !== undefined) {
          setLatencyLabel(`⚡ On-Device Dialogue (${created.latencyMs} ms)`);
        }
        setHistory((prev) => [created, ...prev]);
        playUrl(created);
        return;
      }

      const res = await fetch(apiUrl('/api/generate-dialogue'), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          title: 'Dialogue',
          lines: valid.map((l) => ({
            speaker: l.speaker,
            voice: l.voice,
            text: l.text,
            rate: l.rate,
            pitch: l.pitch,
          })),
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || 'Dialogue generation failed');
      }
      const created = await res.json();
      if (created.latencyMs !== undefined) {
        setLatencyLabel(`⚡ Dialogue ready (${created.latencyMs} ms)`);
      }
      setHistory((prev) => [created, ...prev]);
      playUrl(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate dialogue');
    } finally {
      setGenerating(false);
    }
  };

  const handleDeleteHistory = async (id: string) => {
    if (standaloneMode || (isNativeCapacitor() && !serverUrl.trim())) {
      await standaloneDeleteHistory(id);
      setHistory((prev) => prev.filter((item) => item.id !== id));
      return;
    }
    await fetch(apiUrl(`/api/history/${id}`), { method: 'DELETE', headers: authHeaders() });
    setHistory((prev) => prev.filter((item) => item.id !== id));
  };

  const handleDownloadTrack = async (track: HistoryEntry) => {
    try {
      if (getNativePlugin()) {
        const saved = await saveAudioTrackToDevice(track);
        if (saved) {
          setNotice(`Saved MP3 to ${saved}`);
          return;
        }
      }
      const a = document.createElement('a');
      a.href = resolveAudioUrl(track.audioUrl);
      a.download = track.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed');
    }
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !activeTrack) return;
    if (isPlaying) {
      el.pause();
    } else {
      if (!el.src) el.src = resolveAudioUrl(activeTrack.audioUrl);
      el.play().catch(() => {});
    }
  };

  const formatTime = (sec: number) => {
    if (!Number.isFinite(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const voiceOptionLabel = (v: VoiceInfo) => {
    const tag =
      v.kind === 'cloned'
        ? '★ [Cloned] '
        : v.kind === 'designed'
          ? '★ [Designed] '
          : v.kind === 'hindi-studio'
            ? '★ [Hindi] '
            : v.featured
              ? '★ '
              : '';
    return `${tag}${v.name} (${v.locale} • ${v.gender})`;
  };

  const triggerPwaInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const res = await installPrompt.userChoice;
    if (res.outcome === 'accepted') setInstallPrompt(null);
  };

  const startGoogleSignIn = () => {
    setError(null);
    const activeUrl = serverUrl.trim();
    if (isNativeCapacitor() && !activeUrl) {
      setShowAuthModal(true);
      setError('Enter your Cloud Server URL first to use Google Sign-In across devices.');
      return;
    }
    if (!googleConfigured) {
      setShowAuthModal(true);
      return;
    }
    if (!isNativeCapacitor() && !activeUrl) {
      window.location.href = apiUrl('/api/auth/google/login?mode=web&return_to=/');
      return;
    }
    const challenge = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const loginUrl = apiUrl(`/api/auth/google/login?mode=app&challenge=${encodeURIComponent(challenge)}`);
    window.open(loginUrl, '_blank');
    setAuthPolling(true);
    if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    const started = Date.now();
    pollTimerRef.current = window.setInterval(async () => {
      if (Date.now() - started > 180000) {
        if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
        setAuthPolling(false);
        return;
      }
      try {
        const res = await fetch(apiUrl(`/api/auth/google/poll?challenge=${encodeURIComponent(challenge)}`));
        const data = await res.json();
        if (data.status === 'complete' && data.token) {
          if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
          setAuthPolling(false);
          setAuthToken(data.token);
          setAuthUser(data.user || null);
          localStorage.setItem(AUTH_TOKEN_KEY, data.token);
          setShowAuthModal(false);
          await refreshData(undefined, data.token);
          setNotice(`Signed in as ${data.user?.email || 'Google user'}!`);
        }
      } catch {
        // continue polling
      }
    }, 1500);
  };

  const resetOtpFlow = () => {
    setOtpChallengeId('');
    setOtpInput('');
    setOtpHintCode('');
    setOtpStatusMsg('');
    setModalAuthError(null);
  };

  const requestOtpStep = async () => {
    setError(null);
    setModalAuthError(null);
    setAuthSubmitting(true);
    try {
      if (standaloneMode || (isNativeCapacitor() && !serverUrl.trim())) {
        const res = await standaloneRequestOtp(authMode, authName, authEmail, authPassword);
        setOtpChallengeId(res.challengeId);
        setOtpDelivery('local');
        setOtpHintCode(res.devOtp);
        setOtpStatusMsg(res.message);
        setOtpInput('');
        return;
      }

      const res = await fetch(apiUrl('/api/auth/request-otp'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: authMode,
          name: authName,
          email: authEmail,
          password: authPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Could not send OTP');
      setOtpChallengeId(data.challengeId);
      setOtpDelivery(data.delivery === 'email' ? 'email' : 'local');
      setOtpHintCode(data.devOtp || '');
      setOtpStatusMsg(data.message || `6-digit OTP sent to ${authEmail}`);
      setOtpInput('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send OTP';
      setModalAuthError(msg);
      setError(msg);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLocalAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpChallengeId) {
      await requestOtpStep();
      return;
    }

    setError(null);
    setModalAuthError(null);
    setAuthSubmitting(true);
    try {
      if (standaloneMode || (isNativeCapacitor() && !serverUrl.trim())) {
        const u = await standaloneVerifyOtp(otpChallengeId, otpInput);
        setAuthUser(u);
        setShowAuthModal(false);
        setAuthPassword('');
        resetOtpFlow();
        setNotice(authMode === 'signup' ? `OTP verified! Welcome, ${u.name}` : `OTP verified! Welcome back, ${u.name}`);
        return;
      }

      const res = await fetch(apiUrl('/api/auth/verify-otp'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: otpChallengeId, otp: otpInput }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'OTP verification failed');
      setAuthToken(data.token);
      setAuthUser(data.user);
      localStorage.setItem(AUTH_TOKEN_KEY, data.token);
      setShowAuthModal(false);
      setAuthPassword('');
      resetOtpFlow();
      await refreshData(undefined, data.token);
      setNotice(authMode === 'signup' ? `OTP verified! Signed up as ${data.user.name}!` : `OTP verified! Welcome back, ${data.user.name}!`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OTP verification failed';
      setModalAuthError(msg);
      setError(msg);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleSignOut = () => {
    setAuthToken('');
    setAuthUser(null);
    localStorage.removeItem(AUTH_TOKEN_KEY);
    standaloneLogout();
    resetOtpFlow();
    setNotice('Signed out.');
    refreshData(undefined, '').catch(() => {});
  };

  const copyMobileUrl = () => {
    if (!networkInfo?.mobileUrl) return;
    navigator.clipboard.writeText(networkInfo.mobileUrl).then(() => {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    });
  };

  return (
    <div className="vs-shell">
      <audio
        ref={audioRef}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        onError={(e) => {
          setIsPlaying(false);
          if (e.currentTarget.currentSrc && !e.currentTarget.currentSrc.endsWith('/')) {
            setError('Audio playback could not start on this browser/device — tap Play or MP3 to listen.');
          }
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
      />

      {/* Mobile Header */}
      <header className="vs-mobile-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <div className="vs-logo-mark" style={{ width: 28, height: 28 }}>
            <AudioLines size={15} />
          </div>
          <strong style={{ fontSize: 14 }}>VocalPulse AI</strong>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            className={authUser ? 'vs-btn' : 'vs-btn vs-btn-primary'}
            style={{ padding: '6px 10px', fontSize: 12 }}
            onClick={() => {
              setAuthMode('signup');
              setShowAuthModal(true);
            }}
          >
            {authUser ? <User size={13} color="#34d399" /> : <LogIn size={13} />}
            {authUser ? authUser.name.split(' ')[0] : 'Sign Up'}
          </button>
          <button className="vs-btn" style={{ padding: '6px 10px', fontSize: 12 }} onClick={() => setShowGetApp(true)}>
            <Download size={13} /> App
          </button>
        </div>
      </header>

      {/* Desktop Sidebar (ElevenLabs Style) */}
      <aside className="vs-sidebar">
        <div className="vs-logo">
          <div className="vs-logo-mark">
            <AudioLines size={16} />
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: '-0.02em' }}>VocalPulse</div>
            <div style={{ fontSize: 10.5, color: '#8e8e98' }}>by Huzaib</div>
          </div>
        </div>

        <div className="vs-nav-section">Create</div>
        <button className={`vs-nav-btn ${tab === 'speech' ? 'active' : ''}`} onClick={() => setTab('speech')}>
          <Mic size={15} />
          <span>Text to Speech</span>
        </button>

        <button className={`vs-nav-btn ${tab === 'cloning' ? 'active' : ''}`} onClick={() => setTab('cloning')}>
          <CopyCheck size={15} />
          <span>Voice Cloning</span>
        </button>

        <button className={`vs-nav-btn ${tab === 'design' ? 'active' : ''}`} onClick={() => setTab('design')}>
          <Wand2 size={15} />
          <span>Voice Design</span>
        </button>

        <button className={`vs-nav-btn ${tab === 'dialogue' ? 'active' : ''}`} onClick={() => setTab('dialogue')}>
          <MessageSquareText size={15} />
          <span>Dialogue Studio</span>
        </button>

        <div className="vs-nav-section">Library</div>
        <button className={`vs-nav-btn ${tab === 'voices' ? 'active' : ''}`} onClick={() => setTab('voices')}>
          <Library size={15} />
          <span>Voices ({voices.length})</span>
        </button>

        <button className={`vs-nav-btn ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>
          <History size={15} />
          <span>History ({history.length})</span>
        </button>

        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
          {authUser ? (
            <button
              className="vs-picker-card"
              style={{ padding: '8px 10px' }}
              onClick={() => setShowAuthModal(true)}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
                <span className="vs-voice-orb" style={{ width: 24, height: 24, background: getVoiceOrbGradient(authUser.email) }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12.5, fontWeight: 600 }}>
                  {authUser.name}
                </span>
              </span>
              <ChevronRight size={14} color="#8e8e98" />
            </button>
          ) : (
            <button
              className="vs-btn vs-btn-primary"
              style={{ width: '100%' }}
              onClick={() => {
                setAuthMode('signup');
                setShowAuthModal(true);
              }}
            >
              <LogIn size={14} />
              <span>Sign up</span>
            </button>
          )}
          <button className="vs-btn" style={{ width: '100%', fontSize: 12 }} onClick={() => setShowGetApp(true)}>
            <Download size={14} />
            <span>Get App / Server</span>
          </button>
        </div>
      </aside>

      {/* ElevenLabs Top Workspace Bar */}
      <div className="vs-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <strong style={{ fontSize: 14.5, letterSpacing: '-0.01em' }}>
            {tab === 'speech'
              ? 'Text to Speech'
              : tab === 'cloning'
                ? 'Voice Cloning'
                : tab === 'design'
                  ? 'Voice Design'
                  : tab === 'dialogue'
                    ? 'Dialogue Studio'
                    : tab === 'voices'
                      ? 'Voice Library'
                      : 'History'}
          </strong>
          <span className="vs-chip" style={{ fontSize: 11 }}>
            <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: 999, background: '#22c55e', marginRight: 6 }} />
            {standaloneMode ? 'On-Device Local' : 'Local Studio'} • by Huzaib
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, color: '#8e8e98' }}>
            {TTS_MODEL_TIERS.find((t) => t.id === qualityTier)?.name}
          </span>
          {authUser ? (
            <button className="vs-btn" style={{ padding: '6px 12px', fontSize: 12.5 }} onClick={() => setShowAuthModal(true)}>
              <User size={13} color="#22c55e" />
              <span>{authUser.name}</span>
            </button>
          ) : (
            <>
              <button
                className="vs-btn"
                style={{ padding: '6px 13px', fontSize: 12.5 }}
                onClick={() => {
                  setAuthMode('login');
                  setShowAuthModal(true);
                }}
              >
                Log in
              </button>
              <button
                className="vs-btn vs-btn-primary"
                style={{ padding: '6px 14px', fontSize: 12.5 }}
                onClick={() => {
                  setAuthMode('signup');
                  setShowAuthModal(true);
                }}
              >
                Sign up
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Workspace */}
      <main className="vs-main">
        {error && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              background: 'rgba(239, 68, 68, 0.14)',
              border: '1px solid rgba(239, 68, 68, 0.4)',
              color: '#fca5a5',
              fontSize: 13,
            }}
          >
            {error}
          </div>
        )}

        {notice && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              background: 'rgba(16, 185, 129, 0.14)',
              border: '1px solid rgba(16, 185, 129, 0.4)',
              color: '#6ee7b7',
              fontSize: 13,
            }}
          >
            {notice}
          </div>
        )}

        {tab === 'speech' && (
          <div className="vs-studio-grid">
            {/* Left ElevenLabs Editor Canvas */}
            <div className="vs-editor-pane">
              <textarea
                className="vs-textarea"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Start typing here or paste any text you want to turn into lifelike speech (English, हिंदी, or اردو)..."
              />

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11.5, color: '#8e8e98', marginRight: 4 }}>Get started with</span>
                {SCRIPT_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    className="vs-chip"
                    onClick={() => {
                      setText(p.text);
                      if (voices.some((v) => v.id === p.voice)) {
                        setSelectedVoice(p.voice);
                      }
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                  paddingTop: 12,
                  borderTop: '1px solid var(--border)',
                }}
              >
                <span style={{ fontSize: 12, color: '#8e8e98' }}>
                  {text.length.toLocaleString()} / 8,000 characters
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="vs-chip"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      borderColor: fastStream ? '#ffffff' : undefined,
                      color: fastStream ? '#ffffff' : undefined,
                    }}
                    onClick={() => setFastStream((f) => !f)}
                    title="Stream audio chunks immediately"
                  >
                    <Zap size={12} />
                    {fastStream ? 'Turbo Stream ON' : 'Turbo Stream OFF'}
                  </button>
                  <button
                    className="vs-btn vs-btn-primary"
                    style={{ padding: '10px 22px', fontSize: 13.5 }}
                    disabled={generating || !text.trim()}
                    onClick={handleGenerateSpeech}
                  >
                    {generating ? <Loader2 size={15} className="spin" /> : !authUser ? <LogIn size={15} /> : <Sparkles size={15} />}
                    {generating ? 'Generating...' : !authUser ? 'Sign up to generate' : 'Generate speech'}
                  </button>
                </div>
              </div>
            </div>

            {/* Right ElevenLabs Settings / History Drawer */}
            <div className="vs-settings-pane">
              <div className="vs-seg-tabs">
                <button
                  type="button"
                  className={`vs-seg-tab ${rightTab === 'settings' ? 'active' : ''}`}
                  onClick={() => setRightTab('settings')}
                >
                  Settings
                </button>
                <button
                  type="button"
                  className={`vs-seg-tab ${rightTab === 'history' ? 'active' : ''}`}
                  onClick={() => setRightTab('history')}
                >
                  History ({history.length})
                </button>
              </div>

              {rightTab === 'settings' ? (
                <>
                  {/* Interactive Voice Orb Selector Card */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#b4b4be', marginBottom: 6 }}>Voice</div>
                    <button
                      type="button"
                      className="vs-picker-card"
                      onClick={() => setShowVoicePicker(true)}
                      disabled={loadingVoices}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <span
                          className="vs-voice-orb"
                          style={{ background: getVoiceOrbGradient(currentVoiceObj?.id || selectedVoice) }}
                        />
                        <span style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {currentVoiceObj ? currentVoiceObj.name : 'Loading voices...'}
                          </div>
                          <div style={{ fontSize: 11, color: '#8e8e98', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {currentVoiceObj ? `${currentVoiceObj.locale} • ${currentVoiceObj.gender}` : ''}
                          </div>
                        </span>
                      </span>
                      <ChevronRight size={16} color="#8e8e98" />
                    </button>
                  </div>

                  {/* Interactive ElevenLabs Model Selector Card */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#b4b4be', marginBottom: 6 }}>Model</div>
                    {(() => {
                      const activeModel = TTS_MODEL_TIERS.find((t) => t.id === qualityTier) || TTS_MODEL_TIERS[2];
                      return (
                        <button type="button" className="vs-picker-card" onClick={() => setShowModelModal(true)}>
                          <span style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <strong style={{ fontSize: 13.5 }}>{activeModel.name}</strong>
                            </div>
                            <div style={{ fontSize: 11, color: '#8e8e98', marginTop: 2 }}>
                              {activeModel.tier} • {activeModel.badge}
                            </div>
                          </span>
                          <ChevronRight size={16} color="#8e8e98" />
                        </button>
                      );
                    })()}
                  </div>

                  {/* Delivery Style Chips */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#b4b4be', marginBottom: 6 }}>Style</div>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      {TONE_PRESETS.map((tp) => {
                        const isStyleActive = voiceStyle === tp.label;
                        return (
                          <button
                            key={tp.label}
                            className="vs-chip"
                            style={{
                              borderColor: isStyleActive ? '#ffffff' : undefined,
                              color: isStyleActive ? '#ffffff' : undefined,
                              background: isStyleActive ? '#1b1b20' : undefined,
                            }}
                            onClick={() => {
                              setVoiceStyle(tp.label);
                              setRate(tp.rate);
                              setPitch(tp.pitch);
                            }}
                          >
                            {tp.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Speed / Pitch / Clarity Sliders */}
                  <div className="vs-slider-row">
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <span style={{ fontWeight: 600 }}>Speed</span>
                      <span style={{ color: '#b4b4be' }}>{rate >= 0 ? `+${rate}%` : `${rate}%`}</span>
                    </div>
                    <input type="range" min={-40} max={60} value={rate} onChange={(e) => setRate(Number(e.target.value))} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: '#6b6b76' }}>
                      <span>Slower</span>
                      <span>Faster</span>
                    </div>
                  </div>

                  <div className="vs-slider-row">
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <span style={{ fontWeight: 600 }}>Pitch / Stability</span>
                      <span style={{ color: '#b4b4be' }}>{pitch >= 0 ? `+${pitch}Hz` : `${pitch}Hz`}</span>
                    </div>
                    <input type="range" min={-25} max={25} value={pitch} onChange={(e) => setPitch(Number(e.target.value))} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: '#6b6b76' }}>
                      <span>Deeper</span>
                      <span>Brighter</span>
                    </div>
                  </div>

                  <div className="vs-slider-row">
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <span style={{ fontWeight: 600 }}>Loudness Boost</span>
                      <span style={{ color: '#b4b4be' }}>{volume >= 0 ? `+${volume}%` : `${volume}%`}</span>
                    </div>
                    <input type="range" min={-30} max={40} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 6 }}>
                    <button
                      type="button"
                      className="vs-chip"
                      style={{ border: 'none', background: 'transparent', padding: '4px 0', color: '#8e8e98' }}
                      onClick={() => {
                        setRate(0);
                        setPitch(0);
                        setVolume(0);
                      }}
                    >
                      <RotateCcw size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                      Reset values
                    </button>
                    {currentVoiceObj && (
                      <button
                        className="vs-btn"
                        style={{ padding: '7px 14px', fontSize: 12 }}
                        disabled={generating}
                        onClick={() => handlePreviewVoice(currentVoiceObj)}
                      >
                        <Volume2 size={14} />
                        Preview
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto' }}>
                  {history.length === 0 ? (
                    <div style={{ color: '#8e8e98', fontSize: 12.5, textAlign: 'center', padding: '28px 10px' }}>
                      No generated audio yet.
                    </div>
                  ) : (
                    history.slice(0, 20).map((item) => (
                      <div
                        key={item.id}
                        style={{
                          padding: '10px 11px',
                          borderRadius: 11,
                          border: '1px solid var(--border)',
                          background: 'var(--bg)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <strong style={{ fontSize: 12.5 }}>{item.voiceLabel}</strong>
                          <span style={{ fontSize: 10.5, color: '#8e8e98' }}>{item.createdAt}</span>
                        </div>
                        <div style={{ fontSize: 12, color: '#b4b4be', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {item.text}
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button className="vs-btn" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => playUrl(item)}>
                            <Play size={11} /> Play
                          </button>
                          <button className="vs-btn" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => handleDownloadTrack(item)}>
                            <Download size={11} /> MP3
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'cloning' && (
          <>
            <div>
              <h1 style={{ margin: 0, fontSize: 21, fontWeight: 800 }}>Instant Voice Cloning</h1>
              <div style={{ fontSize: 12.5, color: '#a1a1aa', marginTop: 2 }}>
                Record from your phone/laptop mic or upload audio to clone pitch, depth, and warmth into a custom voice profile
              </div>
            </div>

            <div className="vs-studio-grid">
              <div className="vs-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#a1a1aa', marginBottom: 6 }}>VOICE NAME</div>
                    <input className="vs-input" value={cloneName} onChange={(e) => setCloneName(e.target.value)} />
                  </div>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#a1a1aa', marginBottom: 6 }}>LANGUAGE / ACCENT</div>
                    <select className="vs-select" value={cloneAccent} onChange={(e) => setCloneAccent(e.target.value)}>
                      {ACCENT_OPTIONS.map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#a1a1aa', marginBottom: 6 }}>VOCAL REGISTER</div>
                    <select className="vs-select" value={cloneGender} onChange={(e) => setCloneGender(e.target.value)}>
                      <option value="Auto">Auto-Detect from Audio</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                    </select>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#a1a1aa', marginBottom: 6 }}>STYLE NOTES</div>
                    <input className="vs-input" value={cloneNotes} onChange={(e) => setCloneNotes(e.target.value)} placeholder="e.g. warm narrator" />
                  </div>
                </div>

                <div style={{ border: '1px dashed #3f3f46', borderRadius: 14, padding: 16, background: '#0c0c0f', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>1. Record or Upload Clean Voice Sample</div>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                    {!recording ? (
                      <button className="vs-btn" onClick={startMicRecording}>
                        <Mic size={15} color="#f87171" /> Record Mic
                      </button>
                    ) : (
                      <button className="vs-btn" style={{ borderColor: '#ef4444', color: '#fca5a5' }} onClick={stopMicRecording}>
                        <Square size={14} /> Stop ({recordSeconds}s)
                      </button>
                    )}

                    <label className="vs-btn" style={{ cursor: 'pointer' }}>
                      <Upload size={15} color="#38bdf8" /> Upload Audio
                      <input type="file" accept="audio/*" style={{ display: 'none' }} onChange={(e) => setCloneFile(e.target.files?.[0] || null)} />
                    </label>

                    {cloneFile && (
                      <span style={{ fontSize: 12, color: '#34d399', fontWeight: 600 }}>
                        {cloneFile.name} ({Math.round(cloneFile.size / 1024)} KB)
                      </span>
                    )}
                  </div>
                </div>

                <button className="vs-btn vs-btn-primary" style={{ padding: '12px 18px', fontSize: 14 }} disabled={generating || !cloneFile} onClick={handleCloneSubmit}>
                  {generating ? <Loader2 size={16} /> : <CopyCheck size={16} />}
                  {generating ? 'Analyzing Voice...' : 'Clone & Save Voice'}
                </button>
              </div>

              <div className="vs-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 800 }}>My Cloned & Designed Voices</div>
                {customVoices.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: '#71717a' }}>No custom voices saved yet.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto', maxHeight: 340 }}>
                    {customVoices.map((cv) => (
                      <div key={cv.id} className="vs-card" style={{ padding: 12, background: '#18181b' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: 13.5 }}>{cv.name}</strong>
                          <span className="vs-chip">{cv.kind}</span>
                        </div>
                        <div style={{ fontSize: 11.5, color: '#a1a1aa', margin: '4px 0 8px' }}>{cv.tagline}</div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            className="vs-btn vs-btn-primary"
                            style={{ flex: 1, padding: '6px 10px', fontSize: 12 }}
                            onClick={() => {
                              setSelectedVoice(cv.id);
                              setTab('speech');
                            }}
                          >
                            Use in Studio
                          </button>
                          <button className="vs-btn" style={{ padding: '6px 9px', color: '#f87171' }} onClick={() => handleDeleteCustomVoice(cv.id)}>
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {tab === 'design' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h1 style={{ margin: 0, fontSize: 21, fontWeight: 800 }}>AI Voice Designer</h1>
                <div style={{ fontSize: 12.5, color: '#a1a1aa', marginTop: 2 }}>
                  Design custom Hindi or English voices from a prompt + vocal sculpting sliders
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {DESIGN_PROMPTS.map((dp, i) => (
                  <button key={i} className="vs-chip" onClick={() => setDesignPrompt(dp)}>
                    Prompt {i + 1}
                  </button>
                ))}
              </div>
            </div>

            <div className="vs-studio-grid">
              <div className="vs-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#a1a1aa', marginBottom: 6 }}>CUSTOM VOICE NAME</div>
                  <input className="vs-input" value={designName} onChange={(e) => setDesignName(e.target.value)} />
                </div>

                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#a1a1aa', marginBottom: 6 }}>VOICE DESCRIPTION PROMPT</div>
                  <textarea className="vs-input" rows={3} value={designPrompt} onChange={(e) => setDesignPrompt(e.target.value)} />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 11.5, color: '#a1a1aa', marginBottom: 5 }}>GENDER</div>
                    <select className="vs-select" value={designGender} onChange={(e) => setDesignGender(e.target.value)}>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                    </select>
                  </div>
                  <div>
                    <div style={{ fontSize: 11.5, color: '#a1a1aa', marginBottom: 5 }}>AGE</div>
                    <select className="vs-select" value={designAge} onChange={(e) => setDesignAge(e.target.value)}>
                      <option value="Young">Young</option>
                      <option value="Adult">Adult</option>
                      <option value="Mature">Mature</option>
                    </select>
                  </div>
                  <div>
                    <div style={{ fontSize: 11.5, color: '#a1a1aa', marginBottom: 5 }}>LANGUAGE</div>
                    <select className="vs-select" value={designAccent} onChange={(e) => setDesignAccent(e.target.value)}>
                      {ACCENT_OPTIONS.map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#a1a1aa', marginBottom: 6 }}>PREVIEW LINE</div>
                  <textarea className="vs-input" rows={2} value={designSampleText} onChange={(e) => setDesignSampleText(e.target.value)} />
                </div>

                <div style={{ display: 'flex', gap: 10 }}>
                  <button className="vs-btn" style={{ flex: 1, padding: '11px 14px' }} disabled={generating} onClick={() => handleDesignVoice(false)}>
                    <Play size={15} /> Preview
                  </button>
                  <button className="vs-btn vs-btn-primary" style={{ flex: 1, padding: '11px 14px' }} disabled={generating} onClick={() => handleDesignVoice(true)}>
                    {generating ? <Loader2 size={15} /> : <Wand2 size={15} />} Save Voice
                  </button>
                </div>
              </div>

              <div className="vs-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ fontSize: 13, fontWeight: 800 }}>Vocal Tract & Studio Sculpting</div>

                <div className="vs-slider-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                    <span>Pitch Shift</span>
                    <span style={{ color: '#38bdf8', fontWeight: 700 }}>{designPitch}Hz</span>
                  </div>
                  <input type="range" min={-20} max={20} value={designPitch} onChange={(e) => setDesignPitch(Number(e.target.value))} />
                </div>

                <div className="vs-slider-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                    <span>Formant Depth</span>
                    <span style={{ color: '#38bdf8', fontWeight: 700 }}>{designDepth}%</span>
                  </div>
                  <input type="range" min={-12} max={12} value={designDepth} onChange={(e) => setDesignDepth(Number(e.target.value))} />
                </div>

                <div className="vs-slider-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                    <span>Speaking Pace</span>
                    <span style={{ color: '#38bdf8', fontWeight: 700 }}>{designSpeed}%</span>
                  </div>
                  <input type="range" min={-35} max={45} value={designSpeed} onChange={(e) => setDesignSpeed(Number(e.target.value))} />
                </div>

                <div className="vs-slider-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                    <span>Bass Warmth</span>
                    <span style={{ color: '#38bdf8', fontWeight: 700 }}>{designWarmth}</span>
                  </div>
                  <input type="range" min={-6} max={8} value={designWarmth} onChange={(e) => setDesignWarmth(Number(e.target.value))} />
                </div>

                <div className="vs-slider-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                    <span>Presence / Crispness</span>
                    <span style={{ color: '#38bdf8', fontWeight: 700 }}>{designCrispness}</span>
                  </div>
                  <input type="range" min={-6} max={8} value={designCrispness} onChange={(e) => setDesignCrispness(Number(e.target.value))} />
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={designReverb} onChange={(e) => setDesignReverb(e.target.checked)} />
                  <span>Subtle Cinema Room Reverb</span>
                </label>
              </div>
            </div>
          </>
        )}

        {tab === 'dialogue' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h1 style={{ margin: 0, fontSize: 21, fontWeight: 800 }}>Multi-Speaker Dialogue</h1>
                <div style={{ fontSize: 12.5, color: '#a1a1aa', marginTop: 2 }}>
                  Mix Hindi, English, Cloned & Designed voices in one MP3
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className="vs-btn"
                  onClick={() =>
                    setDialogueLines((prev) => [
                      ...prev,
                      {
                        id: String(Date.now()),
                        speaker: `Speaker ${prev.length + 1}`,
                        voice: voices[prev.length % Math.max(voices.length, 1)]?.id || 'hi-IN-SwaraNeural',
                        text: '',
                        rate: 0,
                        pitch: 0,
                      },
                    ])
                  }
                >
                  <Plus size={15} /> Add Line
                </button>
                <button className="vs-btn vs-btn-primary" disabled={generating} onClick={handleGenerateDialogue}>
                  {generating ? <Loader2 size={15} /> : <Sparkles size={15} />}
                  Generate MP3
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {dialogueLines.map((line, idx) => (
                <div key={line.id} className="vs-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <input
                      className="vs-input"
                      style={{ width: 160 }}
                      value={line.speaker}
                      onChange={(e) =>
                        setDialogueLines((prev) => prev.map((l, i) => (i === idx ? { ...l, speaker: e.target.value } : l)))
                      }
                    />
                    <select
                      className="vs-select"
                      style={{ flex: 1, minWidth: 200 }}
                      value={line.voice}
                      onChange={(e) =>
                        setDialogueLines((prev) => prev.map((l, i) => (i === idx ? { ...l, voice: e.target.value } : l)))
                      }
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>{voiceOptionLabel(v)}</option>
                      ))}
                    </select>
                    {dialogueLines.length > 1 && (
                      <button className="vs-btn" style={{ color: '#f87171' }} onClick={() => setDialogueLines((prev) => prev.filter((_, i) => i !== idx))}>
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                  <textarea
                    className="vs-input"
                    rows={2}
                    value={line.text}
                    placeholder="Enter dialogue line..."
                    onChange={(e) =>
                      setDialogueLines((prev) => prev.map((l, i) => (i === idx ? { ...l, text: e.target.value } : l)))
                    }
                  />
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'voices' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h1 style={{ margin: 0, fontSize: 21, fontWeight: 800 }}>Voice Library</h1>
                <div style={{ fontSize: 12.5, color: '#a1a1aa', marginTop: 2 }}>
                  Includes 10+ studio Hindi voices, Indian English, Urdu & 300+ global voices
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="vs-input"
                  style={{ width: 190 }}
                  placeholder="Search Hindi, Kabir, Swara..."
                  value={voiceSearch}
                  onChange={(e) => setVoiceSearch(e.target.value)}
                />
                <select className="vs-select" style={{ width: 175 }} value={localeFilter} onChange={(e) => setLocaleFilter(e.target.value)}>
                  {locales.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc === 'all'
                        ? 'All Languages'
                        : loc === 'hindi-all'
                          ? '★ All Hindi & Hinglish'
                          : loc === 'custom'
                            ? '★ My Cloned & Designed'
                            : loc}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="vs-voice-grid">
              {filteredVoices.slice(0, 80).map((v) => (
                <div key={v.id} className="vs-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <div style={{ fontWeight: 800, fontSize: 14.5 }}>
                      {v.featured ? '★ ' : ''}
                      {v.name}
                    </div>
                    <span className="vs-chip">
                      {v.kind === 'cloned'
                        ? 'Cloned'
                        : v.kind === 'designed'
                          ? 'Designed'
                          : v.kind === 'hindi-studio'
                            ? 'Hindi'
                            : v.locale}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: '#a1a1aa', flex: 1 }}>{v.tagline}</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="vs-btn" style={{ flex: 1 }} disabled={generating} onClick={() => handlePreviewVoice(v)}>
                      <Play size={13} /> Sample
                    </button>
                    <button
                      className="vs-btn vs-btn-primary"
                      style={{ flex: 1 }}
                      onClick={() => {
                        setSelectedVoice(v.id);
                        setTab('speech');
                      }}
                    >
                      Use Voice
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'history' && (
          <>
            <div>
              <h1 style={{ margin: 0, fontSize: 21, fontWeight: 800 }}>Generated Voice History</h1>
              <div style={{ fontSize: 12.5, color: '#a1a1aa', marginTop: 2 }}>
                Click MP3 to download to your phone or laptop ({networkInfo?.outputsDir || 'voice-studio/outputs/'})
              </div>
            </div>

            {history.length === 0 ? (
              <div className="vs-card" style={{ color: '#a1a1aa', textAlign: 'center', padding: 36 }}>
                No voiceovers generated yet.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {history.map((item) => (
                  <div key={item.id} className="vs-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 14 }}>{item.voiceLabel}</strong>
                        <span className="vs-chip">{item.mode}</span>
                        <span style={{ fontSize: 11, color: '#71717a' }}>{item.createdAt}</span>
                      </div>
                      <div style={{ fontSize: 13, color: '#d4d4d8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.text}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                      <button className="vs-btn" onClick={() => playUrl(item)}>
                        <Play size={14} /> Play
                      </button>
                      <button className="vs-btn" onClick={() => handleDownloadTrack(item)}>
                        <Download size={14} /> MP3
                      </button>
                      <button className="vs-btn" style={{ color: '#f87171' }} onClick={() => handleDeleteHistory(item.id)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {/* Sticky ElevenLabs Bottom Audio Player */}
      <footer className="vs-player">
        <button
          className="vs-btn vs-btn-primary"
          style={{ width: 38, height: 38, borderRadius: 999, padding: 0, flexShrink: 0 }}
          disabled={!activeTrack}
          onClick={togglePlay}
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? <Pause size={15} /> : <Play size={15} />}
        </button>

        {activeTrack && (
          <span
            className="vs-voice-orb"
            style={{ width: 28, height: 28, background: getVoiceOrbGradient(activeTrack.voice) }}
          />
        )}

        <div style={{ minWidth: 110, flex: 1, overflow: 'hidden' }}>
          <div style={{ fontWeight: 600, fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>{activeTrack ? activeTrack.voiceLabel : 'No audio selected'}</span>
            {latencyLabel && <span style={{ fontSize: 11, color: '#8e8e98' }}>{latencyLabel}</span>}
          </div>
          <div style={{ fontSize: 11, color: '#8e8e98', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {activeTrack ? activeTrack.text : 'Generate speech to listen & download MP3'}
          </div>
        </div>

        <div className="vs-player-time-wrap" style={{ flex: 1.5, display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="vs-chip"
            style={{ padding: '4px 7px', border: 'none', background: 'transparent' }}
            disabled={!activeTrack}
            onClick={() => {
              if (audioRef.current) audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 5);
            }}
            title="Back 5s"
          >
            <RotateCcw size={13} />
          </button>
          <span style={{ fontSize: 11.5, color: '#8e8e98', minWidth: 34 }}>{formatTime(currentTime)}</span>
          <input
            type="range"
            min={0}
            max={duration || 1}
            step={0.1}
            value={currentTime}
            onChange={(e) => {
              const t = Number(e.target.value);
              setCurrentTime(t);
              if (audioRef.current) audioRef.current.currentTime = t;
            }}
            style={{ flex: 1, accentColor: '#ffffff' }}
          />
          <span style={{ fontSize: 11.5, color: '#8e8e98', minWidth: 34 }}>{formatTime(duration)}</span>
          <button
            type="button"
            className="vs-chip"
            style={{ padding: '4px 7px', border: 'none', background: 'transparent' }}
            disabled={!activeTrack}
            onClick={() => {
              if (audioRef.current) audioRef.current.currentTime = Math.min(duration || 0, audioRef.current.currentTime + 5);
            }}
            title="Forward 5s"
          >
            <RotateCw size={13} />
          </button>
        </div>

        <div className="vs-wave-bars" aria-hidden="true">
          {[10, 16, 22, 13, 20, 24, 14, 19, 11, 17].map((h, i) => (
            <span
              key={i}
              className="vs-wave-bar"
              style={{
                height: isPlaying ? `${((h + Math.round(currentTime * 15 + i * 7)) % 18) + 6}px` : `${Math.round(h * 0.45)}px`,
                opacity: isPlaying ? 0.95 : 0.35,
              }}
            />
          ))}
        </div>

        {activeTrack && (
          <button className="vs-btn" onClick={() => handleDownloadTrack(activeTrack)} style={{ flexShrink: 0, padding: '7px 14px' }}>
            <Download size={13} />
            <span>MP3</span>
          </button>
        )}
      </footer>

      {/* Mobile Bottom Nav */}
      <nav className="vs-mobile-nav" aria-label="Mobile Navigation">
        <button className={`vs-mobile-nav-btn ${tab === 'speech' ? 'active' : ''}`} onClick={() => setTab('speech')}>
          <Mic size={16} />
          <span>Speech</span>
        </button>
        <button className={`vs-mobile-nav-btn ${tab === 'cloning' ? 'active' : ''}`} onClick={() => setTab('cloning')}>
          <CopyCheck size={16} />
          <span>Clone</span>
        </button>
        <button className={`vs-mobile-nav-btn ${tab === 'design' ? 'active' : ''}`} onClick={() => setTab('design')}>
          <Wand2 size={16} />
          <span>Design</span>
        </button>
        <button className={`vs-mobile-nav-btn ${tab === 'dialogue' ? 'active' : ''}`} onClick={() => setTab('dialogue')}>
          <MessageSquareText size={16} />
          <span>Dialogue</span>
        </button>
        <button className={`vs-mobile-nav-btn ${tab === 'voices' ? 'active' : ''}`} onClick={() => setTab('voices')}>
          <Library size={16} />
          <span>Voices</span>
        </button>
        <button className={`vs-mobile-nav-btn ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>
          <History size={16} />
          <span>History</span>
        </button>
      </nav>

      {/* ElevenLabs-style Voice Picker Modal */}
      {showVoicePicker && (
        <div className="vs-modal-backdrop" onClick={() => setShowVoicePicker(false)}>
          <div className="vs-modal" style={{ width: 'min(620px, 100%)' }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Select a Voice">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Select a voice</h2>
              <button className="vs-btn" style={{ padding: '6px 9px' }} onClick={() => setShowVoicePicker(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>

            <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <Search size={14} color="#8e8e98" style={{ position: 'absolute', left: 11, top: 11 }} />
                <input
                  className="vs-input"
                  style={{ paddingLeft: 32 }}
                  placeholder="Search Hindi, Kabir, Swara, Andrew, Cloned..."
                  value={voiceSearch}
                  onChange={(e) => setVoiceSearch(e.target.value)}
                />
              </div>
              <select className="vs-select" style={{ width: 150 }} value={localeFilter} onChange={(e) => setLocaleFilter(e.target.value)}>
                {locales.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc === 'all' ? 'All Languages' : loc === 'hindi-all' ? 'Hindi & Hinglish' : loc === 'custom' ? 'Cloned / Designed' : loc}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '56vh', overflowY: 'auto' }}>
              {filteredVoices.slice(0, 80).map((v) => {
                const isSel = v.id === selectedVoice;
                return (
                  <div
                    key={v.id}
                    className="vs-picker-card"
                    style={{ borderColor: isSel ? '#ffffff' : undefined }}
                    onClick={() => {
                      setSelectedVoice(v.id);
                      setShowVoicePicker(false);
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                      <span className="vs-voice-orb" style={{ background: getVoiceOrbGradient(v.id) }} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span>{v.name}</span>
                          {v.kind === 'hindi-studio' && <span className="vs-chip" style={{ padding: '1px 7px', fontSize: 10 }}>Hindi</span>}
                          {(v.kind === 'cloned' || v.kind === 'designed') && <span className="vs-chip" style={{ padding: '1px 7px', fontSize: 10 }}>Custom</span>}
                        </div>
                        <div style={{ fontSize: 11.5, color: '#8e8e98', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {v.tagline}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="vs-btn"
                      style={{ padding: '5px 10px', fontSize: 11.5 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePreviewVoice(v);
                      }}
                    >
                      <Play size={11} /> Sample
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ElevenLabs-style Model Picker Modal */}
      {showModelModal && (
        <div className="vs-modal-backdrop" onClick={() => setShowModelModal(false)}>
          <div className="vs-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Select Speech Model">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Sparkles size={19} color="#38bdf8" />
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Select Voice Model (Low → Ultra High)</h2>
              </div>
              <button className="vs-btn" style={{ padding: '6px 9px' }} onClick={() => setShowModelModal(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {TTS_MODEL_TIERS.map((tier) => {
                const active = qualityTier === tier.id;
                return (
                  <button
                    key={tier.id}
                    type="button"
                    className={`vs-tier-card ${active ? 'active' : ''}`}
                    style={{ padding: 14, gap: 6 }}
                    onClick={() => {
                      setQualityTier(tier.id);
                      setShowModelModal(false);
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 8 }}>
                      <strong style={{ fontSize: 14.5 }}>{tier.name}</strong>
                      <span
                        className="vs-chip"
                        style={{
                          fontSize: 10.5,
                          borderColor: active ? '#38bdf8' : undefined,
                          color: active ? '#38bdf8' : '#cbd5e1',
                        }}
                      >
                        {tier.tier} • {tier.badge}
                      </span>
                    </div>
                    <div style={{ fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.45 }}>{tier.desc}</div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                      <span className="vs-chip" style={{ fontSize: 10.5 }}>{tier.languages}</span>
                      {tier.bestFor.map((tag) => (
                        <span key={tag} className="vs-chip" style={{ fontSize: 10.5, color: '#94a3b8' }}>
                          {tag}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Sign Up / Log In & Account Modal */}
      {showAuthModal && (
        <div className="vs-modal-backdrop" onClick={() => setShowAuthModal(false)}>
          <div className="vs-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Sign Up and Account">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <User size={19} color="#38bdf8" />
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                  {authUser ? 'Your VocalPulse Account' : authMode === 'signup' ? 'Create Your Account' : 'Log In to VocalPulse AI'}
                </h2>
              </div>
              <button className="vs-btn" style={{ padding: '6px 9px' }} onClick={() => setShowAuthModal(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>

            {authUser ? (
              <div className="vs-card" style={{ background: 'rgba(24,27,38,0.9)', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  {authUser.picture ? (
                    <img src={authUser.picture} alt="" style={{ width: 42, height: 42, borderRadius: 999 }} />
                  ) : (
                    <div className="vs-logo-mark" style={{ width: 42, height: 42 }}>
                      <User size={18} />
                    </div>
                  )}
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 15 }}>{authUser.name}</div>
                    <div style={{ fontSize: 12.5, color: '#94a3b8' }}>{authUser.email}</div>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: '#34d399' }}>
                  Signed in locally — your cloned voices & generated MP3 history are linked to this profile.
                </div>
                <button className="vs-btn" onClick={handleSignOut} style={{ color: '#f87171', alignSelf: 'flex-start' }}>
                  <LogOut size={14} /> Sign Out
                </button>
              </div>
            ) : (
              <div className="vs-card" style={{ background: 'rgba(24,27,38,0.9)', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <button
                    type="button"
                    className={`vs-btn ${authMode === 'signup' ? 'vs-btn-primary' : ''}`}
                    onClick={() => {
                      setAuthMode('signup');
                      resetOtpFlow();
                    }}
                  >
                    Sign Up
                  </button>
                  <button
                    type="button"
                    className={`vs-btn ${authMode === 'login' ? 'vs-btn-primary' : ''}`}
                    onClick={() => {
                      setAuthMode('login');
                      resetOtpFlow();
                    }}
                  >
                    Log In
                  </button>
                </div>

                {modalAuthError && (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: 'rgba(239, 68, 68, 0.14)',
                      border: '1px solid rgba(239, 68, 68, 0.4)',
                      color: '#fca5a5',
                      fontSize: 12,
                    }}
                  >
                    {modalAuthError}
                  </div>
                )}

                <form onSubmit={handleLocalAuthSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {!otpChallengeId ? (
                    <>
                      {authMode === 'signup' && (
                        <input
                          className="vs-input"
                          placeholder="Full Name"
                          value={authName}
                          onChange={(e) => setAuthName(e.target.value)}
                          required
                        />
                      )}
                      <input
                        className="vs-input"
                        type="email"
                        placeholder="Email Address (e.g. name@gmail.com)"
                        value={authEmail}
                        onChange={(e) => setAuthEmail(e.target.value)}
                        required
                      />
                      <input
                        className="vs-input"
                        type="password"
                        placeholder="Password (min 4 characters)"
                        value={authPassword}
                        onChange={(e) => setAuthPassword(e.target.value)}
                        minLength={4}
                        required
                      />
                      <button type="submit" className="vs-btn vs-btn-primary" disabled={authSubmitting}>
                        {authSubmitting ? <Loader2 size={15} className="spin" /> : <LogIn size={15} />}
                        {authMode === 'signup' ? 'Send OTP & Sign Up' : 'Send OTP & Log In'}
                      </button>
                    </>
                  ) : (
                    <>
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 10,
                          background: 'rgba(16, 185, 129, 0.12)',
                          border: '1px solid rgba(16, 185, 129, 0.35)',
                          fontSize: 12.5,
                          color: '#6ee7b7',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                        }}
                      >
                        <strong>{otpStatusMsg || `OTP sent to ${authEmail}`}</strong>
                        {otpDelivery === 'local' && otpHintCode ? (
                          <span>
                            Your 6-digit OTP code:{' '}
                            <strong style={{ color: '#ffffff', letterSpacing: '0.18em', fontSize: 15 }}>
                              {otpHintCode}
                            </strong>
                          </span>
                        ) : (
                          <span>Check your email inbox (or spam) and enter the 6-digit code below.</span>
                        )}
                      </div>
                      <input
                        className="vs-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="Enter 6-digit OTP"
                        style={{ textAlign: 'center', fontSize: 18, letterSpacing: '0.28em', fontWeight: 700 }}
                        value={otpInput}
                        onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        required
                      />
                      <button type="submit" className="vs-btn vs-btn-primary" disabled={authSubmitting || otpInput.length < 4}>
                        {authSubmitting ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
                        {authMode === 'signup' ? 'Verify OTP & Create Account' : 'Verify OTP & Log In'}
                      </button>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <button type="button" className="vs-btn" style={{ flex: 1, fontSize: 12 }} disabled={authSubmitting} onClick={requestOtpStep}>
                          Resend OTP
                        </button>
                        <button type="button" className="vs-btn" style={{ flex: 1, fontSize: 12 }} onClick={resetOtpFlow}>
                          Change Email
                        </button>
                      </div>
                    </>
                  )}
                </form>

                {googleConfigured && (
                  <>
                    <div style={{ textAlign: 'center', fontSize: 11.5, color: '#94a3b8' }}>or</div>
                    <button className="vs-btn" disabled={authPolling} onClick={startGoogleSignIn}>
                      {authPolling ? <Loader2 size={15} className="spin" /> : <LogIn size={15} color="#38bdf8" />}
                      {authPolling ? 'Waiting for Google Sign-In...' : 'Continue with Google'}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Install / Download App Modal for Laptop & Mobile */}
      {showGetApp && (
        <div className="vs-modal-backdrop" onClick={() => setShowGetApp(false)}>
          <div className="vs-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Download and Install VocalPulse AI">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Download size={19} color="#38bdf8" />
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Get VocalPulse AI (Mobile & Laptop)</h2>
              </div>
              <button className="vs-btn" style={{ padding: '6px 9px' }} onClick={() => setShowGetApp(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* 1. Laptop Install / Download ZIP */}
              <div className="vs-card" style={{ background: '#18181b', padding: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 14, marginBottom: 6 }}>
                  <Laptop size={16} color="#38bdf8" />
                  <span>Laptop / Windows Desktop App</span>
                </div>
                <div style={{ fontSize: 12.5, color: '#d4d4d8', lineHeight: 1.55, marginBottom: 10 }}>
                  • <strong>Install directly as a Desktop App:</strong> Click the Install icon in Chrome/Edge's address bar (or button below).
                  <br />• <strong>Portable App Download:</strong> Download the ZIP and double-click <code>Launch-VocalPulse.bat</code>.
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {installPrompt && (
                    <button className="vs-btn vs-btn-primary" onClick={triggerPwaInstall}>
                      <Download size={14} /> Install Desktop App
                    </button>
                  )}
                  <a
                    className="vs-btn vs-btn-primary"
                    href="https://github.com/huzaib0/vocalpulse-ai/releases/download/v1.0.0/VocalPulseAI.exe"
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: 'none' }}
                  >
                    <Download size={14} /> Download Windows (.exe)
                  </a>
                  {!isNativeCapacitor() && !standaloneMode && (
                    <a className="vs-btn" href={apiUrl('/api/download-app')} download="VocalPulse-AI-App.zip" style={{ textDecoration: 'none' }}>
                      <Download size={14} /> Portable ZIP
                    </a>
                  )}
                </div>
              </div>

              {/* 2. Mobile Install */}
              <div className="vs-card" style={{ background: '#18181b', padding: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 14, marginBottom: 6 }}>
                  <Smartphone size={16} color="#34d399" />
                  <span>Mobile App (Android APK & iPhone PWA)</span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                  <a
                    className="vs-btn vs-btn-primary"
                    href="https://github.com/huzaib0/vocalpulse-ai/releases/download/v1.0.0/VocalPulseAI.apk"
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: 'none' }}
                  >
                    <Download size={14} /> Download Android APK (.apk)
                  </a>
                </div>
                {!isNativeCapacitor() && (
                  <>
                    <div style={{ fontSize: 12.5, color: '#d4d4d8', lineHeight: 1.55, marginBottom: 10 }}>
                      Connect your phone to the same Wi-Fi (or phone hotspot) as your laptop, open this Wi-Fi URL in Chrome/Safari, and tap <strong>Add to Home Screen / Install App</strong>:
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                      <input className="vs-input" readOnly value={networkInfo?.mobileUrl || 'http://127.0.0.1:8010'} />
                      <button className="vs-btn" onClick={copyMobileUrl}>
                        {copiedUrl ? <Check size={14} color="#34d399" /> : <Copy size={14} />}
                        {copiedUrl ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </>
                )}
                <div style={{ fontSize: 12, color: '#34d399', fontWeight: 700, marginBottom: 8 }}>
                  {standaloneMode
                    ? 'Active Mode: On-Device Standalone (Works anywhere on this phone!)'
                    : `Active Mode: Connected Server (${serverUrl || 'Local Server'})`}
                </div>
                <div style={{ fontSize: 11.5, color: '#a1a1aa', lineHeight: 1.5, marginBottom: 10 }}>
                  Optional Cloud / Laptop Server URL (leave blank to run fully inside this device):
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    className="vs-input"
                    style={{ flex: 1, minWidth: 180 }}
                    placeholder="Optional: http://192.168.1.10:8010"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                  />
                  <button
                    className="vs-btn vs-btn-primary"
                    onClick={() => {
                      const nextUrl = serverUrl.trim();
                      localStorage.setItem(SERVER_URL_KEY, nextUrl);
                      setError(null);
                      refreshData(nextUrl)
                        .then(() => setNotice(nextUrl ? `Connected to ${nextUrl}` : 'Switched to On-Device Mode!'))
                        .catch((err) => setError(err instanceof Error ? err.message : 'Could not connect to that Server URL.'));
                    }}
                  >
                    Save
                  </button>
                  {serverUrl.trim() && (
                    <button
                      className="vs-btn"
                      onClick={() => {
                        setServerUrl('');
                        localStorage.setItem(SERVER_URL_KEY, '');
                        setError(null);
                        setStandaloneMode(true);
                        refreshData('').then(() => setNotice('Switched to On-Device Mode!'));
                      }}
                    >
                      Use On-Device
                    </button>
                  )}
                </div>
              </div>

              {/* 3. Where Voiceovers Save */}
              <div className="vs-card" style={{ background: '#18181b', padding: 14, fontSize: 12, color: '#a1a1aa', lineHeight: 1.55 }}>
                <strong style={{ color: '#fafafa' }}>Where your MP3 files save:</strong>
                <div>• On Laptop: <code>{networkInfo?.outputsDir || 'voice-studio/outputs'}</code></div>
                <div>• On Mobile or Laptop browser: Click <strong>MP3</strong> in the bottom player or History tab to save to your device Downloads folder.</div>
                <div style={{ marginTop: 6, color: '#d4d4d8' }}>Publisher: <strong>Huzaib</strong></div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
