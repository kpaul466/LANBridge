import buildApkYml from '../../.github/workflows/build-apk.yml?raw';
import deployPagesYml from '../../.github/workflows/deploy-pages.yml?raw';
import docsIndexHtml from '../../docs/index.html?raw';
import docsStyleCss from '../../docs/style.css?raw';
import docsAppJs from '../../docs/app.js?raw';
import docsNojekyll from '../../docs/.nojekyll?raw';
import androidSettingsGradle from '../../android/settings.gradle.kts?raw';
import androidRootGradle from '../../android/build.gradle.kts?raw';
import androidGradleProperties from '../../android/gradle.properties?raw';
import androidAppGradle from '../../android/app/build.gradle.kts?raw';
import androidProguard from '../../android/app/proguard-rules.pro?raw';
import androidManifest from '../../android/app/src/main/AndroidManifest.xml?raw';
import androidFilePathsXml from '../../android/app/src/main/res/xml/file_paths.xml?raw';
import androidStringsXml from '../../android/app/src/main/res/values/strings.xml?raw';
import androidThemesXml from '../../android/app/src/main/res/values/themes.xml?raw';
import androidLauncherBg from '../../android/app/src/main/res/drawable/ic_launcher_background.xml?raw';
import androidLauncherFg from '../../android/app/src/main/res/drawable/ic_launcher_foreground.xml?raw';
import androidLauncherIcon from '../../android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml?raw';
import androidLauncherRound from '../../android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml?raw';
import mainActivityKt from '../../android/app/src/main/java/com/lanbridge/share/MainActivity.kt?raw';
import lanDiscoveryEngineKt from '../../android/app/src/main/java/com/lanbridge/share/LanDiscoveryEngine.kt?raw';
import socketTransferManagerKt from '../../android/app/src/main/java/com/lanbridge/share/SocketTransferManager.kt?raw';
import webBridgeEngineKt from '../../android/app/src/main/java/com/lanbridge/share/WebBridgeEngine.kt?raw';
import appUpdateManagerKt from '../../android/app/src/main/java/com/lanbridge/share/AppUpdateManager.kt?raw';
import qrScannerScreenKt from '../../android/app/src/main/java/com/lanbridge/share/QrScannerScreen.kt?raw';
import themeKt from '../../android/app/src/main/java/com/lanbridge/share/ui/theme/Theme.kt?raw';
import readmeMd from '../../README.md?raw';

export interface RepoFileEntry {
  path: string;
  category: 'GitHub Pages Web' | 'Android Kotlin & Compose' | 'CI/CD & Docs';
  language: string;
  summary: string;
  content: string;
}

export const REPO_FILES: RepoFileEntry[] = [
  {
    path: '.github/workflows/build-apk.yml',
    category: 'CI/CD & Docs',
    language: 'yaml',
    summary: 'Automated JDK 17 + Android SDK 35 APK builder with monotonic versionCode, version.json, and GitHub Releases publisher.',
    content: buildApkYml,
  },
  {
    path: '.github/workflows/deploy-pages.yml',
    category: 'CI/CD & Docs',
    language: 'yaml',
    summary: 'Automated GitHub Actions deployment of /docs portal to GitHub Pages.',
    content: deployPagesYml,
  },
  {
    path: 'README.md',
    category: 'CI/CD & Docs',
    language: 'markdown',
    summary: 'Deployment instructions for GitHub Pages and automated APK releases.',
    content: readmeMd,
  },
  {
    path: 'docs/index.html',
    category: 'GitHub Pages Web',
    language: 'html',
    summary: 'WhatsApp Web style split-pane GitHub Pages portal with QR sidebar, Connected Devices list, and file bubble stream.',
    content: docsIndexHtml,
  },
  {
    path: 'docs/style.css',
    category: 'GitHub Pages Web',
    language: 'css',
    summary: 'Full-viewport WhatsApp Web split layout in Cyber-Minimalist Glass & Slate aesthetic.',
    content: docsStyleCss,
  },
  {
    path: 'docs/app.js',
    category: 'GitHub Pages Web',
    language: 'javascript',
    summary: 'QR renderer, dual WebRTC + BroadcastChannel discovery, saved file history, and post-scan Android update push.',
    content: docsAppJs,
  },
  {
    path: 'docs/.nojekyll',
    category: 'GitHub Pages Web',
    language: 'text',
    summary: 'Disables Jekyll processing on GitHub Pages so static files serve immediately.',
    content: docsNojekyll,
  },
  {
    path: 'android/settings.gradle.kts',
    category: 'Android Kotlin & Compose',
    language: 'kotlin',
    summary: 'Gradle plugin & repository configuration for LANBridge.',
    content: androidSettingsGradle,
  },
  {
    path: 'android/build.gradle.kts',
    category: 'Android Kotlin & Compose',
    language: 'kotlin',
    summary: 'Root Android Gradle Plugin 8.7.3 & Kotlin 2.0.21 Compose compiler declarations.',
    content: androidRootGradle,
  },
  {
    path: 'android/gradle.properties',
    category: 'Android Kotlin & Compose',
    language: 'properties',
    summary: 'JVM memory, parallel builds, caching, and AndroidX settings.',
    content: androidGradleProperties,
  },
  {
    path: 'android/app/build.gradle.kts',
    category: 'Android Kotlin & Compose',
    language: 'kotlin',
    summary: 'App module targeting API 26–35 with CI versionCode/versionName, Material 3, CameraX, ML Kit, and DocumentFile.',
    content: androidAppGradle,
  },
  {
    path: 'android/app/proguard-rules.pro',
    category: 'Android Kotlin & Compose',
    language: 'text',
    summary: 'Keep rules for ML Kit Barcode Scanning and CameraX.',
    content: androidProguard,
  },
  {
    path: 'android/app/src/main/AndroidManifest.xml',
    category: 'Android Kotlin & Compose',
    language: 'xml',
    summary: 'Permissions, FileProvider for APK updates, lanbridge://pair deep link, and Android Share Sheet filters.',
    content: androidManifest,
  },
  {
    path: 'android/app/src/main/res/xml/file_paths.xml',
    category: 'Android Kotlin & Compose',
    language: 'xml',
    summary: 'FileProvider cache path configuration for launching downloaded APK updates.',
    content: androidFilePathsXml,
  },
  {
    path: 'android/app/src/main/java/com/lanbridge/share/MainActivity.kt',
    category: 'Android Kotlin & Compose',
    language: 'kotlin',
    summary: 'Deep link & Share Sheet handler, WebRTC bridge, auto-update banner, custom receive folder, file selectors, and history.',
    content: mainActivityKt,
  },
  {
    path: 'android/app/src/main/java/com/lanbridge/share/WebBridgeEngine.kt',
    category: 'Android Kotlin & Compose',
    language: 'kotlin',
    summary: 'Embedded Trystero WebRTC bridge connecting the Android app directly into the desktop browser room after scanning QR.',
    content: webBridgeEngineKt,
  },
  {
    path: 'android/app/src/main/java/com/lanbridge/share/AppUpdateManager.kt',
    category: 'Android Kotlin & Compose',
    language: 'kotlin',
    summary: 'Checks installed versionCode after scanning QR or WebRTC push, downloads newer APK, and launches system installer.',
    content: appUpdateManagerKt,
  },
  {
    path: 'android/app/src/main/java/com/lanbridge/share/LanDiscoveryEngine.kt',
    category: 'Android Kotlin & Compose',
    language: 'kotlin',
    summary: 'MulticastLock + NsdManager mDNS broadcasting and peer resolution for _lanbridge._tcp.',
    content: lanDiscoveryEngineKt,
  },
  {
    path: 'android/app/src/main/java/com/lanbridge/share/SocketTransferManager.kt',
    category: 'Android Kotlin & Compose',
    language: 'kotlin',
    summary: 'Embedded ServerSocket, 64 KB binary framing, manual SAF receive folder, WebRTC receive hooks, and saved history.',
    content: socketTransferManagerKt,
  },
  {
    path: 'android/app/src/main/java/com/lanbridge/share/QrScannerScreen.kt',
    category: 'Android Kotlin & Compose',
    language: 'kotlin',
    summary: 'CameraX + ML Kit QR scanner parsing room code, GitHub repo, and latest APK version metadata.',
    content: qrScannerScreenKt,
  },
  {
    path: 'android/app/src/main/java/com/lanbridge/share/ui/theme/Theme.kt',
    category: 'Android Kotlin & Compose',
    language: 'kotlin',
    summary: 'Material 3 Cyber-Minimalist Glass & Slate palette, typography, and rounded shapes.',
    content: themeKt,
  },
  {
    path: 'android/app/src/main/res/values/strings.xml',
    category: 'Android Kotlin & Compose',
    language: 'xml',
    summary: 'Android string resources.',
    content: androidStringsXml,
  },
  {
    path: 'android/app/src/main/res/values/themes.xml',
    category: 'Android Kotlin & Compose',
    language: 'xml',
    summary: 'Dark Obsidian window & system bar theme.',
    content: androidThemesXml,
  },
  {
    path: 'android/app/src/main/res/drawable/ic_launcher_background.xml',
    category: 'Android Kotlin & Compose',
    language: 'xml',
    summary: 'Adaptive icon background vector.',
    content: androidLauncherBg,
  },
  {
    path: 'android/app/src/main/res/drawable/ic_launcher_foreground.xml',
    category: 'Android Kotlin & Compose',
    language: 'xml',
    summary: 'Adaptive icon foreground signal vector.',
    content: androidLauncherFg,
  },
  {
    path: 'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
    category: 'Android Kotlin & Compose',
    language: 'xml',
    summary: 'Adaptive launcher icon definition.',
    content: androidLauncherIcon,
  },
  {
    path: 'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml',
    category: 'Android Kotlin & Compose',
    language: 'xml',
    summary: 'Adaptive round launcher icon definition.',
    content: androidLauncherRound,
  },
];
