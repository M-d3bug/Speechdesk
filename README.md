# Speechdesk

A fast, local-first web app for audio and video transcription and speech cleanup. Everything runs directly in your browser using WebGPU or WASM—your media never leaves your device, and it can be installed as an offline PWA. Summaries are the one exception: they send the text of a transcript to a service you choose, with your own key, unless you pick the small model that runs on your device.

## Features

- **Transcribe** — Speech-to-text with **Whisper** (99+ languages: Tiny, Base, Small, Large v3 Turbo) or **Phonon-2.5** (25 European languages), with balanced phrase or word-synced timestamps.
- **Speech Utilities** — Standalone local tools powered by **Desert Ant Labs**:
  - **Clear** — Denoise and enhance speech to 48 kHz WAV with loudness measurement.
  - **Uhm** — Detect and trim filler words with per-item cut/restore.
  - **Who** — Speaker diarization with renameable speaker labels.
  - **Ear** — Automatic spoken language detection with confidence scores.
- **Workflows & Batch Queue** — Chain tools automatically (e.g., `Clear → Uhm → Transcribe`), process multiple files, override per-file language, and export `.TXT` or `.ZIP` bundles.
- **Transcript Editing & Preview** — Synced waveform player, video preview with live captions, inline editing, find & replace, undo/redo, clipboard copy, and exports (`.TXT`, `.SRT`, `.VTT`, `.JSON`, `.CSV`, `.MD`, `.ASS`, `.LRC`) with configurable subtitle wrapping.
- **Offline & Fast** — Installable PWA with cached AI models (per-model cache manager), light & dark modes, and COOP/COEP service worker isolation for multi-threaded CPU WASM alongside WebGPU.

## Run Locally

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

Run unit tests:

```bash
npx tsx --test src/utils/*.test.ts
```
