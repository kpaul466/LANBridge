# LANBridge

Zero-config local network (LAN) and QR-paired peer-to-peer file transfer system combining a static **GitHub Pages** web portal, a native **Android Kotlin + Jetpack Compose** app, and an automated **GitHub Actions** APK release pipeline.

## Repository Structure

```text
lanbridge-share/
├── .github/
│   └── workflows/
│       └── build-apk.yml        # Builds, signs, and publishes app-release.apk to Releases
├── docs/
│   ├── index.html               # GitHub Pages static web portal
│   ├── style.css                # Cyber-Minimalist Glass & Slate styles
│   └── app.js                   # Dynamic repo detection, QR intent URI, Trystero WebRTC P2P
├── android/
│   ├── build.gradle.kts
│   ├── settings.gradle.kts
│   ├── gradle.properties
│   └── app/
│       ├── build.gradle.kts
│       └── src/main/
│           ├── AndroidManifest.xml
│           └── java/com/lanbridge/share/
│               ├── MainActivity.kt          # Deep links, onboarding, radar UI, transfer history
│               ├── LanDiscoveryEngine.kt    # MulticastLock + NsdManager (_lanbridge._tcp.)
│               ├── SocketTransferManager.kt # ServerSocket, 64 KB binary framing, MediaStore
│               ├── QrScannerScreen.kt       # CameraX + ML Kit QR scanner
│               └── ui/theme/Theme.kt        # Material 3 Glass & Slate theme
└── README.md
```

## Quick Start: Enable GitHub Pages & Build the First APK

### 1. Push to GitHub
Create a new GitHub repository (for example, `lanbridge-share`) and push this codebase to the `main` branch:

```bash
git init
git add .
git commit -m "Initial LANBridge release"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
git push -u origin main
```

### 2. Trigger & Verify the First APK Build
Pushing to `main` automatically runs **Build & Publish LANBridge Android APK** (`.github/workflows/build-apk.yml`).

1. Open the **Actions** tab in your GitHub repository.
2. Wait for `Build & Publish LANBridge Android APK` to complete (or click **Run workflow** manually).
3. Once complete, your signed APK is permanently published at:
   `https://github.com/<YOUR_USERNAME>/<YOUR_REPO>/releases/latest/download/app-release.apk`

> **Optional Persistent Signing Key:** By default, the workflow generates a valid PKCS12 signing keystore on the fly so the very first build installs cleanly on Android. To keep identical signatures across updates, add repository secrets `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, and `KEY_PASSWORD`.

### 3. Enable GitHub Pages (Single-Page QR Homepage)
1. Go to **Settings → Pages** in your GitHub repository.
2. Under **Build and deployment → Source**, pick **either**:
   - **GitHub Actions** (recommended — `.github/workflows/deploy-pages.yml` automatically deploys `/docs` on every push to `main`), **or**
   - **Deploy from a branch** → Branch **`main`** → Folder **`/docs`** (the exported ZIP also includes a root `index.html` redirect so even `/(root)` opens `/docs/` automatically).
3. Visit `https://<YOUR_USERNAME>.github.io/<YOUR_REPO>/` to see the single-page QR pairing portal.

`docs/app.js` automatically detects your GitHub username and repository name from `window.location` and links to your `latest` GitHub Release APK:
- If **LANBridge** is installed on the phone, scanning opens the app directly into the paired room.
- If **LANBridge** is not installed, Android Chrome automatically downloads `app-release.apk` from your `latest` GitHub Release.

## Deploy on Cloudflare Workers (Edge PWA + Durable Objects Relay)

For the fastest, private, zero-drop relay (instead of public MQTT/SSE relays), deploy this repository directly to **Cloudflare Workers** (compatible with the free plan via SQLite-backed Hibernatable Durable Objects):

```bash
npx wrangler login
npx wrangler deploy
```

What gets deployed automatically:
- **Static PC PWA Portal** served from `./docs` at `https://<your-worker>.workers.dev/`
- **Durable Objects WebSocket Room Relay** at `wss://<your-worker>.workers.dev/ws?room=<ROOM>` with instant presence replay and automatic disconnect cleanup
- **GitHub Actions APK Edge Proxy (`/api/apk` & `/api/release`)**: Set `GITHUB_REPO = "<YOUR_USERNAME>/<YOUR_REPO>"` under `[vars]` in `wrangler.toml` (or in Cloudflare Dashboard → Workers → Settings → Variables) before deploying. Every QR scan and Download APK button will stream the signed `app-release.apk` directly from your GitHub Actions Releases through Cloudflare's edge (immune to mobile ISP DNS issues with `github.com`).
- **Auto-Detection (`/api/health`)**: Opening your `*.workers.dev` URL automatically enables the Cloudflare Worker relay, loads your `GITHUB_REPO`, and embeds both into the QR code so Android downloads or updates immediately on scan.

