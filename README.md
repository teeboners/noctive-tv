# Noctive TV

A smart TV on your Windows PC. It runs Android TV 16 in a window, with the Play Store, your own APKs, and casting to the other screens in your home.

Try the menu on the [website](https://teeboners.github.io/noctive-tv/), without installing anything. It also has a one-minute film of what the app does.

<p>
  <img src="themes/preview-window.jpg" width="32%" alt="The Picture Window theme: a mountain range at dusk through a big window, with the apps lined up on the sill">
  <img src="themes/preview-curtain.jpg" width="32%" alt="The Curtain theme: a red theater curtain opening on the selected app">
  <img src="themes/preview-dial.jpg" width="32%" alt="The Dial theme: an old TV set with a tuning knob and the apps listed like stations">
</p>

## Install

1. Get the installer from the [latest release](../../releases/latest) and open it. Windows may say it doesn’t recognize the publisher, because the program isn’t signed. Click **More info**, then **Run anyway**.
2. Pick your language: English, Spanish, French, or Portuguese. The TV will use it too, and you can change it later.
3. Accept Google’s license. The rest happens on its own: the TV installs, downloads Android (1.45 GB, just once), and it’s ready. If the download gets cut off, it picks up where it left off.
4. If Windows virtualization is off, the TV offers to turn it on. That takes administrator permission and a restart.

You need 64-bit Windows 10 or 11, a processor with virtualization, 8 GB of RAM, and 16 GB of free disk space.

### Google’s direct links

Setting up takes three files. They come straight from Google’s servers, and the TV checks that each one arrives intact:

| File | Size | SHA-256 |
| --- | --- | --- |
| [Android TV 16, with the Play Store](https://dl.google.com/android/repository/sys-img/android-tv/x86_64-36_r04.zip) | 990 MB | `4572051a587a35ceb5c72f8bc6b008ef80141a7b4dfbbf4907c886f8b507e097` |
| [Android Emulator](https://dl.google.com/android/repository/emulator-windows_x64-16428233.zip) | 455 MB | `3b524b6e0f1f5506d3d81af62ec9ce15b2a6f80f467e99574e167514ca181401` |
| [Android tools](https://dl.google.com/android/repository/platform-tools_r37.0.1-win.zip) | 8 MB | `45f4d63113e895ebde0c90f194099a4676b6ac653bd28d54314a9e022bbc1a99` |

**Installing without internet:** download them ahead of time and leave them in the same folder as the installer, without renaming them.

If Google ever pulls one of them, the TV gets the current version from Google’s catalog instead.

## What it does

- **Official apps.** Play Store, YouTube, YouTube Music, Spotify, Twitch, and Kick are on the menu from the start. The first time, you sign in with a Google account and install them from the Play Store.
- **Downloader.** Type a code or paste a link, and the app downloads and installs itself.
- **Your apps.** Everything you install shows up on the menu. Its icon fills the same space as the official ones. Right-click an app to open it, zoom its icon, cast it, force stop it, clear its data, or uninstall it.
- **Playback controls.** Move the mouse over any app and they come up at the bottom: **Back**, pause, 10 seconds back or forward, previous and next, and a timeline you can drag. Your keyboard’s media keys work too, and so does the space bar.
- **Casting.** Send any app to a Chromecast, a TV with Google Cast, a Miracast screen, or any browser on your network (iPad, iPhone, Android, PC, another TV). On your network the picture goes straight there, like a video call: less than half a second behind, with the sound in sync. The browser doubles as a remote. You can pause, skip ahead, go full screen, type, and open another app.
- **Watch parties.** Share a temporary link and people watch what you’re watching, in any browser, with the chat next to the picture or right on top of it. They don’t install anything or need an account. You set how many can join, 30 or 60 FPS, and, if you want, a password. Each guest sees how many frames per second they’re getting. The link can go through your own internet (your public IP), through Cloudflare, or stay on your network.
- **Volume boost.** For the movie you can barely hear with everything turned all the way up. **Boost**, on the app bar, adds up to 20 dB (about four times as loud) without distortion. Each app remembers its own setting.
- **Three themes.** Pick one in **Settings > Personalize**, where you can also change the TV’s name and color. **Picture Window** looks out on a mountain range that changes with the time of day, or on your own photo. **Curtain** is a theater curtain that opens on the app you’re about to pick. **Dial** is an old TV set with a tuning knob.
- **Four languages.** English, Spanish, French, and Brazilian Portuguese. Guests see the watch party in their own browser’s language if it’s one of these, and in English if it isn’t.
- **Settings.** The gear at the top right has everything else in one place. In **Performance** you decide how much RAM, how many cores, which graphics, and what resolution Android gets. **Restart Android** is for when something gets stuck, and it doesn’t delete anything.
- **Updates.** When there’s a new version, **New version** shows up on the menu. Press it, and the TV downloads it, installs it, and opens again on its own. **Settings > Updates** says which version you have.

The [guide](GUIDE.md) covers the controls, the known issues, and how to fix them. For anything else, [ask a question](../../discussions/categories/q-a) or [report a problem](../../issues/new/choose).

## Development

```powershell
npm install
npm start       # opens the TV
npm test        # runs the tests
npm run dist    # builds dist/Noctive-TV-Setup.exe
```

If your PC already has the Android SDK with the emulator and the `system-images;android-36;android-tv;x86_64` image, the TV uses that and downloads nothing.

| File | What it does |
| --- | --- |
| `OPEN_TV.cmd` | Opens the TV with a double-click, without a terminal. It needs `npm install` first. |
| `main.js` | Main process: turns Android on and off, opens and installs apps, handles downloads and casting. |
| `index.html`, `nav.js` | The TV menu, its panels, and moving around with the arrow keys. |
| `themes/` | The three themes: what they share, a stylesheet for each one, the moving curtain, the fonts, and the landscapes. |
| `i18n.js`, `locales/` | The translations. |
| `preload.js`, `screen.js`, `sound.js` | Draw Android’s picture and record it live for casting, with the sound lined up. |
| `components.js` | Finds or downloads Android, creates the virtual TV, and applies the hardware settings. |
| `scrcpy.js` | Mouse, keyboard, and sound, using the scrcpy server in `android/`. |
| `booster.js` | Volume boost: takes Android’s sound past its maximum, with `android/Volume.java`. |
| `cast.js`, `proto.js` | Find Google Cast receivers, talk to them, and feed them the video. They also serve the link for browsers. |
| `tv.html` | The page behind the link: watch the TV and control it, upright or sideways. |
| `browser.js`, `player.js` | Video for any browser, either direct (WebRTC) on the home network or as MP4, and the player inside both pages. |
| `room.js`, `room.html` | Watch parties: the door (how many, password), the chat, each guest’s picture, and the page they open. |
| `overlay.js`, `themes/overlay.css` | The chat on top of the picture, with its box to write in: the same on the TV and on the guests’ page. |
| `router.js` | Parties over your own internet: the public IP, and opening the port on the router with UPnP. |
| `tunnel.js` | Parties through a Cloudflare link, with `cloudflared` (downloaded the first time). |
| `updater.js`, `download.js` | Asks GitHub for new versions, and downloads and installs them. |
| `admin.js` | The firewall rule and Windows virtualization. Windows always asks first. |
| `playback.js` | Playback controls: knows what’s playing and how each app likes to be paused, with `android/Playback.java`. |
| `android-launcher.js` | adb, and opening apps while watching for crashes. |
| `android/` | The TV’s own empty keyboard, app reader, volume boost, and playback control. To compile them: `node scripts/build-no-keyboard.js`. |
| `docs/` | The website, in English and Spanish. Its download button always gets the latest release, so the installer keeps the same name in every version. `docs/app/` is a copy of the menu that runs there: after changing the menu, `node website.test.js --copy` copies it again. |
| `build/` | The icon, the installer’s own steps, and Google’s license with an introduction in each language. |

### Translations

The English text is the key. `t('Full screen')` in the code, or plain text in the HTML, gets looked up in `locales/es.json`, `locales/fr.json`, or `locales/pt-BR.json`. `npm test` fails if a language is missing a text or still has one that’s no longer used.

To add a language, create its file in `locales/` and list it in `i18n.js`. For the installer, add it to `installerLanguages` in `package.json` and to `build/installer.nsh`, and write its `build/license_XX.txt`. The theme fonts only cover the Latin alphabet, so other scripts need fonts too.

## Credits

Android, the emulator, and the Play Store belong to Google. They’re not in this repository or in the installer, because their license doesn’t allow redistributing them. `android/scrcpy-server` comes from [scrcpy](https://github.com/Genymobile/scrcpy) (Apache 2.0). `cloudflared` comes from [Cloudflare](https://github.com/cloudflare/cloudflared) (Apache 2.0); it isn’t in the installer either, and gets downloaded from its official releases the first time you start a party through Cloudflare. The fonts use the [SIL Open Font License](themes/fonts/OFL.txt). The logos on the menu come from [Simple Icons](https://simpleicons.org) and are trademarks of their owners.

Noctive TV is an independent project. It isn’t affiliated with or endorsed by Google, or by any of the companies whose apps and logos appear in it.

## License

Copyright (C) 2026 teeboners

Noctive TV is free software: you can use it, study it, change it, and share it under the [GNU General Public License](LICENSE), version 3 or any later version. If you share a changed version, you have to share its code too, under this same license. It comes with no warranty.

This covers Noctive TV’s own code. Everything listed under [Credits](#credits) keeps its own license.
