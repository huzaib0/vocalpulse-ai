import asyncio
import json
import os
import shutil
import sys
import time
import urllib.parse
import urllib.request
import uuid
import wave
import webbrowser
from datetime import datetime
from pathlib import Path
from typing import List, Optional

import numpy as np
import sounddevice as sd
from PyQt6.QtCore import QThread, QUrl, Qt, pyqtSignal
from PyQt6.QtGui import QFont, QIcon
from PyQt6.QtMultimedia import QAudioOutput, QMediaPlayer
from PyQt6.QtWidgets import (
    QApplication,
    QCheckBox,
    QComboBox,
    QDialog,
    QFileDialog,
    QFrame,
    QHBoxLayout,
    QInputDialog,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMainWindow,
    QMessageBox,
    QPushButton,
    QScrollArea,
    QSlider,
    QStackedWidget,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

# Ensure PyInstaller bundle & local runs resolve paths cleanly
if getattr(sys, "frozen", False):
    APP_DATA_DIR = Path(sys.executable).resolve().parent / "vocalpulse_data"
    BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
else:
    APP_DATA_DIR = Path(__file__).resolve().parent
    BUNDLE_DIR = APP_DATA_DIR

sys.path.insert(0, str(BUNDLE_DIR))
sys.path.insert(0, str(APP_DATA_DIR))

from backend import app as backend_app
from backend.app import (
    CURATED_PERSONAS,
    PRESET_HINDI_VOICES,
    ensure_voices_loaded,
    load_json,
    save_json,
    synth_raw_bytes,
    synthesize_with_profile,
    resolve_safe_edge_params,
)
from backend.voice_engine import (
    analyze_voice_sample,
    apply_dsp_to_mp3,
    design_voice_params,
    pick_base_voice,
)

OUTPUTS_DIR = APP_DATA_DIR / "outputs"
VOICES_DIR = APP_DATA_DIR / "voices"
SAMPLES_DIR = VOICES_DIR / "samples"
OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
HISTORY_FILE = OUTPUTS_DIR / "history.json"
CUSTOM_VOICES_FILE = VOICES_DIR / "custom_voices.json"
CLOUD_SESSION_FILE = APP_DATA_DIR / "cloud_session.json"

backend_app.OUTPUTS_DIR = OUTPUTS_DIR
backend_app.VOICES_DIR = VOICES_DIR
backend_app.SAMPLES_DIR = SAMPLES_DIR
backend_app.HISTORY_FILE = HISTORY_FILE
backend_app.CUSTOM_VOICES_FILE = CUSTOM_VOICES_FILE

SCRIPT_PRESETS = [
    ("YouTube Narrator", "en-US-AndrewMultilingualNeural", "Welcome back to the channel! Today, we are exploring something truly extraordinary that sounds just like a real human voice."),
    ("Hindi Storyteller", "hi-IN-MadhurNeural", "नमस्ते दोस्तों! आज की कहानी बहुत ही खास है। ध्यान से सुनिए, क्योंकि हर मोड़ पर एक नया राज़ छुपा है।"),
    ("Hindi Female Promo", "preset_hi_ananya", "नमस्कार! अब आप कुछ ही सेकंड में बिल्कुल असली इंसान जैसी हिंदी और इंग्लिश आवाज़ बना सकते हैं।"),
    ("Hindi Deep Doc", "preset_hi_kabir", "हिमालय की इन शांत वादियों में हर सुबह एक नई कहानी लेकर आती है, जो सदियों से चली आ रही है।"),
    ("Urdu Poetry", "ur-IN-GulNeural", "السلام علیکم! آج ہم ایک خوبصورت کہانی اور شاعری سنیں گے جو دل کو چھو لے گی۔"),
]

TONE_PRESETS = [
    ("Natural", -2, 0),
    ("Warm & Calm", -6, 0),
    ("Energetic", 6, 1),
    ("Deep Doc", -8, -2),
    ("Fast Shorts", 10, 0),
]

ACCENT_OPTIONS = ["Hindi", "Indian English", "American", "British", "Urdu", "Australian"]


class AsyncWorker(QThread):
    finished_data = pyqtSignal(object)
    failed = pyqtSignal(str)

    def __init__(self, coro_factory):
        super().__init__()
        self.coro_factory = coro_factory

    def run(self):
        try:
            res = asyncio.run(self.coro_factory())
            self.finished_data.emit(res)
        except Exception as exc:
            self.failed.emit(str(exc))


DARK_QSS = """
QMainWindow, QWidget {
    background-color: #0a0a0c;
    color: #f4f4f6;
    font-family: 'Segoe UI', Arial, sans-serif;
    font-size: 13px;
}
QFrame#Sidebar {
    background-color: #0e0e11;
    border-right: 1px solid #26262c;
}
QFrame#Card {
    background-color: #141418;
    border: 1px solid #26262c;
    border-radius: 14px;
}
QFrame#PlayerBar {
    background-color: #0e0e11;
    border-top: 1px solid #26262c;
}
QPushButton {
    background-color: #1b1b20;
    color: #e4e4e7;
    border: 1px solid #26262c;
    border-radius: 16px;
    padding: 8px 15px;
    font-weight: 600;
}
QPushButton:hover {
    background-color: #222228;
    border-color: #3b3b44;
}
QPushButton:disabled {
    color: #6b6b76;
}
QPushButton#PrimaryBtn {
    background-color: #ffffff;
    color: #09090b;
    border: 1px solid #ffffff;
    border-radius: 16px;
    font-weight: 700;
}
QPushButton#PrimaryBtn:hover {
    background-color: #e4e4e7;
}
QPushButton#NavBtn {
    background-color: transparent;
    border: 1px solid transparent;
    border-radius: 9px;
    text-align: left;
    padding: 9px 11px;
    color: #b4b4be;
}
QPushButton#NavBtn:hover {
    background-color: #1b1b20;
    color: #ffffff;
}
QPushButton#NavBtn[active="true"] {
    background-color: #1b1b20;
    border: 1px solid #26262c;
    color: #ffffff;
    font-weight: 700;
}
QPushButton#ChipBtn {
    padding: 5px 11px;
    border-radius: 14px;
    font-size: 11px;
}
QTextEdit, QLineEdit, QComboBox, QListWidget {
    background-color: #0a0a0c;
    color: #fafafa;
    border: 1px solid #27272a;
    border-radius: 10px;
    padding: 8px;
}
QTextEdit:focus, QLineEdit:focus, QComboBox:focus {
    border-color: #ffffff;
}
QSlider::groove:horizontal {
    height: 4px;
    background: #26262c;
    border-radius: 2px;
}
QSlider::handle:horizontal {
    background: #ffffff;
    width: 14px;
    height: 14px;
    margin: -5px 0;
    border-radius: 7px;
}
QLabel#Muted {
    color: #a1a1aa;
    font-size: 12px;
}
QLabel#SectionTitle {
    font-size: 20px;
    font-weight: 800;
}
"""


class VoxCraftDesktopApp(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("VocalPulse AI — Human Voice Studio by Huzaib")
        self.resize(1160, 760)
        self.setMinimumSize(860, 600)

        icon_path = BUNDLE_DIR / "frontend" / "public" / "icon-192.png"
        if icon_path.exists():
            self.setWindowIcon(QIcon(str(icon_path)))

        self.voices: List[dict] = []
        self.custom_voices: List[dict] = []
        self.history: List[dict] = load_json(HISTORY_FILE)
        self.current_audio_path: Optional[Path] = None
        self.workers: List[QThread] = []
        self.cloud_session = self._load_cloud_session()

        # Mic recording state
        self.recording_stream: Optional[sd.InputStream] = None
        self.recorded_frames: List[np.ndarray] = []
        self.clone_sample_path: Optional[Path] = None

        # Native QtMultimedia audio player
        self.audio_output = QAudioOutput()
        self.audio_output.setVolume(0.95)
        self.player = QMediaPlayer()
        self.player.setAudioOutput(self.audio_output)
        self.player.positionChanged.connect(self._on_player_pos)
        self.player.durationChanged.connect(self._on_player_dur)
        self.player.playbackStateChanged.connect(self._on_player_state)

        self._build_ui()
        self._load_voices_async()
        self._refresh_history_list()

    def _build_ui(self):
        root = QWidget()
        self.setCentralWidget(root)
        outer = QHBoxLayout(root)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(0)

        # Left Sidebar
        sidebar = QFrame()
        sidebar.setObjectName("Sidebar")
        sidebar.setFixedWidth(220)
        sb_layout = QVBoxLayout(sidebar)
        sb_layout.setContentsMargins(14, 18, 14, 16)
        sb_layout.setSpacing(6)

        logo = QLabel("VocalPulse")
        logo.setStyleSheet("font-size: 18px; font-weight: 900; color: #ffffff;")
        sub = QLabel("Published by Huzaib")
        sub.setObjectName("Muted")
        sb_layout.addWidget(logo)
        sb_layout.addWidget(sub)
        sb_layout.addSpacing(12)

        self.nav_buttons: List[QPushButton] = []
        nav_items = [
            "Speech Synthesis",
            "Voice Cloning",
            "Voice Design",
            "Dialogue Studio",
            "Saved History",
        ]
        for idx, title in enumerate(nav_items):
            btn = QPushButton(title)
            btn.setObjectName("NavBtn")
            btn.setProperty("active", "true" if idx == 0 else "false")
            btn.clicked.connect(lambda _=False, i=idx: self._switch_tab(i))
            sb_layout.addWidget(btn)
            self.nav_buttons.append(btn)

        sb_layout.addStretch()
        self.cloud_btn = QPushButton(self._cloud_btn_label())
        self.cloud_btn.clicked.connect(self._open_cloud_account_dialog)
        sb_layout.addWidget(self.cloud_btn)

        open_out_btn = QPushButton("Open Outputs Folder")
        open_out_btn.clicked.connect(self._open_outputs_folder)
        sb_layout.addWidget(open_out_btn)

        self.voice_count_lbl = QLabel("Loading voices...")
        self.voice_count_lbl.setObjectName("Muted")
        sb_layout.addWidget(self.voice_count_lbl)

        outer.addWidget(sidebar)

        # Right area: Stacked pages + Player bar
        right_col = QWidget()
        right_layout = QVBoxLayout(right_col)
        right_layout.setContentsMargins(0, 0, 0, 0)
        right_layout.setSpacing(0)

        self.stack = QStackedWidget()
        self.stack.addWidget(self._build_speech_page())
        self.stack.addWidget(self._build_cloning_page())
        self.stack.addWidget(self._build_design_page())
        self.stack.addWidget(self._build_dialogue_page())
        self.stack.addWidget(self._build_history_page())
        right_layout.addWidget(self.stack, 1)

        # Bottom Native Player Bar
        player_bar = QFrame()
        player_bar.setObjectName("PlayerBar")
        player_bar.setFixedHeight(74)
        pb = QHBoxLayout(player_bar)
        pb.setContentsMargins(18, 10, 18, 10)
        pb.setSpacing(12)

        self.play_btn = QPushButton("Play")
        self.play_btn.setObjectName("PrimaryBtn")
        self.play_btn.setFixedWidth(74)
        self.play_btn.setEnabled(False)
        self.play_btn.clicked.connect(self._toggle_play)
        pb.addWidget(self.play_btn)

        info_box = QVBoxLayout()
        info_box.setSpacing(2)
        self.track_title_lbl = QLabel("No audio generated yet")
        self.track_title_lbl.setStyleSheet("font-weight: 700; font-size: 13px;")
        self.track_sub_lbl = QLabel("Generate speech, cloned, or designed audio to listen")
        self.track_sub_lbl.setObjectName("Muted")
        info_box.addWidget(self.track_title_lbl)
        info_box.addWidget(self.track_sub_lbl)
        pb.addLayout(info_box, 1)

        self.time_lbl = QLabel("0:00 / 0:00")
        self.time_lbl.setObjectName("Muted")
        pb.addWidget(self.time_lbl)

        self.seek_slider = QSlider(Qt.Orientation.Horizontal)
        self.seek_slider.setFixedWidth(220)
        self.seek_slider.sliderMoved.connect(lambda v: self.player.setPosition(v))
        pb.addWidget(self.seek_slider)

        self.save_mp3_btn = QPushButton("Save MP3 As...")
        self.save_mp3_btn.setEnabled(False)
        self.save_mp3_btn.clicked.connect(self._save_current_mp3_as)
        pb.addWidget(self.save_mp3_btn)

        right_layout.addWidget(player_bar)
        outer.addWidget(right_col, 1)

    def _switch_tab(self, idx: int):
        self.stack.setCurrentIndex(idx)
        for i, btn in enumerate(self.nav_buttons):
            btn.setProperty("active", "true" if i == idx else "false")
            btn.style().unpolish(btn)
            btn.style().polish(btn)

    def _build_speech_page(self) -> QWidget:
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(24, 20, 24, 16)
        layout.setSpacing(14)

        top = QHBoxLayout()
        title_box = QVBoxLayout()
        t = QLabel("Text to Speech")
        t.setObjectName("SectionTitle")
        s = QLabel("Human neural voices in Hindi, English, Urdu & 70+ languages (runs directly on desktop)")
        s.setObjectName("Muted")
        title_box.addWidget(t)
        title_box.addWidget(s)
        top.addLayout(title_box)
        top.addStretch()

        for label, v_id, txt in SCRIPT_PRESETS:
            chip = QPushButton(label)
            chip.setObjectName("ChipBtn")
            chip.clicked.connect(lambda _=False, vid=v_id, text=txt: self._apply_script_preset(vid, text))
            top.addWidget(chip)

        layout.addLayout(top)

        body = QHBoxLayout()
        body.setSpacing(16)

        # Left Editor Card
        ed_card = QFrame()
        ed_card.setObjectName("Card")
        ed_l = QVBoxLayout(ed_card)
        ed_l.setContentsMargins(16, 16, 16, 16)
        ed_l.setSpacing(12)

        self.script_edit = QTextEdit()
        self.script_edit.setPlainText(SCRIPT_PRESETS[0][2])
        self.script_edit.setFont(QFont("Segoe UI", 11))
        ed_l.addWidget(self.script_edit, 1)

        ed_footer = QHBoxLayout()
        self.status_lbl = QLabel("Ready")
        self.status_lbl.setObjectName("Muted")
        ed_footer.addWidget(self.status_lbl)
        ed_footer.addStretch()

        self.gen_btn = QPushButton("Generate Speech")
        self.gen_btn.setObjectName("PrimaryBtn")
        self.gen_btn.setMinimumHeight(40)
        self.gen_btn.clicked.connect(self._generate_speech)
        ed_footer.addWidget(self.gen_btn)
        ed_l.addLayout(ed_footer)

        body.addWidget(ed_card, 3)

        # Right Settings Card
        cfg_card = QFrame()
        cfg_card.setObjectName("Card")
        cfg_card.setFixedWidth(320)
        cfg_l = QVBoxLayout(cfg_card)
        cfg_l.setContentsMargins(16, 16, 16, 16)
        cfg_l.setSpacing(11)

        cfg_l.addWidget(QLabel("VOICE MODEL (LOW → ULTRA HIGH)"))
        self.quality_combo = QComboBox()
        self.quality_combo.addItem("Low • VocalPulse Flash v2.5 (Fastest / Offline)", "low")
        self.quality_combo.addItem("Medium • VocalPulse Turbo v2.5 (Fast Studio)", "medium")
        self.quality_combo.addItem("High • VocalPulse Multilingual v2 (Eleven-Grade)", "high")
        self.quality_combo.addItem("Ultra High • VocalPulse Eleven v3 (HD Cinema 320kbps)", "ultra")
        self.quality_combo.setCurrentIndex(2)
        cfg_l.addWidget(self.quality_combo)

        cfg_l.addWidget(QLabel("SEARCH / FILTER VOICES"))
        self.voice_filter_input = QLineEdit()
        self.voice_filter_input.setPlaceholderText("Filter e.g. Hindi, Kabir, Swara, Andrew...")
        self.voice_filter_input.textChanged.connect(self._populate_voice_combos)
        cfg_l.addWidget(self.voice_filter_input)

        cfg_l.addWidget(QLabel("VOICE ACTOR"))
        self.voice_combo = QComboBox()
        cfg_l.addWidget(self.voice_combo)

        cfg_l.addWidget(QLabel("DELIVERY STYLE"))
        tone_row = QHBoxLayout()
        tone_row.setSpacing(4)
        for tlabel, r, p in TONE_PRESETS:
            tb = QPushButton(tlabel)
            tb.setObjectName("ChipBtn")
            tb.clicked.connect(lambda _=False, rv=r, pv=p: self._set_tone(rv, pv))
            tone_row.addWidget(tb)
        cfg_l.addLayout(tone_row)

        self.rate_lbl = QLabel("Speaking Speed: 0%")
        self.rate_slider = QSlider(Qt.Orientation.Horizontal)
        self.rate_slider.setRange(-40, 60)
        self.rate_slider.setValue(0)
        self.rate_slider.valueChanged.connect(lambda v: self.rate_lbl.setText(f"Speaking Speed: {v:+d}%"))
        cfg_l.addWidget(self.rate_lbl)
        cfg_l.addWidget(self.rate_slider)

        self.pitch_lbl = QLabel("Voice Pitch: 0Hz")
        self.pitch_slider = QSlider(Qt.Orientation.Horizontal)
        self.pitch_slider.setRange(-25, 25)
        self.pitch_slider.setValue(0)
        self.pitch_slider.valueChanged.connect(lambda v: self.pitch_lbl.setText(f"Voice Pitch: {v:+d}Hz"))
        cfg_l.addWidget(self.pitch_lbl)
        cfg_l.addWidget(self.pitch_slider)

        self.vol_lbl = QLabel("Loudness Boost: 0%")
        self.vol_slider = QSlider(Qt.Orientation.Horizontal)
        self.vol_slider.setRange(-30, 40)
        self.vol_slider.setValue(0)
        self.vol_slider.valueChanged.connect(lambda v: self.vol_lbl.setText(f"Loudness Boost: {v:+d}%"))
        cfg_l.addWidget(self.vol_lbl)
        cfg_l.addWidget(self.vol_slider)

        cfg_l.addStretch()
        preview_btn = QPushButton("Preview Selected Voice")
        preview_btn.clicked.connect(self._preview_selected_voice)
        cfg_l.addWidget(preview_btn)

        body.addWidget(cfg_card)
        layout.addLayout(body, 1)
        return page

    def _build_cloning_page(self) -> QWidget:
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(24, 20, 24, 16)
        layout.setSpacing(14)

        t = QLabel("Instant Voice Cloning")
        t.setObjectName("SectionTitle")
        s = QLabel("Record from your microphone or browse an audio file to clone pitch, depth & warmth into a custom voice")
        s.setObjectName("Muted")
        layout.addWidget(t)
        layout.addWidget(s)

        body = QHBoxLayout()
        body.setSpacing(16)

        left_card = QFrame()
        left_card.setObjectName("Card")
        ll = QVBoxLayout(left_card)
        ll.setSpacing(10)

        ll.addWidget(QLabel("VOICE NAME"))
        self.clone_name_input = QLineEdit("My Cloned Voice")
        ll.addWidget(self.clone_name_input)

        row1 = QHBoxLayout()
        c_acc = QVBoxLayout()
        c_acc.addWidget(QLabel("LANGUAGE / ACCENT"))
        self.clone_accent_combo = QComboBox()
        self.clone_accent_combo.addItems(ACCENT_OPTIONS)
        c_acc.addWidget(self.clone_accent_combo)
        row1.addLayout(c_acc)

        c_gen = QVBoxLayout()
        c_gen.addWidget(QLabel("VOCAL REGISTER"))
        self.clone_gender_combo = QComboBox()
        self.clone_gender_combo.addItems(["Auto", "Male", "Female"])
        c_gen.addWidget(self.clone_gender_combo)
        row1.addLayout(c_gen)
        ll.addLayout(row1)

        ll.addWidget(QLabel("VOICE SAMPLE (MIC OR AUDIO FILE)"))
        btn_row = QHBoxLayout()
        self.rec_btn = QPushButton("Record Microphone")
        self.rec_btn.clicked.connect(self._toggle_recording)
        btn_row.addWidget(self.rec_btn)

        browse_btn = QPushButton("Browse Audio File...")
        browse_btn.clicked.connect(self._browse_clone_file)
        btn_row.addWidget(browse_btn)
        ll.addLayout(btn_row)

        self.clone_file_lbl = QLabel("No sample selected yet")
        self.clone_file_lbl.setObjectName("Muted")
        ll.addWidget(self.clone_file_lbl)

        ll.addStretch()
        self.clone_submit_btn = QPushButton("Clone & Save Voice")
        self.clone_submit_btn.setObjectName("PrimaryBtn")
        self.clone_submit_btn.setMinimumHeight(40)
        self.clone_submit_btn.clicked.connect(self._clone_voice)
        ll.addWidget(self.clone_submit_btn)

        body.addWidget(left_card, 2)

        right_card = QFrame()
        right_card.setObjectName("Card")
        rl = QVBoxLayout(right_card)
        rl.addWidget(QLabel("SAVED CLONED & DESIGNED VOICES"))
        self.custom_list_widget = QListWidget()
        rl.addWidget(self.custom_list_widget, 1)

        act_row = QHBoxLayout()
        use_btn = QPushButton("Use in Studio")
        use_btn.setObjectName("PrimaryBtn")
        use_btn.clicked.connect(self._use_selected_custom_voice)
        del_btn = QPushButton("Delete")
        del_btn.clicked.connect(self._delete_selected_custom_voice)
        act_row.addWidget(use_btn)
        act_row.addWidget(del_btn)
        rl.addLayout(act_row)

        body.addWidget(right_card, 1)
        layout.addLayout(body, 1)
        return page

    def _build_design_page(self) -> QWidget:
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(24, 20, 24, 16)
        layout.setSpacing(14)

        t = QLabel("AI Voice Designer")
        t.setObjectName("SectionTitle")
        s = QLabel("Create custom Hindi or English voices from a description prompt and vocal sculpting sliders")
        s.setObjectName("Muted")
        layout.addWidget(t)
        layout.addWidget(s)

        body = QHBoxLayout()
        body.setSpacing(16)

        left_card = QFrame()
        left_card.setObjectName("Card")
        ll = QVBoxLayout(left_card)
        ll.setSpacing(10)

        ll.addWidget(QLabel("CUSTOM VOICE NAME"))
        self.design_name_input = QLineEdit("Hindi Cinema Narrator")
        ll.addWidget(self.design_name_input)

        ll.addWidget(QLabel("VOICE DESCRIPTION PROMPT"))
        self.design_prompt_edit = QTextEdit()
        self.design_prompt_edit.setFixedHeight(74)
        self.design_prompt_edit.setPlainText("Deep, warm cinematic Hindi male narrator with calm storytelling cadence")
        ll.addWidget(self.design_prompt_edit)

        row_attr = QHBoxLayout()
        self.design_gender = QComboBox()
        self.design_gender.addItems(["Male", "Female"])
        self.design_age = QComboBox()
        self.design_age.addItems(["Adult", "Young", "Mature"])
        self.design_accent = QComboBox()
        self.design_accent.addItems(ACCENT_OPTIONS)
        row_attr.addWidget(self.design_gender)
        row_attr.addWidget(self.design_age)
        row_attr.addWidget(self.design_accent)
        ll.addLayout(row_attr)

        ll.addWidget(QLabel("PREVIEW LINE"))
        self.design_sample_edit = QTextEdit()
        self.design_sample_edit.setFixedHeight(68)
        self.design_sample_edit.setPlainText("नमस्ते दोस्तों! आज हम एक बेहद खास कहानी की शुरुआत करने जा रहे हैं।")
        ll.addWidget(self.design_sample_edit)

        ll.addStretch()
        btn_row = QHBoxLayout()
        prev_btn = QPushButton("Preview Voice")
        prev_btn.clicked.connect(lambda: self._design_voice(save_voice=False))
        save_btn = QPushButton("Save to My Voices")
        save_btn.setObjectName("PrimaryBtn")
        save_btn.clicked.connect(lambda: self._design_voice(save_voice=True))
        btn_row.addWidget(prev_btn)
        btn_row.addWidget(save_btn)
        ll.addLayout(btn_row)

        body.addWidget(left_card, 2)

        right_card = QFrame()
        right_card.setObjectName("Card")
        right_card.setFixedWidth(310)
        rl = QVBoxLayout(right_card)
        rl.setSpacing(10)
        rl.addWidget(QLabel("VOCAL SCULPTING"))

        self.d_pitch_lbl = QLabel("Pitch Shift: -4Hz")
        self.d_pitch = QSlider(Qt.Orientation.Horizontal)
        self.d_pitch.setRange(-20, 20)
        self.d_pitch.setValue(-4)
        self.d_pitch.valueChanged.connect(lambda v: self.d_pitch_lbl.setText(f"Pitch Shift: {v:+d}Hz"))
        rl.addWidget(self.d_pitch_lbl)
        rl.addWidget(self.d_pitch)

        self.d_depth_lbl = QLabel("Formant Depth: -4%")
        self.d_depth = QSlider(Qt.Orientation.Horizontal)
        self.d_depth.setRange(-12, 12)
        self.d_depth.setValue(-4)
        self.d_depth.valueChanged.connect(lambda v: self.d_depth_lbl.setText(f"Formant Depth: {v:+d}%"))
        rl.addWidget(self.d_depth_lbl)
        rl.addWidget(self.d_depth)

        self.d_speed_lbl = QLabel("Speaking Pace: -5%")
        self.d_speed = QSlider(Qt.Orientation.Horizontal)
        self.d_speed.setRange(-35, 45)
        self.d_speed.setValue(-5)
        self.d_speed.valueChanged.connect(lambda v: self.d_speed_lbl.setText(f"Speaking Pace: {v:+d}%"))
        rl.addWidget(self.d_speed_lbl)
        rl.addWidget(self.d_speed)

        self.d_warm_lbl = QLabel("Bass Warmth: 3")
        self.d_warm = QSlider(Qt.Orientation.Horizontal)
        self.d_warm.setRange(-6, 8)
        self.d_warm.setValue(3)
        self.d_warm.valueChanged.connect(lambda v: self.d_warm_lbl.setText(f"Bass Warmth: {v}"))
        rl.addWidget(self.d_warm_lbl)
        rl.addWidget(self.d_warm)

        self.d_crisp_lbl = QLabel("Crispness: 2")
        self.d_crisp = QSlider(Qt.Orientation.Horizontal)
        self.d_crisp.setRange(-6, 8)
        self.d_crisp.setValue(2)
        self.d_crisp.valueChanged.connect(lambda v: self.d_crisp_lbl.setText(f"Crispness: {v}"))
        rl.addWidget(self.d_crisp_lbl)
        rl.addWidget(self.d_crisp)

        self.d_reverb = QCheckBox("Subtle Cinema Room Reverb")
        rl.addWidget(self.d_reverb)
        rl.addStretch()

        body.addWidget(right_card)
        layout.addLayout(body, 1)
        return page

    def _build_dialogue_page(self) -> QWidget:
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(24, 20, 24, 16)
        layout.setSpacing(12)

        top = QHBoxLayout()
        title_box = QVBoxLayout()
        t = QLabel("Multi-Speaker Dialogue")
        t.setObjectName("SectionTitle")
        s = QLabel("Combine multiple Hindi, English, Cloned, or Designed voices into a single MP3")
        s.setObjectName("Muted")
        title_box.addWidget(t)
        title_box.addWidget(s)
        top.addLayout(title_box)
        top.addStretch()

        add_btn = QPushButton("+ Add Speaker Line")
        add_btn.clicked.connect(lambda: self._add_dialogue_row("Speaker", "hi-IN-SwaraNeural", ""))
        top.addWidget(add_btn)

        gen_btn = QPushButton("Generate Dialogue MP3")
        gen_btn.setObjectName("PrimaryBtn")
        gen_btn.clicked.connect(self._generate_dialogue)
        top.addWidget(gen_btn)
        layout.addLayout(top)

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setStyleSheet("border: none;")
        container = QWidget()
        self.dialogue_rows_layout = QVBoxLayout(container)
        self.dialogue_rows_layout.setSpacing(10)
        self.dialogue_rows_layout.addStretch()
        scroll.setWidget(container)
        layout.addWidget(scroll, 1)

        self.dialogue_rows: List[tuple] = []
        self._add_dialogue_row("Aarav", "preset_hi_aarav", "नमस्ते अनन्या! आज के पॉडकास्ट में आपका स्वागत है।")
        self._add_dialogue_row("Ananya", "preset_hi_ananya", "धन्यवाद आरव! आज हम एआई और आवाज़ की दुनिया पर बात करेंगे।")
        return page

    def _add_dialogue_row(self, speaker: str, voice_id: str, text: str):
        card = QFrame()
        card.setObjectName("Card")
        cl = QVBoxLayout(card)
        cl.setSpacing(8)

        header = QHBoxLayout()
        sp_in = QLineEdit(speaker)
        sp_in.setFixedWidth(150)
        vc = QComboBox()
        for v in self.voices:
            vc.addItem(f"{v['name']} ({v['locale']})", v["id"])
        idx = vc.findData(voice_id)
        if idx >= 0:
            vc.setCurrentIndex(idx)
        rem = QPushButton("Remove")
        rem.clicked.connect(lambda: self._remove_dialogue_row(card))
        header.addWidget(sp_in)
        header.addWidget(vc, 1)
        header.addWidget(rem)
        cl.addLayout(header)

        txt_in = QTextEdit()
        txt_in.setFixedHeight(58)
        txt_in.setPlainText(text)
        cl.addWidget(txt_in)

        insert_pos = max(0, self.dialogue_rows_layout.count() - 1)
        self.dialogue_rows_layout.insertWidget(insert_pos, card)
        self.dialogue_rows.append((card, sp_in, vc, txt_in))

    def _remove_dialogue_row(self, card: QFrame):
        if len(self.dialogue_rows) <= 1:
            return
        self.dialogue_rows = [r for r in self.dialogue_rows if r[0] is not card]
        card.setParent(None)
        card.deleteLater()

    def _build_history_page(self) -> QWidget:
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(24, 20, 24, 16)
        layout.setSpacing(12)

        top = QHBoxLayout()
        t = QLabel("Saved Voiceovers")
        t.setObjectName("SectionTitle")
        top.addWidget(t)
        top.addStretch()
        play_sel = QPushButton("Play Selected")
        play_sel.setObjectName("PrimaryBtn")
        play_sel.clicked.connect(self._play_selected_history)
        del_sel = QPushButton("Delete Selected")
        del_sel.clicked.connect(self._delete_selected_history)
        top.addWidget(play_sel)
        top.addWidget(del_sel)
        layout.addLayout(top)

        self.history_list_widget = QListWidget()
        self.history_list_widget.itemDoubleClicked.connect(lambda _item: self._play_selected_history())
        layout.addWidget(self.history_list_widget, 1)
        return page

    def _load_voices_async(self):
        async def job():
            neural = await ensure_voices_loaded()
            custom_raw = load_json(CUSTOM_VOICES_FILE)
            custom_items = [
                {
                    "id": c["id"],
                    "name": f"[{'Cloned' if c.get('kind')=='cloned' else 'Designed'}] {c['name']}",
                    "tagline": c["tagline"],
                    "locale": c.get("accent", "Custom"),
                    "gender": c.get("gender", "Custom"),
                    "kind": c.get("kind", "designed"),
                }
                for c in custom_raw
            ]
            hindi_presets = [
                {
                    "id": p["id"],
                    "name": f"[Hindi] {p['name']}",
                    "tagline": p["tagline"],
                    "locale": p["accent"],
                    "gender": p["gender"],
                    "kind": "hindi-studio",
                }
                for p in PRESET_HINDI_VOICES
            ]
            return custom_items + hindi_presets + neural, custom_raw

        w = AsyncWorker(job)
        w.finished_data.connect(self._on_voices_loaded)
        w.failed.connect(lambda err: self.voice_count_lbl.setText(f"Offline ({err[:30]})"))
        self.workers.append(w)
        w.start()

    def _on_voices_loaded(self, payload):
        voices, custom_raw = payload
        self.voices = voices
        self.custom_voices = custom_raw
        self.voice_count_lbl.setText(f"{len(voices)} voices ready")
        self._populate_voice_combos()
        self._refresh_custom_list()

        # Sync dialogue dropdowns
        for _card, _sp, vc, _txt in self.dialogue_rows:
            cur = vc.currentData()
            vc.clear()
            for v in self.voices:
                vc.addItem(f"{v['name']} ({v['locale']})", v["id"])
            if cur:
                idx = vc.findData(cur)
                if idx >= 0:
                    vc.setCurrentIndex(idx)

    def _populate_voice_combos(self):
        q = self.voice_filter_input.text().strip().lower()
        cur = self.voice_combo.currentData()
        self.voice_combo.clear()
        for v in self.voices:
            hay = f"{v['name']} {v['tagline']} {v['locale']} {v['id']}".lower()
            if q and q not in hay:
                continue
            self.voice_combo.addItem(f"{v['name']} ({v['locale']} • {v['gender']})", v["id"])
        if cur:
            idx = self.voice_combo.findData(cur)
            if idx >= 0:
                self.voice_combo.setCurrentIndex(idx)

    def _apply_script_preset(self, voice_id: str, text: str):
        self.script_edit.setPlainText(text)
        self.voice_filter_input.clear()
        idx = self.voice_combo.findData(voice_id)
        if idx >= 0:
            self.voice_combo.setCurrentIndex(idx)

    def _set_tone(self, r: int, p: int):
        self.rate_slider.setValue(r)
        self.pitch_slider.setValue(p)

    def _ensure_signed_in(self) -> bool:
        user = (self.cloud_session or {}).get("user")
        if user:
            return True
        QMessageBox.information(
            self,
            "Sign Up Required",
            "Please create an account (Sign Up) or Log In before generating voice.",
        )
        self._open_cloud_account_dialog()
        return bool((self.cloud_session or {}).get("user"))

    def _run_synthesis(self, text: str, voice_id: str, rate: int, pitch: int, volume: int):
        if not self._ensure_signed_in():
            return
        if not text.strip():
            return
        self.gen_btn.setEnabled(False)
        quality = self.quality_combo.currentData() if hasattr(self, "quality_combo") else "medium"
        self.status_lbl.setText(f"Synthesizing ({quality.upper()})...")
        t0 = time.perf_counter()

        async def job():
            fid = uuid.uuid4().hex[:12]
            fname = f"voice_{fid}.mp3"
            out_path = OUTPUTS_DIR / fname
            label = await synthesize_with_profile(text, voice_id, out_path, rate, pitch, volume, quality=quality)
            ms = round((time.perf_counter() - t0) * 1000)
            return {
                "id": fid,
                "filename": fname,
                "audioUrl": f"/api/audio/{fname}",
                "text": text.strip(),
                "voice": voice_id,
                "voiceLabel": label,
                "rate": rate,
                "pitch": pitch,
                "volume": volume,
                "mode": "speech",
                "latencyMs": ms,
                "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "sizeBytes": out_path.stat().st_size,
            }

        w = AsyncWorker(job)
        w.finished_data.connect(self._on_generated)
        w.failed.connect(self._on_gen_failed)
        self.workers.append(w)
        w.start()

    def _generate_speech(self):
        vid = self.voice_combo.currentData()
        if not vid:
            return
        self._run_synthesis(
            self.script_edit.toPlainText(),
            vid,
            self.rate_slider.value(),
            self.pitch_slider.value(),
            self.vol_slider.value(),
        )

    def _preview_selected_voice(self):
        vid = self.voice_combo.currentData()
        if not vid:
            return
        v_obj = next((v for v in self.voices if v["id"] == vid), None)
        sample = "नमस्ते, मैं आपकी स्क्रिप्ट पढ़ने के लिए तैयार हूँ।" if (v_obj and ("hi" in v_obj["locale"].lower() or "hindi" in v_obj["name"].lower())) else "Hi! I am ready to narrate your project with a natural human voice."
        self._run_synthesis(sample, vid, 0, 0, 0)

    def _on_generated(self, entry: dict):
        self.gen_btn.setEnabled(True)
        ms = entry.get("latencyMs", 0)
        self.status_lbl.setText(f"Ready in {ms} ms")
        self.history.insert(0, entry)
        save_json(HISTORY_FILE, self.history[:80])
        self._refresh_history_list()
        self._play_file(OUTPUTS_DIR / entry["filename"], entry["voiceLabel"], entry["text"])

    def _on_gen_failed(self, err: str):
        self.gen_btn.setEnabled(True)
        self.status_lbl.setText("Generation error")
        QMessageBox.warning(self, "VocalPulse AI", f"Could not generate voice:\n{err}")

    def _play_file(self, path: Path, title: str, subtitle: str):
        if not path.exists():
            QMessageBox.warning(self, "Missing File", f"Audio file not found:\n{path}")
            return
        self.current_audio_path = path
        self.track_title_lbl.setText(title)
        self.track_sub_lbl.setText(subtitle[:90])
        self.play_btn.setEnabled(True)
        self.save_mp3_btn.setEnabled(True)
        self.player.setSource(QUrl.fromLocalFile(str(path)))
        self.player.play()

    def _toggle_play(self):
        if self.player.playbackState() == QMediaPlayer.PlaybackState.PlayingState:
            self.player.pause()
        else:
            self.player.play()

    def _on_player_state(self, state):
        self.play_btn.setText("Pause" if state == QMediaPlayer.PlaybackState.PlayingState else "Play")

    def _on_player_pos(self, pos: int):
        if not self.seek_slider.isSliderDown():
            self.seek_slider.setValue(pos)
        self._update_time_label(pos, self.player.duration())

    def _on_player_dur(self, dur: int):
        self.seek_slider.setRange(0, max(dur, 1))
        self._update_time_label(self.player.position(), dur)

    def _update_time_label(self, pos_ms: int, dur_ms: int):
        def fmt(ms: int) -> str:
            s = max(0, ms // 1000)
            return f"{s // 60}:{s % 60:02d}"
        self.time_lbl.setText(f"{fmt(pos_ms)} / {fmt(dur_ms)}")

    def _save_current_mp3_as(self):
        if not self.current_audio_path or not self.current_audio_path.exists():
            return
        dest, _ = QFileDialog.getSaveFileName(
            self, "Save Voiceover MP3", str(Path.home() / "Downloads" / self.current_audio_path.name), "MP3 Audio (*.mp3)"
        )
        if dest:
            shutil.copyfile(self.current_audio_path, dest)
            QMessageBox.information(self, "Saved", f"Saved MP3 to:\n{dest}")

    def _open_outputs_folder(self):
        os.startfile(str(OUTPUTS_DIR))

    # ==================== CLONING ====================
    def _toggle_recording(self):
        if self.recording_stream is None:
            self.recorded_frames = []
            try:
                def callback(indata, _frames, _time, _status):
                    self.recorded_frames.append(indata.copy())

                self.recording_stream = sd.InputStream(samplerate=16000, channels=1, dtype="int16", callback=callback)
                self.recording_stream.start()
                self.rec_btn.setText("Stop Recording")
                self.clone_file_lbl.setText("Recording from microphone... speak clearly now")
            except Exception as exc:
                self.recording_stream = None
                QMessageBox.warning(self, "Microphone Error", f"Could not access microphone:\n{exc}")
        else:
            self.recording_stream.stop()
            self.recording_stream.close()
            self.recording_stream = None
            self.rec_btn.setText("Record Microphone")

            if self.recorded_frames:
                audio = np.concatenate(self.recorded_frames, axis=0)
                rec_path = SAMPLES_DIR / f"mic_{uuid.uuid4().hex[:8]}.wav"
                with wave.open(str(rec_path), "wb") as wf:
                    wf.setnchannels(1)
                    wf.setsampwidth(2)
                    wf.setframerate(16000)
                    wf.writeframes(audio.tobytes())
                self.clone_sample_path = rec_path
                self.clone_file_lbl.setText(f"Recorded: {rec_path.name} ({len(audio)/16000:.1f}s)")

    def _browse_clone_file(self):
        file_path, _ = QFileDialog.getOpenFileName(
            self, "Select Voice Sample", str(Path.home()), "Audio Files (*.mp3 *.wav *.m4a *.ogg *.webm)"
        )
        if file_path:
            self.clone_sample_path = Path(file_path)
            self.clone_file_lbl.setText(f"Selected: {self.clone_sample_path.name}")

    def _clone_voice(self):
        if not self._ensure_signed_in():
            return
        if not self.clone_sample_path or not self.clone_sample_path.exists():
            QMessageBox.warning(self, "Sample Required", "Please record or browse an audio sample first.")
            return
        name = self.clone_name_input.text().strip() or "My Cloned Voice"
        accent = self.clone_accent_combo.currentText()
        gender_override = self.clone_gender_combo.currentText()
        src = self.clone_sample_path

        try:
            profile = analyze_voice_sample(src)
        except Exception as exc:
            QMessageBox.warning(self, "Analysis Failed", str(exc))
            return

        vid = f"clone_{uuid.uuid4().hex[:10]}"
        saved_sample = SAMPLES_DIR / f"{vid}{src.suffix or '.wav'}"
        shutil.copyfile(src, saved_sample)

        resolved_gender = profile["inferredGender"] if gender_override == "Auto" else gender_override
        base_voice = pick_base_voice(resolved_gender, accent, "")
        entry = {
            "id": vid,
            "kind": "cloned",
            "name": name,
            "tagline": f"Cloned ({profile['f0Hz']} Hz • {resolved_gender} • {accent})",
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
            "sampleFile": saved_sample.name,
            "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        }
        items = load_json(CUSTOM_VOICES_FILE)
        items.insert(0, entry)
        save_json(CUSTOM_VOICES_FILE, items)
        self._load_voices_async()
        QMessageBox.information(self, "Voice Cloned", f"Saved '{name}' (Pitch {profile['f0Hz']} Hz, {resolved_gender}).")

    def _refresh_custom_list(self):
        self.custom_list_widget.clear()
        for c in self.custom_voices:
            it = QListWidgetItem(f"[{c.get('kind', 'custom').upper()}] {c['name']} — {c['tagline']}")
            it.setData(Qt.ItemDataRole.UserRole, c["id"])
            self.custom_list_widget.addItem(it)

    def _use_selected_custom_voice(self):
        it = self.custom_list_widget.currentItem()
        if not it:
            return
        vid = it.data(Qt.ItemDataRole.UserRole)
        self._switch_tab(0)
        idx = self.voice_combo.findData(vid)
        if idx >= 0:
            self.voice_combo.setCurrentIndex(idx)

    def _delete_selected_custom_voice(self):
        it = self.custom_list_widget.currentItem()
        if not it:
            return
        vid = it.data(Qt.ItemDataRole.UserRole)
        items = [c for c in load_json(CUSTOM_VOICES_FILE) if c.get("id") != vid]
        save_json(CUSTOM_VOICES_FILE, items)
        self._load_voices_async()

    # ==================== DESIGN ====================
    def _design_voice(self, save_voice: bool):
        if not self._ensure_signed_in():
            return
        name = self.design_name_input.text().strip() or "Designed Voice"
        prompt = self.design_prompt_edit.toPlainText().strip()
        sample_txt = self.design_sample_edit.toPlainText().strip() or f"Hello, I am {name}."

        base_voice, params = design_voice_params(
            prompt=prompt,
            gender=self.design_gender.currentText(),
            age=self.design_age.currentText(),
            accent=self.design_accent.currentText(),
            pitch=self.d_pitch.value(),
            depth=self.d_depth.value(),
            speed=self.d_speed.value(),
            warmth=self.d_warm.value(),
            crispness=self.d_crisp.value(),
            reverb=self.d_reverb.isChecked(),
        )

        async def job():
            pid = uuid.uuid4().hex[:10]
            out_path = OUTPUTS_DIR / f"design_preview_{pid}.mp3"
            raw_tmp = OUTPUTS_DIR / f"_raw_{pid}.mp3"
            safe_v, eff_r, eff_p, _, _ = resolve_safe_edge_params(sample_txt, base_voice, params["rate"], params["pitch"])
            audio_bytes = await synth_raw_bytes(sample_txt, safe_v, eff_r, eff_p, 0)
            raw_tmp.write_bytes(audio_bytes)
            apply_dsp_to_mp3(
                raw_tmp,
                out_path,
                formant_shift=params["formantShift"],
                bass_db=params["bassDb"],
                treble_db=params["trebleDb"],
                reverb=params["reverb"],
            )
            raw_tmp.unlink(missing_ok=True)
            return out_path

        def on_done(out_path: Path):
            self._play_file(out_path, f"{name} (Designed)", sample_txt)
            if save_voice:
                vid = f"design_{uuid.uuid4().hex[:10]}"
                saved = {
                    "id": vid,
                    "kind": "designed",
                    "name": name,
                    "tagline": f"Designed ({params['gender']} • {params['accent']}): {prompt[:55]}",
                    **params,
                    "prompt": prompt,
                    "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                }
                items = load_json(CUSTOM_VOICES_FILE)
                items.insert(0, saved)
                save_json(CUSTOM_VOICES_FILE, items)
                self._load_voices_async()
                QMessageBox.information(self, "Saved", f"Saved designed voice '{name}'!")

        w = AsyncWorker(job)
        w.finished_data.connect(on_done)
        w.failed.connect(self._on_gen_failed)
        self.workers.append(w)
        w.start()

    # ==================== DIALOGUE ====================
    def _generate_dialogue(self):
        if not self._ensure_signed_in():
            return
        lines = []
        for _card, sp, vc, txt in self.dialogue_rows:
            t = txt.toPlainText().strip()
            if t:
                lines.append((sp.text().strip() or "Speaker", vc.currentData(), t))
        if not lines:
            return

        async def job():
            fid = uuid.uuid4().hex[:12]
            fname = f"dialogue_{fid}.mp3"
            out_path = OUTPUTS_DIR / fname
            parts = [OUTPUTS_DIR / f"_tmp_{fid}_{i}.mp3" for i in range(len(lines))]
            await asyncio.gather(*[synthesize_with_profile(t, v, parts[i]) for i, (_s, v, t) in enumerate(lines)])
            with out_path.open("wb") as merged:
                for p in parts:
                    merged.write(p.read_bytes())
                    p.unlink(missing_ok=True)
            return {
                "id": fid,
                "filename": fname,
                "audioUrl": f"/api/audio/{fname}",
                "text": " | ".join(f"{s}: {t}" for s, _v, t in lines),
                "voice": lines[0][1],
                "voiceLabel": f"Dialogue ({len(lines)} lines)",
                "rate": 0,
                "pitch": 0,
                "volume": 0,
                "mode": "dialogue",
                "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "sizeBytes": out_path.stat().st_size,
            }

        w = AsyncWorker(job)
        w.finished_data.connect(self._on_generated)
        w.failed.connect(self._on_gen_failed)
        self.workers.append(w)
        w.start()

    def _load_cloud_session(self) -> dict:
        if CLOUD_SESSION_FILE.exists():
            try:
                return json.loads(CLOUD_SESSION_FILE.read_text(encoding="utf-8"))
            except Exception:
                pass
        return {"cloudUrl": os.getenv("VOCALPULSE_CLOUD_URL", "").strip(), "token": "", "user": None}

    def _save_cloud_session(self) -> None:
        CLOUD_SESSION_FILE.write_text(json.dumps(self.cloud_session, indent=2), encoding="utf-8")
        if hasattr(self, "cloud_btn"):
            self.cloud_btn.setText(self._cloud_btn_label())

    def _cloud_btn_label(self) -> str:
        user = (self.cloud_session or {}).get("user")
        if user and user.get("name"):
            return f"Account: {user['name'][:15]}"
        return "Sign Up / Log In"

    def _open_cloud_account_dialog(self):
        dlg = QDialog(self)
        dlg.setWindowTitle("VocalPulse AI — Local Sign Up & OTP Verification")
        dlg.resize(450, 420)
        lay = QVBoxLayout(dlg)

        user = self.cloud_session.get("user")
        status_lbl = QLabel(
            f"Signed in as: {user['name']} ({user['email']})"
            if user
            else "Create a local account or log in with 6-digit OTP verification."
        )
        status_lbl.setWordWrap(True)
        lay.addWidget(status_lbl)

        lay.addWidget(QLabel("Full Name (for Sign Up):"))
        name_input = QLineEdit("")
        name_input.setPlaceholderText("Your Name")
        lay.addWidget(name_input)

        lay.addWidget(QLabel("Email Address:"))
        email_input = QLineEdit("")
        email_input.setPlaceholderText("name@gmail.com")
        lay.addWidget(email_input)

        lay.addWidget(QLabel("Password (min 4 chars):"))
        pw_input = QLineEdit("")
        pw_input.setEchoMode(QLineEdit.EchoMode.Password)
        pw_input.setPlaceholderText("Password")
        lay.addWidget(pw_input)

        otp_hint_lbl = QLabel("")
        otp_hint_lbl.setWordWrap(True)
        otp_hint_lbl.setStyleSheet("color: #6ee7b7; font-weight: 700;")
        otp_hint_lbl.setVisible(False)
        lay.addWidget(otp_hint_lbl)

        otp_lbl = QLabel("6-Digit OTP Verification Code:")
        otp_lbl.setVisible(False)
        lay.addWidget(otp_lbl)

        otp_input = QLineEdit("")
        otp_input.setMaxLength(6)
        otp_input.setPlaceholderText("Enter 6-digit OTP")
        otp_input.setVisible(False)
        lay.addWidget(otp_input)

        btn_row = QHBoxLayout()
        signup_btn = QPushButton("Send OTP (Sign Up)")
        signup_btn.setObjectName("PrimaryBtn")
        login_btn = QPushButton("Send OTP (Log In)")
        verify_btn = QPushButton("Verify OTP")
        verify_btn.setObjectName("PrimaryBtn")
        verify_btn.setVisible(False)
        signout_btn = QPushButton("Sign Out")
        signout_btn.setVisible(bool(user))
        close_btn = QPushButton("Close")
        btn_row.addWidget(signup_btn)
        btn_row.addWidget(login_btn)
        btn_row.addWidget(verify_btn)
        btn_row.addWidget(signout_btn)
        btn_row.addWidget(close_btn)
        lay.addLayout(btn_row)

        otp_state = {"challenge_id": ""}

        def start_otp(mode: str):
            try:
                res = backend_app.auth_manager.request_otp(
                    mode, name_input.text().strip(), email_input.text().strip(), pw_input.text()
                )
                otp_state["challenge_id"] = res["challengeId"]
                hint = res.get("devOtp")
                otp_hint_lbl.setText(
                    f"{res['message']} | Verification Code: {hint}" if hint else res["message"]
                )
                otp_hint_lbl.setVisible(True)
                otp_lbl.setVisible(True)
                otp_input.clear()
                otp_input.setVisible(True)
                verify_btn.setVisible(True)
            except Exception as exc:
                QMessageBox.warning(dlg, "OTP Request", getattr(exc, "detail", str(exc)))

        def on_verify_otp():
            if not otp_state["challenge_id"]:
                return
            try:
                res = backend_app.auth_manager.verify_otp(otp_state["challenge_id"], otp_input.text())
                u = res["user"]
                self.cloud_session["token"] = res["token"]
                self.cloud_session["user"] = u
                self._save_cloud_session()
                status_lbl.setText(f"OTP verified! Signed in as: {u['name']} ({u['email']})")
                otp_state["challenge_id"] = ""
                otp_hint_lbl.setVisible(False)
                otp_lbl.setVisible(False)
                otp_input.setVisible(False)
                verify_btn.setVisible(False)
                signout_btn.setVisible(True)
            except Exception as exc:
                QMessageBox.warning(dlg, "OTP Verification", getattr(exc, "detail", str(exc)))

        def on_signout():
            self.cloud_session["token"] = ""
            self.cloud_session["user"] = None
            self._save_cloud_session()
            status_lbl.setText("Signed out.")
            signout_btn.setVisible(False)

        close_btn.clicked.connect(dlg.accept)
        signup_btn.clicked.connect(lambda: start_otp("signup"))
        login_btn.clicked.connect(lambda: start_otp("login"))
        verify_btn.clicked.connect(on_verify_otp)
        signout_btn.clicked.connect(on_signout)
        dlg.exec()

    # ==================== HISTORY ====================
    def _refresh_history_list(self):
        self.history_list_widget.clear()
        for h in self.history:
            it = QListWidgetItem(f"[{h.get('voiceLabel', '')}] {h.get('text', '')[:85]}  ({h.get('createdAt', '')})")
            it.setData(Qt.ItemDataRole.UserRole, h)
            self.history_list_widget.addItem(it)

    def _play_selected_history(self):
        it = self.history_list_widget.currentItem()
        if not it:
            return
        h = it.data(Qt.ItemDataRole.UserRole)
        self._play_file(OUTPUTS_DIR / h["filename"], h["voiceLabel"], h["text"])

    def _delete_selected_history(self):
        it = self.history_list_widget.currentItem()
        if not it:
            return
        h = it.data(Qt.ItemDataRole.UserRole)
        p = OUTPUTS_DIR / h["filename"]
        if p.exists():
            p.unlink(missing_ok=True)
        self.history = [x for x in self.history if x.get("id") != h.get("id")]
        save_json(HISTORY_FILE, self.history)
        self._refresh_history_list()


def main():
    app = QApplication(sys.argv)
    app.setStyleSheet(DARK_QSS)
    win = VoxCraftDesktopApp()
    win.show()
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
