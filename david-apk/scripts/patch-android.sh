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
mkdir -p "$JAVA" && cp native/MainActivity.java "$JAVA/MainActivity.java"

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
