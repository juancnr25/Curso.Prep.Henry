#!/usr/bin/env bash
# Ajusta el proyecto Android que genera "npx cap add android": íconos, código propio, permisos, versión y firma fija
set -euo pipefail
cd "$(dirname "$0")/.."
RES=android/app/src/main/res
JAVA=android/app/src/main/java/com/jc/lector

# Íconos, textos y accesos directos propios. La pantalla de carga por defecto de Capacitor no se usa.
rm -rf "$RES/mipmap-anydpi-v26" "$RES"/mipmap-*/ic_launcher_foreground.png
find "$RES" -name 'splash.png' -delete
for d in android-res/*/; do d="${d%/}"
  mkdir -p "$RES/$(basename "$d")"
  cp "$d"/* "$RES/$(basename "$d")/"
done

# Código propio: ventana, botones de volumen, brillo, abrir archivos y lectura en voz alta
mkdir -p "$JAVA" && cp android-src/*.java "$JAVA/"

python3 - <<'PY'
import re
# ---- manifiesto
p = 'android/app/src/main/AndroidManifest.xml'; s = open(p, encoding='utf-8').read()
def cambia(a, b):
    global s
    assert s.count(a) == 1, ('cambió la plantilla de Capacitor', a, s.count(a)); s = s.replace(a, b)
if 'VozServicio' not in s:
    tipos = ['application/epub+zip', 'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain', 'text/markdown', 'text/x-markdown', 'text/html', 'application/xhtml+xml']
    T = '\n'.join(f'                <data android:mimeType="{t}" />' for t in tipos)
    cambia('android:launchMode="singleTask"', 'android:launchMode="singleTask"\n            android:windowSoftInputMode="adjustResize"')
    i = s.index('</intent-filter>') + len('</intent-filter>')
    s = s[:i] + f"""

            <!-- "Abrir con" y "Compartir" desde otras apps -->
            <intent-filter android:label="@string/app_name">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:scheme="content" />
                <data android:scheme="file" />
{T}
            </intent-filter>
            <intent-filter android:label="@string/app_name">
                <action android:name="android.intent.action.SEND" />
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
{T}
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:scheme="lector" />
            </intent-filter>
            <meta-data android:name="android.app.shortcuts" android:resource="@xml/atajos" />""" + s[i:]
    cambia('    </application>', """
        <service android:name=".VozServicio" android:exported="false" android:foregroundServiceType="mediaPlayback" />
    </application>

    <!-- Motores de voz instalados -->
    <queries>
        <intent>
            <action android:name="android.intent.action.TTS_SERVICE" />
        </intent>
    </queries>""")
    for x in ('VIBRATE', 'WAKE_LOCK', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK'):
        if f'permission.{x}"' not in s: s = s.replace('</manifest>', f'    <uses-permission android:name="android.permission.{x}" />\n</manifest>')
    open(p, 'w', encoding='utf-8').write(s)

# ---- estilos: arranque y barras en negro
p = 'android/app/src/main/res/values/styles.xml'; s = open(p, encoding='utf-8').read()
if 'windowSplashScreenBackground' not in s:
    cambia('<item name="android:background">@drawable/splash</item>', """<item name="windowSplashScreenBackground">@android:color/black</item>
        <item name="windowSplashScreenAnimatedIcon">@drawable/ic_frente</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
        <item name="android:windowBackground">@android:color/black</item>
        <item name="android:statusBarColor">@android:color/transparent</item>
        <item name="android:navigationBarColor">@android:color/transparent</item>
        <item name="android:forceDarkAllowed">false</item>""")
    cambia('<item name="android:background">@null</item>', """<item name="android:background">@null</item>
        <item name="android:windowBackground">@android:color/black</item>
        <item name="android:statusBarColor">@android:color/transparent</item>
        <item name="android:navigationBarColor">@android:color/transparent</item>
        <item name="android:forceDarkAllowed">false</item>
        <item name="android:windowLightStatusBar">false</item>""")
    open(p, 'w', encoding='utf-8').write(s)
PY

# Versión: versionName desde package.json, versionCode crece con cada compilación
VNAME=$(python3 -c "import json;print(json.load(open('package.json'))['version'])")
VCODE=${VERSION_CODE:-1}
sed -i -E "s/versionCode [0-9]+/versionCode ${VCODE}/; s/versionName \"[^\"]*\"/versionName \"${VNAME}\"/" android/app/build.gradle
echo "Versión ${VNAME} (${VCODE})"

# Firma fija: cada APK nueva se instala encima de la anterior sin perder tus libros
if ! grep -q "lector-signing" android/app/build.gradle; then
  python3 - <<'PY'
p = 'android/app/build.gradle'
s = open(p, encoding='utf-8').read()
block = """android {
    // lector-signing
    signingConfigs {
        debug {
            storeFile file("../../signing/debug.keystore")
            storePassword "android"
            keyAlias "androiddebugkey"
            keyPassword "android"
        }
    }
"""
s = s.replace("android {\n", block, 1)
open(p, 'w', encoding='utf-8').write(s)
PY
fi
echo "Parche Android aplicado"
