# ShockHub ⚡

ShockHub is a sleek desktop shock-control hub built for speed, style, and chaos-on-command.

![ShockHub Installer Loading](assets/installer-loading.gif)

## Vibe Check

- **One dashboard, full control**: OpenShock + PiShock in one place
- **Snappy manual actions**: Shock, Vibrate, Sound, Stop, presets, shortcuts
- **Voice triggers**: say (or hear) a phrase, get a reaction, fully offline
- **Game-aware integrations**: VRChat and League live hooks
- **Windows + Linux**: installer for Windows, AppImage and `.deb` for Linux
- **Clean dark UI**: minimal clutter, fast workflows, readable debug tooling

## What's New in 0.2.0

- **Voice Triggers**: offline speech-to-text that fires actions when your phrases are heard, in its own tab
- **Whisper engine**: default speech engine (whisper.cpp, `base.en`); much better with accents and crowded audio. Vosk stays as a lighter fallback you can switch to
- **Fuzzy matching**: Exact, Strict, Balanced (default) or Loose, set globally or per phrase
- **Per-app audio capture**: listen to just the apps you pick (e.g. only VRChat), or the whole system, or a mic
- **New shocker picker**: one consistent picker everywhere you choose shockers
- **Grouped action log**: one entry per command instead of one line per shocker, with per-shocker failures
- **Linux builds**: AppImage and `.deb`
- **Removed**: the Arena Breakout Infinite integration (old settings are ignored automatically)

## Features

### Control System

- Combined controls with per-shocker targeting
- Intensity + duration sliders
- Quick presets (`Light`, `Medium`, `Heavy`)
- Keyboard shortcuts: `Ctrl+1` Shock, `Ctrl+2` Vibrate, `Ctrl+3` Sound, `Ctrl+0` Stop
- Instant emergency stop

### Provider Support

- **OpenShock**: token-based API access
- **PiShock**: username + API key + script name + share codes
- Provider-specific shocker discovery and routing

### Voice Triggers

Its own **Voice Triggers** tab. Speech recognition runs locally, so nothing is sent to the cloud.

- **Engine** (pick one):
  - **Whisper** (default): whisper.cpp with the `base.en` model, running on CPU; much better with accents and busy audio, uses more CPU while people talk
  - **Vosk**: lightweight fallback for weaker PCs. If Whisper fails to start, switch to Vosk
- **Matching** (global, with an optional per-phrase override):
  - `Exact`: word for word
  - `Strict`: small slips like `good gurl`
  - `Balanced` (default): similar-sounding words like `could girl`
  - `Loose`: rough near-misses, with more false triggers
- Phrases shorter than 4 letters always use Exact, so they don't fire by accident
- Whisper is primed with your trigger phrases, so those words are more likely to come through correctly

- **Audio source** (pick one):
  - **Whole system audio**: everything you hear (Windows loopback, or the default output monitor on Linux)
  - **Selected applications**: one or more apps from a searchable list with refresh; only those apps are heard
  - **Input device**: a mic or virtual audio cable
- **Your own phrases**: add, edit, delete, enable/disable as many as you like
- Per phrase: action (Shock / Vibrate / Sound), target shockers, intensity, duration, cooldown, whole-word or contains matching, and fuzzy level
- Matching ignores case and punctuation
- Live transcript of what was heard; fired triggers show up in the action log
- Emergency stop also stops listening until you turn it back on
- Comes with an example: `good girl` → light Vibrate (change or delete it)

### Shocker Picker

Everywhere you choose shockers (manual controls, League, each voice trigger) uses the same picker:

- Shockers shown as chips, grouped by provider and hub
- `All` / `None` / `Invert` buttons and a clear summary (e.g. `2 of 3 selected`)
- For integrations, nothing selected means **all shockers**, and `None` really means none
- Existing saved selections carry over

### Integrations

- **VRChat** via OSCQuery/OSC parameter mapping
- **League of Legends** local live-client data (`https://127.0.0.1:2999`)

### Logs & Debug

- One log entry per command, e.g. `Vibrate 20% 1s → 3 shockers (A, B, C)`, with the source (Manual, VRChat, League, Voice, Emergency stop)
- Expand an entry to see each shocker; failed shockers and their errors are highlighted
- Filter by type, search by shocker, source or error; copy/export include the grouped info
- Resend an entry to all of its shockers
- Debug console capture with duplicate compression (`xN`)

## Install

### Windows

Run `ShockHub-<version> Setup.exe`. The installer isn't code-signed, so SmartScreen may warn you: click **More info → Run anyway**.

### Linux

- **AppImage**: `chmod +x ShockHub-<version>-x64.AppImage` and run it (needs FUSE; otherwise run it with `--appimage-extract-and-run`)
- **Debian/Ubuntu**: `sudo apt install ./shockhub_<version>_amd64.deb`

## Platform Notes & Requirements

### Voice triggers on Windows

- Selected-applications capture needs **Windows 10 version 2004 or newer** (x64)
- Each chosen app is captured together with the processes it starts. If an app plays sound through a separate helper process, select that one too
- Windows may ask for microphone permission the first time (Settings → Privacy → Microphone)
- Whole system audio includes everything you hear, including music and ShockHub itself

### Voice triggers on Linux

- Needs PulseAudio or PipeWire (with `pipewire-pulse`) and the `pactl` / `parec` tools (`pulseaudio-utils` on Debian/Ubuntu)
- Apps only show in the list while they are playing audio, so start the sound, then hit **Refresh**
- Games running through Proton/Wine may show up under a Wine process name rather than the game's name
- The League hook targets a Windows game and simply waits if it can't reach it

### Recognition tips

- Both bundled models are English. Whisper handles slang and accents far better than Vosk, but made-up words may still come out as something else; fuzzy matching helps with near-misses
- Whisper listens in short rolling windows, so a phrase usually fires within about a second of being said; on slow CPUs switch to Vosk
- Short phrases that are said clearly work best. Background music or several people talking at once lowers accuracy, so picking just the app you care about helps a lot
- Use a cooldown so one sentence doesn't fire twice

## Building From Source

```bash
npm install
npm start            # downloads the speech models on first run
npm run lint
npm test
npm run make:win     # Windows installer (on Linux this needs wine + mono)
npm run make:linux   # AppImage + .deb
```

The speech models (`models/`, ~40 MB Vosk + ~78 MB Whisper) and the whisper.cpp binaries (`whisper/`) aren't stored in git; `npm run fetch-model` downloads them and they're bundled into every build.

## Where Your Data Lives

Installed runtime files are stored in Electron `userData`:

- Windows: `%APPDATA%/ShockHub/config.json` and `actions.log`
- Linux: `~/.config/ShockHub/config.json` and `actions.log`

These files are user-local and are not bundled into the packaged app.

## Security

Config exports include API credentials. Treat exported files like secrets.

## Safety Disclaimer

By using ShockHub, you accept full responsibility for device usage and outcomes.

The author is not responsible for any unwanted shocks, injuries, damages, or other harm resulting from use or misuse of this software.

Always follow proper safety guidance for shock-collar devices, including manufacturer instructions and best practices. Do not place electrodes on the chest, head, neck, or spine.

## License

MIT, see [LICENSE](LICENSE).
