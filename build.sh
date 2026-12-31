#!/bin/bash
# バスケ TOタイマー 手動ビルド（Gradle使用不可のため。~/TOOLS.md 参照）
# aapt2 compile/link → Kotlin → d8 → APK（デバッグ署名）＋ AAB（upload署名、Play内部テスト用）
# AdMob バナー広告（設定画面の下部のみ。メイン画面には出さない）の依存 AAR/JAR は
# ~/tools/dl/apkbuild/ の既存物を使い、マニフェスト統合・ライブラリリソース・
# --extra-packages・クラスパスを手動で組み込む（既存アプリと同じ方式）。
# AdMob ID は AdMobIds.kt 一箇所（本番ID組み込み済み）。
set -euo pipefail

export JAVA_HOME="$HOME/tools/jdk17"
export PATH="$JAVA_HOME/bin:$PATH"
SDK="$HOME/android-sdk"
BT="$SDK/build-tools/34.0.0"
ANDROID_JAR="$SDK/platforms/android-36/android.jar"
APKBUILD="$HOME/tools/dl/apkbuild"
ADS_MAVEN="$APKBUILD/ads_maven"
BUNDLETOOL="$HOME/tools/dl/bundletool-all-1.17.2.jar"
PROJ="$HOME/workspace/to-timer-android"
SRC="$PROJ/app/src/main"
WORK="$PROJ/build-work"
VERSION_CODE=1
VERSION_NAME="1.0"
OUT_APK="$PROJ/to-timer-v${VERSION_CODE}.apk"
OUT_AAB="$PROJ/to-timer-v${VERSION_CODE}.aab"
KT_SOURCES=(
  "$SRC/java/jp/k3286/totimer/MainActivity.kt"
  "$SRC/java/jp/k3286/totimer/AdMobIds.kt"
  "$SRC/java/jp/k3286/totimer/BannerAd.kt"
)

# AdMob 依存（play-services-ads 25.5.0 の推移的依存の閉包。
# かんたん作戦ボード build.sh と同じ一覧）
ADS_AARS=(
  activity-1.0.0 ads-adservices-1.0.0-beta05 ads-adservices-java-1.0.0-beta05
  annotation-experimental-1.4.1 appcompat-resources-1.4.1 browser-1.8.0
  core-1.10.1 core-ktx-1.8.0 core-runtime-2.1.0 customview-1.0.0
  datastore-1.0.0 fragment-1.1.0 hsdp-2.0.1 interpolator-1.0.0
  lifecycle-livedata-2.1.0 lifecycle-livedata-core-2.1.0
  lifecycle-runtime-2.3.1 lifecycle-service-2.1.0 lifecycle-viewmodel-2.1.0
  loader-1.0.0 play-services-ads-25.5.0 play-services-ads-api-25.5.0
  play-services-ads-identifier-18.0.0 play-services-appset-16.0.1
  play-services-basement-18.9.0
  play-services-measurement-base-20.1.2
  play-services-measurement-sdk-api-20.1.2 play-services-tasks-18.2.0
  room-runtime-2.2.5 savedstate-1.0.0 sqlite-2.1.0 sqlite-framework-2.1.0
  startup-runtime-1.0.0 tracing-1.0.0 user-messaging-platform-4.0.0
  vectordrawable-1.1.0 vectordrawable-animated-1.1.0
  versionedparcelable-1.1.1 viewpager-1.0.0 webkit-1.12.1 work-runtime-2.7.0
)
ADS_JARS=(
  annotation-jvm-1.8.1.jar collection-1.1.0.jar concurrent-futures-1.1.0.jar
  core-common-2.1.0.jar datastore-core-1.0.0.jar failureaccess-1.0.1.jar
  guava-31.1-android.jar kotlinx-coroutines-android-1.8.0.jar
  kotlinx-coroutines-core-jvm-1.8.0.jar lifecycle-common-2.3.1.jar
  room-common-2.2.5.jar
)

rm -rf "$WORK"
mkdir -p "$WORK/gen" "$WORK/dex" "$WORK/classes" "$WORK/libs" "$WORK/libres" "$WORK/assets"

# 1. 依存 AAR の展開とライブラリリソースのコンパイル
LIB_JARS=()
LIB_RES=()
extract_aar() {
  local aar_path="$1" name="$2"
  mkdir -p "$WORK/libs/$name"
  (cd "$WORK/libs/$name" && unzip -q "$aar_path")
  LIB_JARS+=("$WORK/libs/$name/classes.jar")
  if [ -d "$WORK/libs/$name/res" ]; then
    "$BT/aapt2" compile --dir "$WORK/libs/$name/res" \
      -o "$WORK/libres/libres_$name.zip"
    LIB_RES+=("$WORK/libres/libres_$name.zip")
  fi
}
for aar in "${ADS_AARS[@]}"; do
  extract_aar "$ADS_MAVEN/$aar.aar" "$aar"
done
for jar in "${ADS_JARS[@]}"; do
  LIB_JARS+=("$ADS_MAVEN/$jar")
done
cp -r "$SRC/assets/." "$WORK/assets/"

# 2. マニフェスト統合（権限・queries・application 配下＋pkgs 生成。
#    AdMob アプリID は AdMobIds.kt から埋め込む）
python3 "$PROJ/tools/prepare_ads.py" "$SRC/AndroidManifest.xml" \
  "$WORK/libs" "$WORK/merged_manifest.xml" "$WORK/pkgs.txt"
EXTRA_PACKAGES=$(cut -f2 "$WORK/pkgs.txt" | paste -sd:)

# aapt2 link 共通引数（assets は -A。min/target/version を必ず付ける）
LINK_ARGS=(
  --manifest "$WORK/merged_manifest.xml"
  --extra-packages "$EXTRA_PACKAGES"
  -I "$ANDROID_JAR"
  -A "$WORK/assets"
  --min-sdk-version 26
  --target-sdk-version 36
  --version-code "$VERSION_CODE"
  --version-name "$VERSION_NAME"
)

# 3. アプリのリソースコンパイル
"$BT/aapt2" compile --dir "$SRC/res" -o "$WORK/res.zip"

# 4. リンク（APK用）
"$BT/aapt2" link "${LINK_ARGS[@]}" --java "$WORK/gen" -o "$WORK/base.apk" \
  "$WORK/res.zip" "${LIB_RES[@]}"

# 5. R.java コンパイル
find "$WORK/gen" -name "*.java" -print0 | xargs -0 \
  "$JAVA_HOME/bin/javac" -encoding UTF-8 -cp "$ANDROID_JAR" -d "$WORK/classes"
(cd "$WORK/classes" && jar cf "$WORK/rclasses.jar" .)

# 6. Kotlin コンパイル（実物の stdlib/trove/annotations が必要。TOOLS.md 参照）
# play-services-ads 本体は Kotlin 2.3 メタデータで 1.9 コンパイラが読めないため、
# コンパイル時のクラスパスからは外す（API は ads-api 側にある）
KT_JARS=()
for j in "${LIB_JARS[@]}"; do
  case "$j" in */play-services-ads-25.5.0/classes.jar) ;; *) KT_JARS+=("$j") ;; esac
done
LIB_CP=$(IFS=:; echo "${KT_JARS[*]}")
java -cp "$HOME/tools/gradle-8.9/lib/kotlin-compiler-embeddable-1.9.23.jar:$APKBUILD/kotlin-stdlib-real.jar:$APKBUILD/trove4j.jar:$APKBUILD/maven/annotations-13.0.jar" \
  org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -cp "$ANDROID_JAR:$APKBUILD/kotlin-stdlib-real.jar:$WORK/rclasses.jar:$LIB_CP" \
  -d "$WORK/ktclasses.jar" "${KT_SOURCES[@]}"

# 7. d8（--min-api 26 必須。広告依存でマルチdexになる）
"$BT/d8" --min-api 26 --lib "$ANDROID_JAR" --output "$WORK/dex" \
  "$WORK/ktclasses.jar" "$WORK/rclasses.jar" "$ADS_MAVEN/kotlin-stdlib-2.1.0.jar" \
  "${LIB_JARS[@]}"

# 8. APKパッケージング：aapt2 の base.apk をコピーし、dex をルートに追加
#    （展開して zip -r し直すと resources.arsc が圧縮されてインストール不可。
#     ネイティブライブラリは使わないので lib/ は無い）
cp "$WORK/base.apk" "$WORK/pkg.apk"
(cd "$WORK/dex" && zip -q "$WORK/pkg.apk" classes*.dex)

# 9. zipalign + デバッグ署名（サイドロード確認用）
rm -f "$WORK/aligned.apk"
"$BT/zipalign" -f -p 4 "$WORK/pkg.apk" "$WORK/aligned.apk"
"$BT/apksigner" sign \
  --ks "$APKBUILD/debug.keystore" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --out "$OUT_APK" "$WORK/aligned.apk"

# 10. AAB組み立て（既存アプリと同じ方式：proto-format link → module → bundletool）
#     proto zip には assets/ が正しく入っているので追加コピーはしない
"$BT/aapt2" link --proto-format "${LINK_ARGS[@]}" -o "$WORK/proto.zip" \
  "$WORK/res.zip" "${LIB_RES[@]}"
rm -rf "$WORK/module"
mkdir -p "$WORK/module/manifest" "$WORK/module/dex"
(cd "$WORK/module" && unzip -q "$WORK/proto.zip" && mv AndroidManifest.xml manifest/)
cp "$WORK"/dex/classes*.dex "$WORK/module/dex/"
rm -f "$WORK/base_module.zip" "$WORK/unsigned.aab"
(cd "$WORK/module" && zip -q -r "$WORK/base_module.zip" .)
java -jar "$BUNDLETOOL" build-bundle \
  --modules="$WORK/base_module.zip" --output="$WORK/unsigned.aab" --overwrite
# upload鍵で署名（パスワードはファイルから読む。画面に出さない）
PW=$(cat "$APKBUILD/upload_keystore_password.txt")
rm -f "$OUT_AAB"
jarsigner -keystore "$APKBUILD/upload-keystore.jks" -storepass "$PW" \
  -signedjar "$OUT_AAB" "$WORK/unsigned.aab" upload >/dev/null
unset PW

# 11. 検証
echo "BUILT APK: $OUT_APK"
echo "BUILT AAB: $OUT_AAB"
"$BT/aapt2" dump badging "$OUT_APK" > "$WORK/badging.txt"; head -n 5 "$WORK/badging.txt"
grep -E "^uses-permission|^uses-feature" "$WORK/badging.txt" || true
unzip -l "$OUT_APK" > "$WORK/apk-entries.txt"
grep -E "classes.*dex|resources.arsc|AndroidManifest" "$WORK/apk-entries.txt"
if grep -qE "lib/.*\.so" "$WORK/apk-entries.txt"; then
  echo "ERROR: unexpected native libs"; grep -E "lib/.*\.so" "$WORK/apk-entries.txt"; exit 1
else
  echo "native libs: none (expected)"
fi
unzip -lv "$OUT_APK" | grep -E "resources.arsc|classes.*dex"
"$BT/zipalign" -c -v 4 "$OUT_APK" > "$WORK/zipalign.txt"; tail -n 2 "$WORK/zipalign.txt"
"$BT/apksigner" verify --verbose "$OUT_APK" > "$WORK/apksigner.txt"; head -n 5 "$WORK/apksigner.txt"
# ブリッジと広告ユニットIDが dex に入っているか（APP_DEV_CHECKS 教訓）
for s in AndroidLink AndroidTimer vibrate AndroidAd setBannerVisible \
         jp/k3286/totimer ca-app-pub-9693378212132122/7548845460; do
  if grep -a -q "$s" "$WORK"/dex/classes*.dex; then
    echo "dex contains: $s"
  else
    echo "ERROR: dex missing: $s"; exit 1
  fi
done
echo "--- AAB entries ---"
unzip -l "$OUT_AAB"
jarsigner -verify "$OUT_AAB"
java -jar "$BUNDLETOOL" dump manifest --bundle="$OUT_AAB" > "$WORK/aab-manifest.xml"
grep -E "package=|versionCode|versionName|minSdkVersion|targetSdkVersion|APPLICATION_ID|touchscreen" \
  "$WORK/aab-manifest.xml" | head -n 20 || true
ls -l "$OUT_APK" "$OUT_AAB"
sha256sum "$OUT_APK" "$OUT_AAB"
