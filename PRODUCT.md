# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(Installed as a PWA on Mac and Windows; wrapped in a thin native SwiftUI/WKWebView shell, sideloaded via Xcode, on iPhone.)

## Stack

Plain HTML/CSS/JS, no build step, no dependencies. Hosted on GitHub Pages. iOS shell generated with XcodeGen.

## Users

One person (the owner) listening across a Mac, a Windows PC and an iPhone. Wants one calm player for both their Spotify library and SoundCloud, instead of two apps.

## Product Purpose

Singularity: a lightweight personal music player that unifies the owner's Spotify account (playlists, liked songs, albums, top artists, recently played) and SoundCloud (likes, pasted tracks/playlists), and lets playback move between the three devices.

## Positioning

Personal, single-user, no App Store. Spotify is the source of truth for library and playback state; Spotify Connect is the cross-device handoff.

## Capabilities and Constraints

- Spotify: OAuth PKCE (no secret). Development Mode: owner Premium required, max 5 users. Playlist items readable only for playlists the user owns or collaborates on; others play by context URI. Search limit max 10. Library writes use `PUT/DELETE /me/library`.
- Spotify audio cannot be downloaded. In-app playback uses the Web Playback SDK on desktop browsers; iPhone controls the Spotify app via Connect (the SDK does not run on iOS).
- SoundCloud: public API registration is gated (Artist Pro / approval, token exchange needs a secret). Playback uses the SoundCloud Widget API with a username or pasted URLs; no search.
- Cross-device: Spotify library/state syncs through Spotify. SoundCloud sources are stored per device.

## Brand Commitments

Singularity: a supermassive black hole pulling both libraries into one place. Dark only, near-black `#08080B` space with cool neutral surfaces, one accretion-amber accent `#FF8A34` with a photon-white highlight `#FFF1D6`; never violet. Sora for UI and display at weight 500 with tight tracking, Martian Mono for timecodes and counts. The brand moment is a ray-traced black hole (WebGL, real light bending) that flies in on Home, sits smaller behind every other page and glides between framings, and appears in Now Playing; it is also the app icon. The disk orbits with Keplerian shear, faster while music plays, and on Home a turning, breathing lens (Chromium) warps items scrolling past it. Signature: whatever you play is pulled into the player along a curve. Calm, lively motion: orbit ring around playing art, cover resolves out of a blur on track change, photon-trail scrubber. Apple-styled, Emil Kowalski motion discipline, reduced-motion respected.

## Evidence on Hand

No artwork or logos supplied. All imagery comes from Spotify/SoundCloud album art at runtime.

## Product Principles

1. Music first: album art and the current track carry the interface.
2. Fast over clever: instant load, no build, no framework.
3. One source of truth per service; never fake sync the services do not provide.
4. Feels native on each device: safe areas, touch targets, keyboard and media keys.
