import SwiftUI
import WebKit
import AVFoundation

// Thin native shell: the app itself is the web build on GitHub Pages.
// Native adds: background/lock-screen audio, in-app Spotify sign-in, opening the Spotify app,
// and CarPlay (CarPlay.swift), which gets the Spotify sign-in from the web app through Bridge.
@main
struct SingularityApp: App {
    init() {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        try? AVAudioSession.sharedInstance().setActive(true)
    }
    var body: some Scene {
        WindowGroup {
            WebView()
                .ignoresSafeArea()
                .background(Color(red: 7 / 255, green: 8 / 255, blue: 13 / 255))
                .preferredColorScheme(.dark)
        }
    }
}

struct WebView: UIViewRepresentable {
    private var appURL: URL {
        let s = Bundle.main.object(forInfoDictionaryKey: "SingularityURL") as? String ?? ""
        return URL(string: s) ?? URL(string: "about:blank")!
    }

    func makeCoordinator() -> Coordinator { Coordinator(home: appURL) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default() // keeps the Spotify sign-in between launches
        config.userContentController.add(context.coordinator, name: "auth")
        config.userContentController.addUserScript(WKUserScript(source: Bridge.watchScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let web = WKWebView(frame: .zero, configuration: config)
        Bridge.web = web
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 7 / 255, green: 8 / 255, blue: 13 / 255, alpha: 1)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.allowsBackForwardNavigationGestures = false
        web.load(URLRequest(url: appURL))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        let home: URL
        init(home: URL) { self.home = home }

        // The web app's Spotify tokens, sent by Bridge.watchScript. Only the app's own page counts,
        // not the Spotify sign-in pages that load in the same view.
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == home.host else { return }
            let j = (try? JSONSerialization.jsonObject(with: Data((message.body as? String ?? "").utf8))) as? [String: Any]
            let access = j?["access_token"] as? String, refresh = j?["refresh_token"] as? String, expires = j?["expires"] as? Double
            Task { await Spotify.shared.adopt(access: access, refresh: refresh, expiresMs: expires) }
        }

        func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.cancel) }
            switch url.scheme {
            case "http", "https", "about", "blob", "data":
                // External links tapped by the user (e.g. "Listen on SoundCloud") open in Safari;
                // Spotify sign-in, SoundCloud widget frames and the app itself stay inside.
                let inApp = url.host == home.host || url.host?.hasSuffix("spotify.com") == true
                    || url.host?.hasSuffix("soundcloud.com") == true || url.host?.hasSuffix("scdn.co") == true
                if action.navigationType == .linkActivated && !inApp {
                    UIApplication.shared.open(url)
                    decisionHandler(.cancel)
                } else {
                    decisionHandler(.allow)
                }
            default:
                // spotify: and other app schemes
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
            }
        }

        // target="_blank" links: open in Safari instead of being dropped.
        func webView(_ web: WKWebView, createWebViewWith config: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url { UIApplication.shared.open(url) }
            return nil
        }
    }
}
