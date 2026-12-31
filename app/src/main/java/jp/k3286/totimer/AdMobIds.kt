package jp.k3286.totimer

/**
 * AdMob の ID はここ一箇所にまとめる（既存アプリと同じ方式）。
 *
 * AdMob 本番ID（2026-12-31 登録）。差し替えはこのファイルの2つだけ。
 * AndroidManifest.xml の APPLICATION_ID はビルド時に
 * tools/prepare_ads.py がこのファイルから読み取って埋め込む。
 */
object AdMobIds {
    // AdMob アプリID（本番）
    const val APPLICATION_ID = "ca-app-pub-9693378212132122~9252809371"

    // バナー広告ユニットID（本番）
    const val BANNER_UNIT_ID = "ca-app-pub-9693378212132122/7548845460"
}
