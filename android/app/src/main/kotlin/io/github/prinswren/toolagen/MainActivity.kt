package io.github.prinswren.toolagen

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader

class MainActivity : ComponentActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView

    private val requestNotificationPermLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val status = if (granted) "granted" else NotificationHelper.getPermissionStatus(this)
            dispatchPermissionStatusToWeb(status)
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        NotificationHelper.ensureChannels(this)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        applySystemBarColors("#111315", isDark = true)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#111315"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.javaScriptCanOpenWindowsAutomatically = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.setSupportZoom(false)

            addJavascriptInterface(AndroidBridge(), "ToolagenAndroid")

            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val uri = request.url
                    if (uri.host == "appassets.androidplatform.net") {
                        return false
                    }
                    openExternalUrl(uri)
                    return true
                }
            }
        }

        // Wrap WebView in a FrameLayout so system bar, notch/cutout, and keyboard insets
        // cleanly push the WebView below the status bar and above the gesture bar on Android 15/16.
        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#111315"))
            addView(
                webView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        setContentView(rootContainer)
        ViewCompat.requestApplyInsets(rootContainer)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("window.__toolagenHandleBack ? window.__toolagenHandleBack() : false") { result ->
                    if (result != "true") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })

        val initialTab = intent?.getStringExtra("open_tab")?.takeIf { it.isNotBlank() }
        val startUrl = if (initialTab != null) {
            "https://appassets.androidplatform.net/assets/www/index.html#$initialTab"
        } else {
            "https://appassets.androidplatform.net/assets/www/index.html"
        }
        webView.loadUrl(startUrl)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val tab = intent.getStringExtra("open_tab")?.takeIf { it.isNotBlank() } ?: return
        webView.evaluateJavascript("window.location.hash = '#$tab';", null)
    }

    override fun onResume() {
        super.onResume()
        dispatchPermissionStatusToWeb(NotificationHelper.getPermissionStatus(this))
        webView.post {
            webView.evaluateJavascript("window.__toolagenOnResume && window.__toolagenOnResume();", null)
        }
    }

    private fun openExternalUrl(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: Exception) {
        }
    }

    private fun applySystemBarColors(baseHex: String, isDark: Boolean) {
        runOnUiThread {
            try {
                val color = Color.parseColor(baseHex)
                @Suppress("DEPRECATION")
                window.statusBarColor = color
                @Suppress("DEPRECATION")
                window.navigationBarColor = color
                window.decorView.setBackgroundColor(color)
                if (::rootContainer.isInitialized) {
                    rootContainer.setBackgroundColor(color)
                }
                val controller = WindowCompat.getInsetsController(window, window.decorView)
                controller.isAppearanceLightStatusBars = !isDark
                controller.isAppearanceLightNavigationBars = !isDark
            } catch (_: Exception) {
            }
        }
    }

    private fun dispatchPermissionStatusToWeb(status: String) {
        val safe = status.replace("'", "")
        webView.post {
            webView.evaluateJavascript(
                "window.__toolagenOnPermissionResult && window.__toolagenOnPermissionResult('$safe');" +
                    "window.__toolagenPermissionUpdated && window.__toolagenPermissionUpdated('$safe');",
                null
            )
        }
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun getNotificationPermission(): String {
            return NotificationHelper.getPermissionStatus(this@MainActivity)
        }

        @JavascriptInterface
        fun requestNotificationPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (NotificationHelper.canPostNotifications(this@MainActivity)) {
                    dispatchPermissionStatusToWeb("granted")
                } else {
                    runOnUiThread {
                        requestNotificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }
                }
            } else {
                dispatchPermissionStatusToWeb(NotificationHelper.getPermissionStatus(this@MainActivity))
            }
        }

        @JavascriptInterface
        fun showNotification(channel: String, title: String, body: String, tag: String, url: String) {
            NotificationHelper.showNotification(
                context = this@MainActivity,
                channelKey = channel,
                title = title,
                body = body,
                tag = tag,
                openUrl = url
            )
        }

        @JavascriptInterface
        fun syncAlertConfig(configJson: String) {
            val parsed = AlertStorage.saveConfigFromWeb(this@MainActivity, configJson) ?: return
            AlertScheduler.applyConfig(this@MainActivity, parsed)
        }

        @JavascriptInterface
        fun getBackgroundFiredState(): String {
            return AlertStorage.getBackgroundFiredStateJson(this@MainActivity)
        }

        @JavascriptInterface
        fun clearFiredKey(kind: String) {
            AlertStorage.clearFiredKey(this@MainActivity, kind)
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            if (url.startsWith("https://") || url.startsWith("http://")) {
                runOnUiThread { openExternalUrl(Uri.parse(url)) }
            }
        }

        @JavascriptInterface
        fun setSystemBarTheme(baseHex: String, isDark: Boolean) {
            applySystemBarColors(baseHex, isDark)
        }
    }
}
