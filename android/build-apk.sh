#!/usr/bin/env bash
# Builds an APK that wraps the same web files in a WebView, without Gradle.
# Needs: ANDROID_HOME with platforms;android-35 and build-tools;35.0.0, plus a JDK.
# Usage: KS=path/to/release.keystore KS_PASS=... [VERSION_CODE=n VERSION_NAME=x] ./android/build-apk.sh
# CI (.github/workflows/release.yml) runs this on every push to main.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); SDK=${ANDROID_HOME:-/opt/android-sdk}
BT=$SDK/build-tools/35.0.0; JAR=$SDK/platforms/android-35/android.jar
OUT=$(mktemp -d); M=$ROOT/android/app/src/main
mkdir -p "$OUT/assets" "$OUT/classes" "$OUT/dex"
cp "$ROOT"/{index.html,katex.min.js,render.js,app.js,calc-worker.js,viewer.html,viewer.js,icon.svg,manifest.webmanifest} "$OUT/assets/"
"$BT/aapt2" link -o "$OUT/base.apk" -I "$JAR" --manifest "$M/AndroidManifest.xml" -A "$OUT/assets" \
  --min-sdk-version 26 --target-sdk-version 35 --version-code "${VERSION_CODE:-1}" --version-name "${VERSION_NAME:-1.0}"
javac --release 17 -cp "$JAR" -d "$OUT/classes" "$M"/java/tw/ecc/examai/*.java
"$BT/d8" --min-api 26 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
cp "$OUT/base.apk" "$OUT/unsigned.apk"; (cd "$OUT/dex" && zip -q -j ../unsigned.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
"$BT/apksigner" sign --ks "${KS:?set KS}" --ks-pass "pass:${KS_PASS:?set KS_PASS}" --out "$ROOT/ExamAI.apk" "$OUT/aligned.apk"
echo "Built $ROOT/ExamAI.apk"
