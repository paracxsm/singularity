# Singularity

Your Spotify library and SoundCloud in one dark, Apple-style player for Mac, Windows and iPhone. Plain HTML/CSS/JS with no build step. The design source is `design/design-model.yaml`.

## How the three devices stay linked

- **Spotify is the shared state.** Every device reads the same library and asks Spotify what is playing on any of your devices (Spotify Connect). Open the app anywhere and the mini player shows what is playing. Tap the device chip in Now Playing to move playback, for example from your phone to your PC.
- **Mac and Windows** use the desktop app in `desktop/`, which plays Spotify inside itself. It registers as a Spotify device named "Singularity · Mac" or "Singularity · Windows".
- **iPhone** controls the Spotify app. Apple blocks Spotify's web player on iOS, so audio comes from the Spotify app in the background. If it says no device was found, open the Spotify app once.
- **SoundCloud** plays through SoundCloud's official widget. Sources (usernames and links) are saved per device, so add them on each one.

## 1. Spotify app registration (5 minutes, once)

1. Go to https://developer.spotify.com/dashboard and choose **Create app**. You need Spotify Premium.
2. Fill in a name and description. Under **APIs used**, tick **Web API** and **Web Playback SDK**.
3. Add both redirect URIs exactly as written, including the trailing slash:
   - `http://127.0.0.1:5173/` (local testing)
   - `https://YOUR-GITHUB-USERNAME.github.io/singularity/` (live)
4. Copy the **Client ID** into `config.js`. It is not a secret.

Development Mode allows 5 users. You are the only one who needs access.

## 2. Run it locally (Mac or Windows)

```
python -m http.server 5173 --bind 127.0.0.1
```

Open http://127.0.0.1:5173/. Use `127.0.0.1`, not `localhost`, because Spotify rejects `localhost`.

## 3. Put it online (GitHub Pages)

1. Create a public repo named `singularity` and push this folder to it.
2. In the repo, go to **Settings > Pages > Source: Deploy from a branch**, then pick `main` and `/ (root)`.
3. Open `https://YOUR-GITHUB-USERNAME.github.io/singularity/`.

After each change, bump `CACHE` in `sw.js` (`lw-v2`, `lw-v3`, ...). Installed copies refresh on their next launch.

## 4. Desktop app (Windows and Mac)

`desktop/` wraps the live site in its own window using castLabs Electron, a build of Electron with Google's Widevine DRM so Spotify can play inside the app. It loads the GitHub Pages URL, so web changes reach it without a rebuild. Set that URL once in `desktop/package.json` under `singularity.url`.

Build it on each computer (Node.js 22 or later):

```
cd desktop
npm install
npm run dist:win     # Windows: dist/Singularity Setup 1.0.0.exe
npm run dist:mac     # Mac (run on the Mac): a .dmg in dist/
```

`npm run dev` opens it against the local server at http://127.0.0.1:5173/ instead.

**Spotify inside the app needs one free sign-up.** Spotify only plays DRM audio in apps signed by castLabs' VMP service. Set it up once per computer, then rebuild:

```
python -m pip install --upgrade castlabs-evs
python -m castlabs_evs.account signup
```

The build signs automatically when that account exists. Without it the app still works but plays through the Spotify app on another device (Spotify Connect).

Windows shows a SmartScreen warning the first time because the installer is not code-signed. Choose **More info > Run anyway**.

## 5. Install on iPhone (sideload with Xcode, no App Store)

You need your Mac, Xcode, and a USB cable.

1. `brew install xcodegen`
2. In `ios/project.yml`, set `SingularityURL` to your GitHub Pages URL. Change `com.example` in both places to something unique, such as `com.yourname`.
3. `cd ios && xcodegen`, then open `Singularity.xcodeproj`.
4. Under **Signing & Capabilities**, pick your Apple ID as the Team (a free one works).
5. Plug in the iPhone and select it as the run target. Press **Run**.
6. On the iPhone, trust the developer: **Settings > General > VPN & Device Management**. On iOS 16 and later, also turn on **Settings > Privacy & Security > Developer Mode**.

A free Apple ID signature expires after **7 days**. Press Run again to re-sign. A paid developer account ($99/yr) lasts a year. The app's contents update from GitHub Pages, so you never need to rebuild for app changes. Re-sign only when the 7 days run out.

The native shell adds lock-screen and background audio for SoundCloud, keeps the Spotify sign-in inside the app, and opens the Spotify app when needed.

### CarPlay

CarPlay shows three lists from your Spotify account: Recent, Playlists and On repeat. Choosing one starts it in the Spotify app on the iPhone, so the car's Now Playing screen and steering-wheel buttons are Spotify's. Sign in to Spotify in the iPhone app once first; CarPlay reuses that sign-in. SoundCloud is not available in CarPlay.

- **Try it now (free Apple ID):** run the app in the iPhone Simulator, then choose **I/O > External Displays > CarPlay** in the Simulator menu.
- **In your car:** Apple must grant the CarPlay audio entitlement, which needs the paid Apple Developer Program. Request it at https://developer.apple.com/contact/carplay/ (category: Audio). Once approved, delete `[sdk=iphonesimulator*]` from the `CODE_SIGN_ENTITLEMENTS` line in `ios/project.yml`, run `xcodegen` again and press Run.

## Limits worth knowing

- Spotify audio cannot be downloaded by any third-party app. Everything streams.
- Spotify shows the song list only for playlists you own or collaborate on. Other playlists play as a whole from their Play button.
- Spotify search returns at most 10 results per type.
- SoundCloud's API is closed to new apps, so the app uses the widget instead. That means no SoundCloud search, and long likes lists load only the first batch with full details.
- Liked Songs queues at most 100 tracks from the one you tap, because Spotify has no playable context for Liked Songs.
