import SwiftUI
import WebKit
import AVFoundation

// Thin native shell: the app itself is the web build on GitHub Pages.
// Native adds: background/lock-screen audio, in-app Spotify sign-in, and opening the Spotify app.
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
        let web = WKWebView(frame: .zero, configuration: config)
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

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let home: URL
        init(home: URL) { self.home = home }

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
