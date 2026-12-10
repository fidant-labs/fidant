# 0066: No dark home-screen icon

- Status: Accepted
- Date: 2026-11-29
- Linear: FID-412
- Features: pages

This record amends 0035 (`docs/decisions/0035-logo-flips-with-the-theme.md`), which stays Accepted. Read 0035's exception for `public/apple-touch-icon.png` with the added reason and the trigger for looking again in this record's Decision.

## Context

- 0035 makes the logo flip with the theme, except in the two bitmaps. `public/apple-touch-icon.png` (the home-screen and share-sheet icon) and `public/favicon.ico` always show the light form, a black tile with a white mark. So a phone in dark mode shows a black tile on its home screen.
- FID-412 asked whether any phone or browser lets a website offer a dark home-screen icon, and to use it if one does.
- What the sources said, read on 2026-11-29, for the platforms checked: iOS and iPadOS, Chrome and Android. Firefox, Samsung Internet, Edge and desktop installs such as Safari's Add to Dock were not checked. Nothing was tested on a device.
  - iOS and iPadOS: Apple documents no dark or tinted icon for a website added to the home screen. Native apps can ship dark and tinted icons (Apple's Human Interface Guidelines, https://developer.apple.com/design/human-interface-guidelines/app-icons). For a website the icon is `apple-touch-icon`, and no source found gives it a theme. The Safari 18 and Safari 26 release notes (https://developer.apple.com/documentation/safari-release-notes) say nothing about dark or tinted home-screen icons. In the Apple developer forum thread "iOS 18 - PWA App Icons: Dark and Tinted Appearance" (https://developer.apple.com/forums/thread/761615, posts from August to December 2024, no answer from Apple), a user reports that with home-screen icons on Automatic, iOS 18 shows a generated dark version of a web app's icon in notifications and Settings, "The home screen icon stays light though". The only workaround posted there is a script that points the `apple-touch-icon` link at a dark image when `prefers-color-scheme: dark` matches, which fixes the form when the user adds the page and "doesn't update if the user switches", so the user must add the page again.
  - Chrome: "Dark mode support for web apps" (https://chromestatus.com/feature/5714780426862592), the manifest member `user_preferences` from the WICG explainer (https://github.com/WICG/manifest-incubations/blob/gh-pages/user-preferences-explainer.md), lets a manifest give dark-mode `theme_color` and `background_color`. Chrome's entry covers only those colours, not icons, and lists it as not supported on Android. It ran as an origin trial in Chrome 99 to 114 and was last updated in 2022. No shipped stage is listed. The explainer also allows icon overrides, but no browser is named as shipping them.
  - Android: a manifest icon with `purpose: "monochrome"` (https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/icons) is a one-colour silhouette. Android 13's themed icons tint an app's monochrome layer with the wallpaper's colours (https://developer.android.com/develop/ui/views/launch/icon_design_adaptive). That is a third form, not the dark one. No Chrome documentation found says whether an installed web app uses it.
- Fidant has no web app manifest.

## Options considered

| Option                                                                        | For                                                                                       | Against                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep the light form in `apple-touch-icon.png` (chosen)                        | Nothing to build. One home-screen icon, the form 0035 uses where it can't know the theme. | A phone in dark mode shows a black tile on its home screen.                                                                                                                                                                             |
| Point `apple-touch-icon` at a dark image when the page runs in the dark theme | The icon matches the theme the page had when the user added it.                           | It never flips afterwards: a user who adds the page in the dark theme keeps a light tile in the light theme. Apple doesn't document that Safari reads a link a script changed. A second bitmap to keep in step with the logo. Untested. |
| A manifest with `user_preferences` dark icons                                 | The declared way, if a browser ships it.                                                  | No browser is known to read it. It would add a manifest only for a member nothing reads.                                                                                                                                                |
| A manifest icon with `purpose: "monochrome"`                                  | Android's themed icons may use it.                                                        | Not the dark form, which is what FID-412 asks for. Unconfirmed for websites. It would add a manifest and a third drawing of the logo.                                                                                                   |

## Decision

- `public/apple-touch-icon.png` keeps the light form, as 0035 says. The reason now includes this one: none of the platforms checked, as of 2026-11-29, offers a website a dark slot for its home-screen icon. `public/favicon.ico` is a tab icon, not a home-screen icon, and keeps it for 0035's reason alone.
- Look again when an Apple or Chrome release note, or the manifest specification, adds a dark or colour-scheme icon for websites, or when a test on a device shows a platform using a dark form for a website.

## Consequences

- 0035's consequences stand.
- The record rests on documentation and forum reports. A platform that turns out to offer a dark form calls for a new record that amends this one.
