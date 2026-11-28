#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

SDK="$HOME/Android/Sdk"
BT="$SDK/build-tools/35.0.0"
PLATFORM="$SDK/platforms/android-35/android.jar"

rm -rf build
mkdir -p build/gen build/obj build/apk

"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link \
  -I "$PLATFORM" \
  --manifest AndroidManifest.xml \
  --java build/gen \
  -o build/unaligned.apk \
  build/res.zip

javac --release 11 \
  -cp "$PLATFORM" \
  -d build/obj \
  build/gen/tj/bobojon/app/R.java \
  src/tj/bobojon/app/MainActivity.java

"$BT/d8" --lib "$PLATFORM" --output build/apk build/obj/tj/bobojon/app/*.class

cp build/unaligned.apk build/unsigned.apk
(cd build/apk && zip -u ../unsigned.apk classes.dex)

"$BT/zipalign" -f -p 4 build/unsigned.apk build/aligned.apk

if [ ! -f debug.keystore ]; then
  keytool -genkeypair -v \
    -keystore debug.keystore \
    -storepass android \
    -alias androiddebugkey \
    -keypass android \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=Bobojon,O=Koujikin,C=TJ"
fi

mkdir -p ../public/downloads
"$BT/apksigner" sign \
  --ks debug.keystore \
  --ks-pass pass:android \
  --key-pass pass:android \
  --out ../public/downloads/Bobojon.apk \
  build/aligned.apk

ls -lh ../public/downloads/Bobojon.apk
