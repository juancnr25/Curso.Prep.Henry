#!/usr/bin/env bash
# Ajusta el proyecto Android que genera "npx cap add android": íconos, splash, permisos, versión y firma fija
set -euo pipefail
cd "$(dirname "$0")/.."
RES=android/app/src/main/res
MANIFEST=android/app/src/main/AndroidManifest.xml

# Íconos y splash propios (se quita el ícono adaptativo por defecto de Capacitor)
rm -rf "$RES/mipmap-anydpi-v26"
for d in android-res/*/; do d="${d%/}"
  mkdir -p "$RES/$(basename "$d")"
  cp "$d"/*.png "$RES/$(basename "$d")/"
done

# Actividad propia: fija el zoom de texto en 100 % (MIUI agranda las letras del WebView)
JAVA=android/app/src/main/java/com/jc/david
mkdir -p "$JAVA" && cp native/*.java "$JAVA/"

# Ícono de los avisos y accesos directos (mantener presionado el ícono de David)
mkdir -p "$RES/drawable" "$RES/xml" "$RES/values"
cp native-res/ic_stat_david.xml "$RES/drawable/"
cp native-res/shortcuts.xml "$RES/xml/shortcuts.xml"
cp native-res/strings_david.xml "$RES/values/strings_david.xml"

# «Compartir → David» desde otras apps
python3 - "$MANIFEST" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
if 'android.intent.action.SEND' not in s:
    types = ['image/*', 'text/*', 'application/pdf',
             'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
             'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
             'application/vnd.openxmlformats-officedocument.presentationml.presentation']
    data = ''.join(f'                <data android:mimeType="{t}" />\n' for t in types)
    block = ''.join(f'''
            <intent-filter>
                <action android:name="android.intent.action.{a}" />
                <category android:name="android.intent.category.DEFAULT" />
{data}            </intent-filter>
''' for a in ('SEND', 'SEND_MULTIPLE'))
    block += '            <meta-data android:name="android.app.shortcuts" android:resource="@xml/shortcuts" />\n'
    assert s.count('</activity>') == 1, 'se esperaba una sola actividad'
    s = s.replace('</activity>', block + '        </activity>', 1)
    open(p, 'w', encoding='utf-8').write(s)
PY

# Permisos: vibración (háptica) y micrófono (dictado por voz)
for p in android.permission.VIBRATE android.permission.RECORD_AUDIO android.permission.MODIFY_AUDIO_SETTINGS; do
  grep -q "$p" "$MANIFEST" || sed -i "s#</manifest>#    <uses-permission android:name=\"$p\" />\n</manifest>#" "$MANIFEST"
done

# Versión: versionName desde package.json, versionCode crece con cada compilación
VNAME=$(python3 -c "import json;print(json.load(open('package.json'))['version'])")
VCODE=${VERSION_CODE:-1}
sed -i -E "s/versionCode [0-9]+/versionCode ${VCODE}/; s/versionName \"[^\"]*\"/versionName \"${VNAME}\"/" android/app/build.gradle
echo "Versión ${VNAME} (${VCODE})"

# Firma fija: cada APK nueva se instala encima de la anterior sin perder tus conversaciones
if ! grep -q "david-signing" android/app/build.gradle; then
  python3 - <<'PY'
p = 'android/app/build.gradle'
s = open(p, encoding='utf-8').read()
block = """android {
    // david-signing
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
