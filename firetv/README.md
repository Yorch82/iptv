# Butaca TV — contenedor Android TV / Fire TV

App Android mínima (WebView a pantalla completa) que carga la PWA de Butaca servida por el
proxy local del PC. Pensada para mandos a distancia: las flechas usan la navegación espacial
de la propia web, OK pulsa el elemento enfocado, Atrás cierra el reproductor/modales o vuelve
atrás, y se mantiene la pantalla encendida.

- Paquete: `com.butaca.tv` · etiqueta **Butaca** · minSdk 24 · targetSdk 30.
- URL por defecto: `http://192.168.1.39:8787/` (se puede cambiar sin recompilar):
  `adb shell am start -n com.butaca.tv/.MainActivity --es url http://NUEVA_IP:8787/`
- Requiere que el PC tenga Butaca en marcha con `HOST=0.0.0.0` (ver `.env`) para que el Fire TV
  llegue a `http://<IP-del-PC>:8787`.
- La web funciona en contexto no seguro (HTTP en la red local): la caja fuerte usa
  `@noble/ciphers` (AES-256-GCM compatible con WebCrypto) y los UUID tienen alternativa a
  `crypto.randomUUID`.

## Compilar e instalar (Windows, sin Android Studio)

Herramientas necesarias (fuera del repo): JDK 17+ (`javac`, `keytool`), Android `build-tools`
(probado con 34.0.0: `aapt2`, `d8`, `zipalign`, `apksigner`) y `android.jar` de la plataforma 33.

```powershell
# 1) Recursos y manifiesto
aapt2 compile --dir firetv/res -o build/res.zip
aapt2 link -o build/base.apk -I android.jar --manifest firetv/AndroidManifest.xml `
  --java build/gen --min-sdk-version 24 --target-sdk-version 30 build/res.zip

# 2) Java → DEX (d8 necesita -parameters con JDK 21 para clases anónimas)
javac --release 8 -parameters -classpath android.jar -d build/classes firetv/src/com/butaca/tv/MainActivity.java
d8 --lib android.jar --min-api 24 --output build/dex build/classes/com/butaca/tv/*.class

# 3) Añadir classes.dex al APK, alinear y firmar
#    (copiar base.apk → unsigned.apk, añadir classes.dex con zip, zipalign -f 4 y apksigner sign)
keytool -genkeypair -keystore build/butaca.keystore -storepass butaca123 -keypass butaca123 `
  -alias butaca -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Butaca, O=Butaca, C=ES"
apksigner sign --ks build/butaca.keystore --ks-pass pass:butaca123 --key-pass pass:butaca123 `
  --ks-key-alias butaca --out build/butaca-tv.apk build/aligned.apk

# 4) Instalar en el Fire TV (con depuración ADB activada y autorizada)
adb connect 192.168.1.36:5555
adb install -r build/butaca-tv.apk
adb shell am start -n com.butaca.tv/.MainActivity
```

El APK firmado de la instalación actual se deja en `scripts/out/butaca-tv.apk` (no versionado).
