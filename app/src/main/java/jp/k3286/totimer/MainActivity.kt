package jp.k3286.totimer

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast

/**
 * バスケ TOタイマー
 *
 * 単一 Activity + WebView（既存アプリと同じ方式）。
 * 本体は assets/app/ の HTML/CSS/JS。試合中は画面を消さない
 * （FLAG_KEEP_SCREEN_ON）。外部リンクとバイブレーションはブリッジで委ねる。
 * バナー広告（BannerAd）は設定画面の下部だけ表示し、メイン画面には出さない
 * （表示判定は JS が window.AndroidAd.setBannerVisible で通知する）。
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private var bannerAd: BannerAd? = null
    private var mainFrameErrorReloaded = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        // targetSdk 35 以降のエッジツーエッジ対策
        val rootView = webView.parent as? View
        if (rootView != null) {
            rootView.setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(android.view.WindowInsets.Type.systemBars())
                val ime = insets.getInsets(android.view.WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
                insets
            }
            rootView.requestApplyInsets()
        }
        webView.webViewClient = object : WebViewClient() {
            override fun onRenderProcessGone(
                view: WebView?, detail: RenderProcessGoneDetail?
            ): Boolean {
                view?.loadUrl(START_URL)
                return true
            }
            override fun onReceivedError(
                view: WebView?, request: WebResourceRequest?, error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true && !mainFrameErrorReloaded) {
                    mainFrameErrorReloaded = true
                    view?.loadUrl(START_URL)
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onJsConfirm(
                view: WebView?, url: String?, message: String?, result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message)
                    .setPositiveButton("OK") { _, _ -> result?.confirm() }
                    .setNegativeButton("キャンセル") { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }
            override fun onJsAlert(
                view: WebView?, url: String?, message: String?, result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message)
                    .setPositiveButton("OK") { _, _ -> result?.confirm() }
                    .setOnCancelListener { result?.confirm() }
                    .show()
                return true
            }
            override fun onJsPrompt(
                view: WebView?, url: String?, message: String?,
                defaultValue: String?, result: android.webkit.JsPromptResult?
            ): Boolean {
                val input = android.widget.EditText(this@MainActivity)
                input.setText(defaultValue ?: "")
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message)
                    .setView(input)
                    .setPositiveButton("OK") { _, _ -> result?.confirm(input.text.toString()) }
                    .setNegativeButton("キャンセル") { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }
        }
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            builtInZoomControls = false
            displayZoomControls = false
            loadWithOverviewMode = true
            useWideViewPort = true
            mediaPlaybackRequiresUserGesture = false
        }
        webView.addJavascriptInterface(LinkBridge(this), "AndroidLink")
        webView.addJavascriptInterface(TimerBridge(this), "AndroidTimer")
        val ad = BannerAd(
            this, findViewById<FrameLayout>(R.id.adContainer), AdMobIds.BANNER_UNIT_ID
        )
        bannerAd = ad
        webView.addJavascriptInterface(ad.bridge(), "AndroidAd")
        webView.loadUrl(START_URL)
    }

    override fun onPause() {
        bannerAd?.pause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        bannerAd?.resume()
    }

    override fun onDestroy() {
        bannerAd?.destroy()
        bannerAd = null
        webView.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        webView.evaluateJavascript(
            "(window.__handleBack && window.__handleBack()) ? 'handled' : 'exit'"
        ) { result ->
            if (result != "\"handled\"") {
                @Suppress("DEPRECATION")
                super.onBackPressed()
            }
        }
    }

    class LinkBridge(private val activity: MainActivity) {
        @JavascriptInterface
        fun open(url: String) {
            activity.runOnUiThread {
                try {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (e: Exception) {
                    Toast.makeText(activity, "リンクを開けませんでした", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    class TimerBridge(private val activity: MainActivity) {
        @JavascriptInterface
        fun vibrate(ms: Int) {
            try {
                val vibrator = activity.getSystemService(Vibrator::class.java)
                vibrator?.vibrate(
                    VibrationEffect.createOneShot(
                        ms.toLong().coerceIn(10, 3000),
                        VibrationEffect.DEFAULT_AMPLITUDE
                    )
                )
            } catch (e: Exception) { /* バイブ不可でもタイマーは続行 */ }
        }
    }

    companion object {
        private const val START_URL = "file:///android_asset/app/index.html"
    }
}
