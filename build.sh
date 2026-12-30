#!/bin/bash
# バスケ TOタイマー 手動ビルド（Gradle使用不可のため。~/TOOLS.md 参照）
# aapt2 compile/link → Kotlin → d8 → APK（デバッグ署名）＋ AAB（upload署名、Play内部テスト用）
# 広告は未登録のため依存なし（入れる場合は設定画面の下部のみ、他アプリと同じ方式で追加）
set -euo pipefail

export JAVA_HOME="$HOME/tools/jdk17"
export PATH="$JAVA_HOME/bin:$PATH"
SDK="$HOME/android-sdk"
BT="$SDK/build-tools/34.0.0"
ANDROID_JAR="$SDK/platforms/android-36/android.jar"
APKBUILD="$HOME/tools/dl/apkbuild"
BUNDLETOOL="$HOME/tools/dl/bundletool-all-1.17.2.jar"
PROJ="$HOME/workspace/to-timer-android"
SRC="$PROJ/app/src/main"
WORK="$PROJ/build-work"
VERSION_CODE=1
VERSION_NAME="1.0"
OUT_APK="$PROJ/to-timer-v${VERSION_CODE}.apk"
OUT_AAB="$PROJ/to-timer-v${VERSION_CODE}.aab"

rm -rf "$WORK"
mkdir -p "$WORK/gen" "$WORK/dex" "$WORK/classes"

LINK_ARGS=(
  --manifest "$SRC/AndroidManifest.xml"
  -I "$ANDROID_JAR"
  -A "$SRC/assets"
  --min-sdk-version 26
  --target-sdk-version 36
  --version-code "$VERSION_CODE"
  --version-name "$VERSION_NAME"
)

"$BT/aapt2" compile --dir "$SRC/res" -o "$WORK/res.zip"
"$BT/aapt2" link "${LINK_ARGS[@]}" --java "$WORK/gen" -o "$WORK/base.apk" "$WORK/res.zip"

find "$WORK/gen" -name "*.java" -print0 | xargs -0 \
  "$JAVA_HOME/bin/javac" -encoding UTF-8 -cp "$ANDROID_JAR" -d "$WORK/classes"
(cd "$WORK/classes" && jar cf "$WORK/rclasses.jar" .)

java -cp "$HOME/tools/gradle-8.9/lib/kotlin-compiler-embeddable-1.9.23.jar:$APKBUILD/kotlin-stdlib-real.jar:$APKBUILD/trove4j.jar:$APKBUILD/maven/annotations-13.0.jar" \
  org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -cp "$ANDROID_JAR:$APKBUILD/kotlin-stdlib-real.jar:$WORK/rclasses.jar" \
  -d "$WORK/ktclasses.jar" "$SRC/java/jp/k3286/totimer/MainActivity.kt"

"$BT/d8" --min-api 26 --lib "$ANDROID_JAR" --output "$WORK/dex" \
  "$WORK/ktclasses.jar" "$WORK/rclasses.jar" "$APKBUILD/kotlin-stdlib-real.jar"

# APK: base.apk をコピーし dex をルートに追加（resources.arsc を圧縮しない）
cp "$WORK/base.apk" "$WORK/pkg.apk"
(cd "$WORK/dex" && zip -q "$WORK/pkg.apk" classes*.dex)
rm -f "$WORK/aligned.apk"
"$BT/zipalign" -f -p 4 "$WORK/pkg.apk" "$WORK/aligned.apk"
"$BT/apksigner" sign \
  --ks "$APKBUILD/debug.keystore" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --out "$OUT_APK" "$WORK/aligned.apk"

# AAB: proto-format link → module → bundletool → upload署名
"$BT/aapt2" link --proto-format "${LINK_ARGS[@]}" -o "$WORK/proto.zip" "$WORK/res.zip"
rm -rf "$WORK/module"
mkdir -p "$WORK/module/manifest" "$WORK/module/dex"
(cd "$WORK/module" && unzip -q "$WORK/proto.zip" && mv AndroidManifest.xml manifest/)
cp "$WORK"/dex/classes*.dex "$WORK/module/dex/"
rm -f "$WORK/base_module.zip" "$WORK/unsigned.aab"
(cd "$WORK/module" && zip -q -r "$WORK/base_module.zip" .)
java -jar "$BUNDLETOOL" build-bundle \
  --modules="$WORK/base_module.zip" --output="$WORK/unsigned.aab" --overwrite
PW=$(cat "$APKBUILD/upload_keystore_password.txt")
rm -f "$OUT_AAB"
jarsigner -keystore "$APKBUILD/upload-keystore.jks" -storepass "$PW" \
  -signedjar "$OUT_AAB" "$WORK/unsigned.aab" upload >/dev/null
unset PW

echo "BUILT APK: $OUT_APK"
echo "BUILT AAB: $OUT_AAB"
"$BT/aapt2" dump badging "$OUT_APK" > "$WORK/badging.txt"; head -n 5 "$WORK/badging.txt"
grep -E "^uses-permission|^uses-feature" "$WORK/badging.txt" || true
unzip -lv "$OUT_APK" | grep -E "resources.arsc|classes.*dex"
"$BT/zipalign" -c -v 4 "$OUT_APK" > "$WORK/zipalign.txt"; tail -n 2 "$WORK/zipalign.txt"
"$BT/apksigner" verify --verbose "$OUT_APK" > "$WORK/apksigner.txt"; head -n 5 "$WORK/apksigner.txt"
for s in AndroidLink AndroidTimer vibrate jp/k3286/totimer; do
  if grep -a -q "$s" "$WORK"/dex/classes*.dex; then echo "dex contains: $s";
  else echo "ERROR: dex missing: $s"; exit 1; fi
done
echo "--- AAB entries ---"
unzip -l "$OUT_AAB"
jarsigner -verify "$OUT_AAB"
java -jar "$BUNDLETOOL" dump manifest --bundle="$OUT_AAB" > "$WORK/aab-manifest.xml"
grep -E "package=|versionCode|versionName|minSdkVersion|targetSdkVersion" "$WORK/aab-manifest.xml" | head
ls -l "$OUT_APK" "$OUT_AAB"
sha256sum "$OUT_APK" "$OUT_AAB"
