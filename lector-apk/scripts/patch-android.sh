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

# Permiso de vibración (respuesta háptica al tocar)
grep -q 'android.permission.VIBRATE' "$MANIFEST" || sed -i 's#</manifest>#    <uses-permission android:name="android.permission.VIBRATE" />\n</manifest>#' "$MANIFEST"

# Barras del sistema (hora y navegación) en negro, para que el tema oscuro no deje franjas grises
STYLES="$RES/values/styles.xml"
grep -q 'android:navigationBarColor' "$STYLES" || python3 - "$STYLES" <<'PY'
import sys
p = sys.argv[1]; s = open(p, encoding='utf-8').read()
a = '<item name="android:background">@null</item>'
assert s.count(a) == 1, 'cambió la plantilla de estilos'
s = s.replace(a, a + """
        <item name="android:statusBarColor">#000000</item>
        <item name="android:navigationBarColor">#000000</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowBackground">@android:color/black</item>""")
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
