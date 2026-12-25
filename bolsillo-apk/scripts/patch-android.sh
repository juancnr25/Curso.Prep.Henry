#!/usr/bin/env bash
# Ajusta el proyecto Android que genera "npx cap add android": íconos, splash, Compartir, accesos directos, permisos, versión y firma
set -euo pipefail
cd "$(dirname "$0")/.."
RES=android/app/src/main/res
MANIFEST=android/app/src/main/AndroidManifest.xml
JAVA=android/app/src/main/java/com/jc/bolsillo

# Íconos y splash propios (se quita el ícono adaptativo por defecto de Capacitor)
rm -rf "$RES/mipmap-anydpi-v26"
for d in android-res/*/; do d="${d%/}"
  mkdir -p "$RES/$(basename "$d")"
  cp "$d"/*.png "$RES/$(basename "$d")/"
done

# Actividad que recibe vouchers compartidos y accesos directos
cp native/MainActivity.java native/NotifListener.java native/BolsilloNativePlugin.java "$JAVA/"
mkdir -p "$RES/xml" && cp native/xml/shortcuts.xml "$RES/xml/shortcuts.xml"

python3 - <<'PY'
import re
m = 'android/app/src/main/AndroidManifest.xml'
s = open(m, encoding='utf-8').read()
if 'android.intent.action.SEND' not in s:
    extra = """</intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>
            <meta-data android:name="android.app.shortcuts" android:resource="@xml/shortcuts" />"""
    s = s.replace('</intent-filter>', extra, 1)
perms = ['android.permission.VIBRATE', 'android.permission.CAMERA', 'android.permission.POST_NOTIFICATIONS', 'android.permission.USE_BIOMETRIC']
if 'NotifListener' not in s:
    s = s.replace('</application>', '''    <service android:name=".NotifListener" android:label="Bolsillo: pagos de Yape y bancos" android:exported="true"
            android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE">
            <intent-filter><action android:name="android.service.notification.NotificationListenerService" /></intent-filter>
        </service>
    </application>''', 1)
for p in perms:
    if p not in s:
        s = s.replace('</manifest>', f'    <uses-permission android:name="{p}" />\n</manifest>')
if 'android.hardware.camera' not in s:
    s = s.replace('</manifest>', '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n</manifest>')
s = s.replace('android:screenOrientation="portrait"', '')
s = s.replace('android:name=".MainActivity"', 'android:name=".MainActivity"\n            android:screenOrientation="portrait"', 1)
open(m, 'w', encoding='utf-8').write(s)

st = 'android/app/src/main/res/values/strings.xml'
s = open(st, encoding='utf-8').read()
if 'sc_voucher' not in s:
    s = s.replace('</resources>', '    <string name="sc_voucher">Subir voucher</string>\n    <string name="sc_efectivo">Gasto en efectivo</string>\n    <string name="sc_comprar">¿Lo compro?</string>\n</resources>')
open(st, 'w', encoding='utf-8').write(s)

sy = 'android/app/src/main/res/values/styles.xml'
s = open(sy, encoding='utf-8').read()
bars = '\n        <item name="android:statusBarColor">#000000</item>\n        <item name="android:navigationBarColor">#000000</item>\n        <item name="android:windowLightStatusBar">false</item>'
if 'android:statusBarColor' not in s:
    s = re.sub(r'(<style name="AppTheme\.NoActionBar"[^>]*>)', r'\1' + bars, s)
    s = re.sub(r'(<style name="AppTheme\.NoActionBarLaunch"[^>]*>)', r'\1' + bars, s)
open(sy, 'w', encoding='utf-8').write(s)
PY

# Huella (androidx.biometric)
if ! grep -q "androidx.biometric" android/app/build.gradle; then
  python3 - <<'PY'
p = 'android/app/build.gradle'
s = open(p, encoding='utf-8').read()
s = s.replace("dependencies {", "dependencies {\n    implementation \"androidx.biometric:biometric:1.1.0\"", 1)
open(p, 'w', encoding='utf-8').write(s)
PY
fi

# Versión: versionName desde package.json, versionCode crece con cada compilación
VNAME=$(python3 -c "import json;print(json.load(open('package.json'))['version'])")
VCODE=${VERSION_CODE:-1}
sed -i -E "s/versionCode [0-9]+/versionCode ${VCODE}/; s/versionName \"[^\"]*\"/versionName \"${VNAME}\"/" android/app/build.gradle
echo "Versión ${VNAME} (${VCODE})"

# Firma fija: cada APK nueva se instala encima de la anterior sin perder tus datos
if ! grep -q "bolsillo-signing" android/app/build.gradle; then
  python3 - <<'PY'
p = 'android/app/build.gradle'
s = open(p, encoding='utf-8').read()
block = """android {
    // bolsillo-signing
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
