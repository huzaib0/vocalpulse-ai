# VocalPulse AI — Human Voice Studio (Android APK + Windows Laptop App)

Realistic human-like AI speech synthesis, Hindi & multilingual voices, instant voice cloning, AI voice design, and multi-speaker dialogue studio.

---

## Downloads (Windows & Android APK)

| Platform | Package | Download Link | Status / Notes |
| --- | --- | --- | --- |
| **Windows Laptop** | `VocalPulseAI.exe` | [**Download VocalPulseAI.exe (v1.0.0)**](https://github.com/huzaib0/vocalpulse-ai/releases/download/v1.0.0/VocalPulseAI.exe) | Ready — standalone desktop app (double-click to run) |
| **Windows Portable** | Source + Launcher | [`Launch-VocalPulse.bat`](Launch-VocalPulse.bat) | Clone repo and double-click launcher or run `desktop_app.py` |
| **Android Mobile** | `VocalPulseAI.apk` | [**Releases / APK Download**](https://github.com/huzaib0/vocalpulse-ai/releases/latest) · [**Actions Builds**](https://github.com/huzaib0/vocalpulse-ai/actions) | Built via [`mobile-android/`](mobile-android/) (`Build-APK.bat`) or GitHub Actions |
| **Mobile & Browser** | Instant Web App (PWA) | Open `http://<your-laptop-ip>:8010` | Tap **Add to Home Screen / Install App** in Chrome or Safari |

> [!TIP]
> **All Downloads Page:** https://github.com/huzaib0/vocalpulse-ai/releases

---

## 1. Windows Laptop App (`VocalPulseAI.exe`)
- **One-Click Download:** Download [**VocalPulseAI.exe**](https://github.com/huzaib0/vocalpulse-ai/releases/download/v1.0.0/VocalPulseAI.exe) from [GitHub Releases](https://github.com/huzaib0/vocalpulse-ai/releases/tag/v1.0.0) and double-click to launch.
- **Run from Source / VS Code:** Open the `voice-studio` folder in VS Code and press `Ctrl + Shift + B` or `F5` to start `desktop_app.py` or the local FastAPI server on port `8010`.

## 2. Android Mobile App (`VocalPulseAI.apk`)
- **GitHub Releases / Actions:** Download `VocalPulseAI.apk` from [**GitHub Releases**](https://github.com/huzaib0/vocalpulse-ai/releases) once built, or download the `VocalPulseAI-Mobile-Android-APK` artifact from [**GitHub Actions**](https://github.com/huzaib0/vocalpulse-ai/actions).
- **Publish APK Automatically via GitHub Actions:** Add [`.github/workflows/build-vocalpulse-apps.yml`](.github/workflows/build-vocalpulse-apps.yml) to GitHub Actions (via the GitHub web editor or `gh auth refresh -s workflow`) — every run builds `VocalPulseAI.apk` and `VocalPulseAI.exe` and uploads `VocalPulseAI.apk` to Release `v1.0.0`.
- **Build APK Locally (Windows):** Install JDK 17 + Android SDK and run [`mobile-android/Build-APK.bat`](mobile-android/Build-APK.bat) to generate `mobile-android/VocalPulseAI.apk`.
- **No-Install Mobile Option (PWA):** Connect your phone to the same Wi-Fi/hotspot as your laptop running VocalPulse AI, open `http://<your-laptop-ip>:8010`, and tap **Install App**.
