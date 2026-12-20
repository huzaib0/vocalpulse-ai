# VoxCraft AI — Human Voice Studio (Desktop & Android)

## 1. Windows Desktop App (Ready to Use)
- Double-click `dist\VoxCraftAI.exe` (no browser required).
- Open in VS Code and press `Ctrl + Shift + B` or `F5` to run/debug `desktop_app.py`.

## 2. Android APK (`mobile-android/`)
The native Capacitor Android project is generated in `mobile-android\android\`.
Because Java JDK 17 / Android SDK are not installed on this PC yet, you can build `VoxCraftAI.apk` in either of two ways:

### Option A — Free Cloud Build (GitHub Actions, No Android Studio Needed)
1. Push this repository to GitHub (the workflow `.github/workflows/build-voxcraft-apk.yml` is already included).
2. In GitHub → **Actions** → **Build VoxCraft AI Android APK** → click **Run workflow** (or push any commit).
3. Download the compiled `VoxCraftAI-Android-APK` (`app-debug.apk`) artifact directly onto your Android phone and install it.

### Option B — Local Windows Build
1. Install **Android Studio** (or **Java JDK 17 + Android SDK**).
2. Double-click `mobile-android\Build-APK.bat` to generate `mobile-android\VoxCraftAI.apk`.

### Connecting the Android App to Your Voice Engine
Keep the voice server running on your laptop (`Launch-VoxCraft.bat` or VS Code task `Run VoxCraft Mobile/LAN Server`), then in the Android app tap **Get App** and set your laptop's Wi-Fi URL (e.g. `http://10.189.62.166:8010`).
