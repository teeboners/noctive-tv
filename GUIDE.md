# Using Noctive TV

1. Open it from the **Noctive TV** shortcut. Your apps show up right away, and Android finishes starting in about 15 seconds. If you pick an app before that, it opens as soon as it’s ready.
2. The app runs inside the window. The mouse clicks and drags, the wheel scrolls, and you type on your own keyboard (Ctrl+V pastes). **Esc** or **right-click** goes back.
3. Move the mouse and **Back** and the playback controls come up at the bottom. They hide on their own.
4. The bar at the top has **Menu** (the app stays open), **Back**, the arrows and **OK**, **Boost**, **Cast**, full screen (F11 works too), and ✕ to close the app. It hides on its own. To bring it back, move the mouse to the top edge.
5. **Right-click** one of your apps, or press the Menu key, to open it, zoom its icon, cast it, force stop it, clear its data, or uninstall it. The last two ask first.
6. The gear at the top right opens **Settings**. It has the TV’s look, its performance and its updates, your downloads, a browser, a way to install apps from files on this PC, and the button to restart Android. **Esc** or the arrow goes back.
7. **Settings > Personalize** is where you choose the theme (**Picture Window**, **Curtain**, or **Dial**), the language, the TV’s name, and its color. Themes preview as you click them, and the change sticks when you save.
8. Closing the window, with ⏻ or with the X, turns Android off too.

## Pausing, rewinding, and skipping

The strip at the bottom shows up when you move the mouse and there’s something playing.

| Control | What it does |
| --- | --- |
| **Pause** and **Play** | Same as the space bar or your keyboard’s media keys. For 5 seconds after you type a letter, the space bar types a space. |
| **10 back** and **10 forward** | Click several times and it adds up. If the app doesn’t say what minute it’s at, you get **Rewind** and **Fast forward** instead, and each one moves as much as the app decides. |
| **Previous** and **Next** | Only when the app has something before or after. |
| Timeline | Drag it, or click anywhere on it. It only shows up if the app reports how long the video is. |

A click on the picture is for the app, and the strip stays out of the way for 4 seconds so you can use the app’s own controls. Every app is different: most of them answer to the playback keys, and some only know the remote’s OK and arrows. The TV tries one way and then the other, and remembers what worked.

## Official apps

YouTube, YouTube Music, Spotify, Twitch, and Kick install from the Play Store. The first time you open one, the Play Store asks you to sign in with a Google account. Once an app is installed, its button opens it directly. They don’t come preinstalled because they belong to other companies, and their licenses don’t allow handing out copies.

**Downloader** is for everything else. Type an AFTVnews code or paste a link, and the app downloads and installs itself. If the link is a web page, the page opens, and any app you download there gets installed too.

## When the sound is too quiet

Some movies are recorded so low that every volume control all the way up still isn’t enough. Slide **Boost** on the top bar and you’ll hear it right away, from **Normal** to **+20 dB**. Every 10 dB sounds about twice as loud, and anything that would go over the limit gets compressed, so it doesn’t distort. Each app remembers its own setting, so what one of them needed doesn’t leave another one blaring.

When you cast, the other device gets the boosted sound too. The exceptions are watch parties and **Play sound here too**: in those cases Android hands over the copy before boosting it, so it sounds the way it was recorded.

## Casting

It works with any app, because it sends Android’s picture and sound. You can keep watching on the PC, use the menu, open another app, or minimize the window. The link shows up in a column next to the picture, which shrinks to make room for it. The column hides when the first device connects, and the cast button brings it back.

- **Browser (iPad, iPhone, Android, PC, another TV):** choose **Watch in a browser** and open the link the TV shows you on the other device. Any browser will do. On your network it goes straight there, like a video call: about 0.4 seconds behind the PC, with the sound in sync. If the device or the network won’t allow that, within a few seconds it switches to regular video, about 2 seconds behind. The code in the link changes every time and stops working when you stop casting.
- **Chromecast, Google TV, or a TV with Google Cast:** it’s on the list if it’s turned on and on the same network. It runs about 2 seconds behind.
- **Miracast:** opens the Windows wireless display panel, which shows the whole PC.

The sound comes out only on the other device. To hear it on the PC as well, use **Play sound here too** in that column. Some apps don’t let their sound go to both places, and with those you’ll only hear it on the PC.

The first time, Windows asks for administrator permission to let in connections from your local network. Without that, the other device can’t get the picture. If it still won’t start, make sure both are on the same network and that the router doesn’t keep Wi-Fi and wired devices apart.

### Controlling the TV from the other device

The page behind the link is also the remote. Held upright, the buttons sit below the picture. Held sideways, they’re above it. In full screen, and on a phone held sideways, they hide on their own and come back when you tap the picture.

| Button | What it does |
| --- | --- |
| Play or pause, Rewind, Fast forward | Controls **the app on the TV**, so you don’t miss anything while it’s paused. If an app ignores them, tap its own on the picture. |
| Stop | Pauses the app and stops showing it on that device. |
| Full screen | On the iPhone only the video itself can go full screen, with Apple’s own buttons. Pausing there pauses the app too. |
| Back, arrows, OK | Work like any remote. Hold one down and it repeats. |
| Keyboard | Sends text to the app. Tap where it should go first. |
| Apps | Opens another one of your apps. |
| Sound | Mutes that device. Its volume is set with its own buttons. |

You can also tap the picture like a phone screen, and on a PC the mouse and keyboard work just like they do in the TV window.

Anyone with this link can see your TV and control it, so keep it for your own devices. To invite other people, start a watch party: guests can only watch.

### Watch party

To watch together, go to **Cast**, then **Watch party with chat**. Choose how people join, how many of them can (up to 10, not counting you), 30 or 60 FPS, and a password if you want one. The TV gives you the link to copy and send.

| How they join | Link | What it takes |
| --- | --- | --- |
| **Directly to this PC** | `http://YOUR-PUBLIC-IP:8098/code` | From anywhere, straight to your PC. Windows asks for administrator permission to open port 8098 to the internet (just that one, and just for the TV). If your router has UPnP, the TV opens the port by itself. If not, it tells you how to forward TCP port 8098 to your PC in the router’s settings, which you do once for every party. It won’t work if your provider shares your IP with other customers (CGNAT), and the TV tells you when it notices. |
| **Through a Cloudflare link** | `https://….trycloudflare.com/code` | From anywhere, without touching the router, and with CGNAT too. The first time, the TV downloads 53 MB (`cloudflared`) to your PC. Nobody needs a Cloudflare account, and guests don’t install anything. The TV shows you the link once it works, which usually takes less than half a minute. It’s free, but Cloudflare offers it for testing and doesn’t promise it will always be available. |
| **On your network only** | `http://YOUR-PC-IP:8098/code` | Only for people on your Wi-Fi or cable. Windows asks for permission the first time. |

The direct link and the one on your network use plain `http`, with no encryption, so don’t reuse a password you have somewhere else. With the direct link, anyone who has it can also see your public IP. At home, use the network link the TV shows you, because many routers don’t let you use the public IP from inside.

- Guests open the link, type their name (and the password, if there is one), and see what you see, with sound. You keep hearing it on the PC. Some apps don’t allow their sound to be captured, usually movie apps with copy protection, which don’t allow the picture either. The party goes on without sound in that case.
- Guests see the app you open, not the TV menu. While you’re on the menu, their page says so, and the picture comes back by itself.
- **Chat:** it sits next to the picture, along with the link and who’s in. Press Esc or click the picture to give the keyboard back to the app. The × closes the column, and the cast button brings it back. Guests have the same layout: they can hide the chat, or put the picture and the chat on the whole screen.
- **Chat on the picture:** when you close the column, the chat moves onto the picture. Each message shows up small at the bottom left for a few seconds, in a bubble with that person’s color. Move the mouse to bring back the last few, along with a box to write in: click it, type, and press Enter or **Send**. Esc gives the keyboard back to the app, and so do 10 seconds without writing anything. On the menu, the chat is always in view. To have it on the picture with the column open too, check **Show the chat on the picture too**, above the chat.
- Guests check that same option to have the chat and its box on their own picture, in full screen too. It’s off by default, and each person turns it on for themselves. On an iPhone it doesn’t show in the video’s own full screen, which has room for nothing else.
- **Staying together:** each guest’s page shows how far behind you it is and catches up by itself, so everyone sees the same thing at the same time. **Resync** catches up right away. On your network it’s about 0.4 seconds behind, like the cast link. Over the internet or through Cloudflare, it measured 1.6 seconds behind on a test PC, with guests within 0.2 seconds of each other. Add whatever your connection takes.
- **30 or 60 FPS:** 30 is enough for movies (they’re shot at 24) and most shows. Pick 60 for sports and games; it only makes a difference if the app plays them at 60. Next to the delay, each guest’s page shows how many frames per second they’re getting. A steady number is a good sign: 24 with a movie, 30 or 60 with the rest. If it drops, their device can’t keep up, or your PC has too many guests at 60. If the picture stops to load every so often, their connection or yours can’t keep up, and 30 FPS takes half the bandwidth. While the picture is paused, there’s no number.
- The link lives only as long as the party. It stops working when you click **End the party**, close the TV, or restart Android. When the party is full, nobody else gets in until someone leaves.
- It works in any browser on a PC, Android, iPhone, or iPad. iPhones on iOS 17.0 or older run about 5 seconds behind.
- Each guest uses up to 4 Mb/s of your upload, or 8 at 60 FPS, and a little of your graphics card (with 10 guests and a movie, about 10% of a 24-thread processor). At 60, that same PC kept up with 8 guests; with 10, each one got about 40 FPS.

## Performance

**Settings > Performance** sets how much of the PC Android gets. The recommended values are worked out for each PC. Saving restarts Android and closes any open apps, but nothing gets deleted.

- **Memory (RAM):** past 4 GB it doesn’t get any faster. More only helps if you keep a lot of apps open, and your PC goes without it while the TV is on.
- **Processor cores, at most:** it’s a limit, not what it uses. A movie takes less than one, and on a fast PC 2 are enough. The emulator uses 6 at most, even if your PC has more.
- **Graphics:** an NVIDIA card also decodes the video. “No graphics card” is only for when the picture looks wrong, because it takes four or five times as much processor and saves nothing.
- **Resolution:** 720p helps the most on a modest PC.

## Updates

When there’s a new version, **New version** shows up on the menu, next to the gear. It takes you to **Settings > Updates**, which always says what version you have and can look for a newer one.

## If something goes wrong

- **An app is stuck, or Android isn’t responding:** open **Settings** and click **Restart Android**. It works even if Android is completely frozen.
- **It won’t start:** the menu tells you why, and the details are in `%APPDATA%\noctive-tv\Diagnostics\emulator.log`. With a game open that uses anti-cheat software (EA FC, for example), Windows won’t let the virtual TV start. If the TV was already on when you opened the game, it keeps working.
- **The other device or a guest stutters or sounds bad:** how each one is doing gets written every 15 seconds to `%APPDATA%\noctive-tv\Diagnostics\casting.log`. There, `stalls` is how many times it ran out of video because of the network, and `cushion` is how many seconds it keeps ahead (it grows with every stall).
- **A guest can’t open the Cloudflare link:** some networks block `trycloudflare.com`. They can try another one, like their phone’s data, or you can start the party again and pick another way to join.
- **An app closes as soon as it opens:** the TV shows the error and saves it in that same folder.
- **Something else:** [ask a question](../../discussions/categories/q-a) or [report a problem](../../issues/new/choose).

## If you had Mi Smart TV

That was this app’s first name. If the PC already has it, Noctive TV uses the same Android, so your apps, sign-ins, and settings are already there. The two can’t be open at once. In that case, the virtual TV is called `MiSmartTV`, and the settings, the downloads, and `Diagnostics` are in `%APPDATA%\simulador-gtv`. Uninstalling Noctive TV leaves all of that alone.

## How it’s built

- **Virtual TV:** the `NoctiveTV` AVD, Android TV 16 (API 36) with the Play Store, on port 5580 (`emulator-5580`). Its apps and data are in `%USERPROFILE%\.android\avd\NoctiveTV.avd`.
- **Setup:** the installer shows Google’s license. Once it’s accepted, the installer leaves two files in `%LOCALAPPDATA%\NoctiveTV`: `language.txt`, with the chosen language, and `license-accepted.txt`, with the folder it was in. When the TV opens, it takes Google’s files from that folder or downloads them (`PARTS`, in `components.js`). If you change a version, change its link in `README.md` and in every `build/license_*.txt`. A test catches any mismatch.
- **Updates:** when it opens, the TV asks GitHub for the latest release (`updater.js`). If its tag, like `v1.0.1`, is higher than `version` in `package.json`, the menu offers it. Pressing the button downloads the installer to `%LOCALAPPDATA%\NoctiveTV\update`, checks it against the SHA-256 that GitHub publishes, turns Android off, and runs it silently (`/S --updated --force-run`). To put out a version, raise `version`, run `npm run dist`, and publish a release with that tag and `dist/Noctive-TV-Setup.exe` attached.
- **Languages:** the English text is the key (`i18n.js`). The page asks the main process for its texts before it first draws. The pages for other devices come in one version per language, chosen by the `Accept-Language` header. Party notices travel in English with their values on the side, so each guest reads them in their own language.
- **Architectures:** x86_64 and arm64-v8a, the latter through `libndk_translation.so`. There’s no 32-bit ABI. Pages are 4096 bytes.
- **Always a cold start** (`-no-snapshot`). The emulator’s quick boot saves a picture of Android’s state when it closes. If the PC shut down with the TV open, that picture ended up damaged and the next start froze. Closing it then saved the frozen state, so it kept happening forever.
- **Picture:** the emulator hands it over uncompressed through shared memory and announces each frame over gRPC, protected by a key and only inside the PC (`screen.js`). Right after the first frame it replaces the shared file with an empty one, and the reader has to follow it from the second frame on. A still screen sends only the first.
- **Mouse, keyboard, and sound when casting:** the scrcpy 4.1 server, included in `android/`. The mouse and the keyboard stay connected for as long as Android is on, so an app answers as soon as it shows. It insists on its exact version, so if you replace it, change `VERSION` in `scrcpy.js` too.
- **Volume boost:** `booster.js` leaves `android/Volume.java` running on Android (with `app_process`, nothing gets installed). It puts a `LoudnessEnhancer` on the mix of all apps and takes each change through its input. It only starts when it’s used, and if it crashes, the next change or the next app you open brings it back. Measured on a test Android: +15 dB raises the sound exactly 15 dB, and a nearly full-scale tone with +20 dB comes out at -4.7 dBFS, without clipping.
- **Playback:** `playback.js` leaves `android/Playback.java` running on Android for as long as it’s on (with `app_process`, like the boost). Every 150 ms it looks at which app is in front, whether it’s making any sound, and its media session, and it says so only when something changes. That’s also how the TV knows when an app closed, when Android is asking for a permission, and when an app was installed or removed. To pause, it tries the session first, then the playback key, then OK, and moves on if the app ignores the key or nothing changes in a second. Android offers the keys an app ignores to whatever is playing in the background; the TV stops them there, so pausing a movie doesn’t start the music.
- **Recording for casting:** every device that’s watching gets its own recording (`screen.js`), so each one starts up to date. The Chromecast gets Matroska with Opus. Browsers get MP4 with H.264 and AAC, the only thing all of them can play. Each frame goes in at the moment Android delivers it (`MediaStreamTrackGenerator`), because `canvas.captureStream` takes them on its own clock and they come out uneven. It records 30 per second, because at 60 the recorder takes twice the bandwidth; only a watch party can ask for 60. There’s silence in the background the whole time: without sound Chromium doesn’t deliver the picture either, and Android can take a while to send any, or never send it.
- **Sound when casting:** Android sends it in bursts, up to 0.1 s late. `sound.js` runs on the window’s audio thread (AudioWorklet), keeps 0.2 s in reserve, and plays it out evenly. If Android’s clock runs differently from the PC’s, it makes up for it by reading up to 0.4% faster or slower. Don’t do this by lining up one `AudioBufferSourceNode` per packet: when their length isn’t a multiple of 128 samples, Chromium rounds where each one starts and it sounds broken.
- **Direct (WebRTC), only on the home network:** the page sends its offer to `tv/n.rtc` (at a party, only if it’s “On your network only”) and the TV window answers with one connection per device (`screen.js`). There are no servers in between and no STUN, only local addresses, and the answer includes only the PC address the request came in on (WSL and virtual machines add others). Anyone not coming from a private IP gets a 409 and goes on with the MP4. The same happens if it doesn’t connect in 6 s, and that page doesn’t try again. The page asks for H.264 (the TV compresses it with half the processor VP8 needs, and the iPad decodes it in hardware). The offer also gets stereo and a starting bitrate, or it would begin at 320x180. The picture goes out 320 ms late (`DIRECT_DELAY`) to match the sound: measured with flashes and beeps on a test Android, it lands between -18 and -5 ms in Chrome, Edge, and Firefox. A data channel says `end` when the TV stops casting, and when the page closes (`pagehide`) the TV knows right away. The first `RTCPeerConnection` takes 0.7 s to build, so the window prepares it when casting starts and the page does when it opens.
- **Browsers:** `browser.js` serves the MP4 in pieces, and `player.js`, inlined in both pages, puts it together with MediaSource (on the iPhone, ManagedMediaSource, which Safari only opens with `disableRemotePlayback`). Each piece is a whole answer, and the page asks for it before it exists, three ahead. A single answer that never ends doesn’t get through a Cloudflare quick tunnel, which holds the data back until there’s plenty of it. The recorder delivers each piece only when it’s finished. Each one starts with a full frame (`videoKeyFrameIntervalDuration`) and lasts 0.33 s. Longer pieces put the picture further behind, and shorter ones look worse. The recorder’s timestamps jitter, so they get rewritten: the sound becomes continuous and the picture follows Android’s beat. If the browser has no MediaSource or can’t read it, HLS takes over with 1 s pieces.
- **FPS on the guest’s page:** `fps()` in `player.js` counts the frames the video has shown in the last 3 seconds, and starts over after loading or a pause. When it’s direct, it asks the connection, because Firefox only counts them there. A still picture goes out 10 times a second (`keepAlive`, in `screen.js`), so around 10 it says nothing: it would look like a bad connection.
- **Cushion:** the player starts with 0.9 s of video already downloaded (0.6 s at a party) and never changes speed, because Safari drops the sound every time that happens. If it runs out of video, it saves up a bigger cushion before going on, and after a minute without stalls it returns to the starting one. The “Live” button in the iPhone and iPad player jumps to the very end of what has arrived, where there’s nothing left to play, so the page brings it back with the starting cushion.
- **Sound in sync with the picture:** the sound takes a while to leave Android and then waits in its reserve. In Matroska that’s declared in the header (260 ms). In MP4 both tracks start at 0, so the picture is held back 230 ms. Direct viewing holds it back 320 ms. If you change the reserve in `sound.js`, change those three numbers too. For the same reason, the recording waits for a frame before it starts.
- **Controlling the TV through the link:** the commands arrive over HTTP with the link’s code, in order, and go to Android the same way as the PC’s. Only the playback keys and the ones in `REMOTE_KEYS` (`main.js`) are accepted.
- **Watch party:** `room.js` serves the page (`room.html`), the chat, and each guest’s picture. For the chat, the page asks for what’s new, and the answer waits up to 25 s until there’s something. Server-Sent Events don’t get through a quick tunnel. With the direct link and on your network, it listens on all the PC’s networks on fixed port 8098, so the one forwarded by hand on the router always works. Through Cloudflare, it listens only inside the PC (127.0.0.1).
- **Direct link:** `router.js` asks `api.ipify.org` for the public IP and opens the port on the router with UPnP, on a 2-hour lease that gets renewed. It closes the port when the party ends. If an earlier party of this TV still had the port, it takes it over. If another device has it, it leaves it alone. The firewall rule opens port 8098, and nothing else, to any address, and only for this program (`admin.js`).
- **Cloudflare link:** a *quick tunnel* (`tunnel.js`) with `cloudflared` 2026.11.2, version and SHA-256 pinned, in `%LOCALAPPDATA%\NoctiveTV\cloudflared`. It runs with its own user folder, so it doesn’t read a `~/.cloudflared/config.yml` the PC may have, and under its own process name, so one left running can be closed without touching any other cloudflared. The link’s name takes a few seconds to exist, so the TV asks Cloudflare’s own name servers until they know it, and only then shows the link. One in ten takes minutes, so after 15 s the TV asks for another link. A guest who opened it sooner would get an error that their network could remember for a minute. This is the only way in where the cookie carries `Secure` (a browser would drop it over http) and where the visitor IP that Cloudflare sends is trusted.
- **Party sync:** the recording says what time it started, and the page measures the difference between the clocks with `/time` (the fastest of 5 requests). That’s how it works out how far behind it is. Everyone aims for the same distance from the host, and whoever falls further behind catches up in one jump.
- **No Google layout:** when Android starts, the TV turns off the Google TV home screen and switches to an empty keyboard of its own, because Google’s pops up on screen even with a physical one. To undo it, remove those commands from `unlockInstalls` in `main.js` and run `adb -s emulator-5580 shell pm enable com.google.android.tvlauncher` and `adb -s emulator-5580 shell ime reset`.
- **No “Clear cache”** on the app menu: on this Android, adb doesn’t have the `INTERNAL_DELETE_CACHE_FILES` permission and the request never gets an answer.
- **Unsigned APKs:** they get signed automatically if the PC has Android’s development tools and Java. If not, the TV tells you.

## Checking every app

With Noctive TV on, open a terminal in this folder and run:

```powershell
npm run diagnose
```

This **opens every installed app**, keeping its data, and writes `diagnostics/launcher-check.json`. It doesn’t install anything or check playback.
