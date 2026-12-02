import CarPlay
import UIKit

// CarPlay: three lists (Recent, Playlists, On repeat) read from your Spotify account.
// Choosing something starts it on the Spotify app on this iPhone, so the audio, the car's
// Now Playing screen and steering-wheel controls all come from Spotify itself.
@MainActor
final class CarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
    private var ui: CPInterfaceController?
    private let recent = CPListTemplate(title: "Recent", sections: [])
    private let playlists = CPListTemplate(title: "Playlists", sections: [])
    private let top = CPListTemplate(title: "On repeat", sections: [])

    func templateApplicationScene(_ scene: CPTemplateApplicationScene, didConnect ui: CPInterfaceController) {
        self.ui = ui
        recent.tabImage = UIImage(systemName: "clock")
        playlists.tabImage = UIImage(systemName: "music.note.list")
        top.tabImage = UIImage(systemName: "repeat")
        for t in [recent, playlists, top] { t.emptyViewTitleVariants = ["Loading"] }
        ui.setRootTemplate(CPTabBarTemplate(templates: [recent, playlists, top]), animated: false, completion: nil)
        Task { await reload() }
    }

    func templateApplicationScene(_ scene: CPTemplateApplicationScene, didDisconnectInterfaceController ui: CPInterfaceController) {
        self.ui = nil
    }

    private struct Entry { let title: String; let detail: String?; let art: String?; let play: [String: Any] }

    private func reload() async {
        do {
            async let r = Spotify.shared.get("/me/player/recently-played?limit=50")
            async let p = Spotify.shared.get("/me/playlists?limit=50")
            async let t = Spotify.shared.get("/me/top/tracks?limit=50&time_range=short_term")
            let (rj, pj, tj) = try await (r, p, t)

            var seen = Set<String>()
            let recentEntries: [Entry] = (rj["items"] as? [[String: Any]] ?? []).compactMap { item in
                guard let tr = item["track"] as? [String: Any], let uri = tr["uri"] as? String, seen.insert(uri).inserted else { return nil }
                let ctx = (item["context"] as? [String: Any])?["uri"] as? String
                let play: [String: Any] = ctx.map { ["context_uri": $0, "offset": ["uri": uri]] } ?? ["uris": [uri]]
                return Entry(title: tr["name"] as? String ?? "", detail: Self.artists(tr), art: Self.image((tr["album"] as? [String: Any])?["images"]), play: play)
            }
            let playlistEntries: [Entry] = (pj["items"] as? [[String: Any]] ?? []).compactMap { pl in
                guard let uri = pl["uri"] as? String else { return nil }
                return Entry(title: pl["name"] as? String ?? "", detail: (pl["owner"] as? [String: Any])?["display_name"] as? String,
                             art: Self.image(pl["images"]), play: ["context_uri": uri])
            }
            let topTracks = tj["items"] as? [[String: Any]] ?? []
            let uris = topTracks.compactMap { $0["uri"] as? String }
            let topEntries: [Entry] = topTracks.enumerated().map { i, tr in
                Entry(title: tr["name"] as? String ?? "", detail: Self.artists(tr), art: Self.image((tr["album"] as? [String: Any])?["images"]),
                      play: ["uris": uris, "offset": ["position": i]]) // queue the whole list from this song
            }

            fill(recent, recentEntries, empty: "Nothing played lately")
            fill(playlists, playlistEntries, empty: "No playlists yet")
            fill(top, topEntries, empty: "Play some music first")
        } catch {
            for t in [recent, playlists, top] {
                t.updateSections([])
                t.emptyViewTitleVariants = ["Open Singularity on your iPhone and connect Spotify"]
            }
        }
    }

    private func fill(_ list: CPListTemplate, _ entries: [Entry], empty: String) {
        let items = entries.prefix(CPListTemplate.maximumItemCount).map { e -> CPListItem in
            let item = CPListItem(text: e.title, detailText: e.detail, image: UIImage(systemName: "music.note"))
            item.handler = { [weak self] _, done in
                Task { await self?.play(e.play); done() }
            }
            if let s = e.art, let url = URL(string: s) {
                Task {
                    if let (data, _) = try? await URLSession.shared.data(from: url), let img = UIImage(data: data) { item.setImage(img) }
                }
            }
            return item
        }
        list.emptyViewTitleVariants = [empty]
        list.updateSections([CPListSection(items: Array(items))])
    }

    private func play(_ body: [String: Any]) async {
        do {
            try await Spotify.shared.play(body)
        } catch {
            let ok = CPAlertAction(title: "OK", style: .cancel) { [weak self] _ in self?.ui?.dismissTemplate(animated: true, completion: nil) }
            ui?.presentTemplate(CPAlertTemplate(titleVariants: [error.localizedDescription], actions: [ok]), animated: true, completion: nil)
        }
    }

    private static func artists(_ track: [String: Any]) -> String? {
        (track["artists"] as? [[String: Any]])?.compactMap { $0["name"] as? String }.joined(separator: ", ")
    }

    // Spotify lists images largest first; the last one (about 64 px) is plenty for a car screen.
    private static func image(_ images: Any?) -> String? {
        (images as? [[String: Any]])?.last?["url"] as? String
    }
}
