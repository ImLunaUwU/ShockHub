# ShockHub ⚡

ShockHub is a sleek desktop shock-control hub built for speed, style, and chaos-on-command.

![ShockHub Installer Loading](assets/installer-loading.gif)

## Vibe Check

- **One dashboard, full control** — OpenShock + PiShock in one place
- **Snappy manual actions** — Shock, Vibrate, Sound, Stop, presets, shortcuts
- **Game-aware integrations** — VRChat and League live hooks, plus offline voice triggers
- **Clean dark UI** — minimal clutter, fast workflows, readable debug tooling

## Features

### Control System

- Combined controls with per-shocker targeting (shared shocker picker)
- Intensity + duration sliders
- Quick presets (`Light`, `Medium`, `Heavy`)
- Instant emergency stop

### Provider Support

- **OpenShock**: token-based API access
- **PiShock**: username + API key + script name + share codes
- Provider-specific shocker discovery and routing

### Integrations

- **VRChat** via OSCQuery/OSC parameter mapping
- **League of Legends** local live-client data (`https://127.0.0.1:2999`)

### Voice Triggers

Own **Voice Triggers** tab. Offline speech-to-text (Vosk, English) listens to audio and fires actions when your phrases are heard.

- Audio source (pick one):
  - **Whole system audio**: Windows loopback, or a PulseAudio/PipeWire monitor on Linux
  - **Selected applications**: one or more processes from a searchable list, captured on their own
    (Windows 10 2004+ process loopback; Linux PulseAudio/PipeWire per-stream monitor via `parec`)
  - **Input device**: mic / virtual cable
- Per-phrase action (Shock / Vibrate / Sound), target shockers, intensity, duration, cooldown, whole-word or contains matching
- Case- and punctuation-insensitive matching, live transcript, fired triggers in the action log, stops on emergency stop
- Ships with an example `good girl` → light Vibrate you can edit or delete
- The ~40 MB speech model is bundled in installers (`npm run fetch-model` downloads it for dev builds)

### Shocker Picker

Everywhere shockers are chosen (manual controls, League, each voice trigger) uses the same picker:
chips grouped by provider/hub with All / None / Invert. For integrations an empty selection means *all shockers*.

### Platforms

- Windows: Squirrel installer (`npm run make:win`)
- Linux: AppImage + `.deb` (`npm run make:linux`); the League hook targets a Windows game and simply waits if unreachable

### Logs & Debug

- Action log filtering + export; one entry per command (e.g. `Vibrate 20% 1s → 3 shockers (A, B, C)`) with expandable per-shocker results and failures
- Debug console capture with duplicate compression (`xN`)

## Where Your Data Lives

Installed runtime files are stored in Electron `userData`:

- `%APPDATA%/ShockHub/config.json`
- `%APPDATA%/ShockHub/actions.log`

These files are user-local and are not bundled into the packaged app.

## Security

Config exports include API credentials. Treat exported files like secrets.

## Safety Disclaimer

By using ShockHub, you accept full responsibility for device usage and outcomes.

The author is not responsible for any unwanted shocks, injuries, damages, or other harm resulting from use or misuse of this software.

Always follow proper safety guidance for shock-collar devices, including manufacturer instructions and best practices. Do not place electrodes on the chest, head, neck, or spine.

## License

MIT — see [LICENSE](LICENSE).