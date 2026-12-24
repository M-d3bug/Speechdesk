# Speechdesk

A fast, local-first web app for audio and video transcription and speech cleanup. Everything runs directly in your browser using WebGPU or WASM—your media never leaves your device, and it can be installed as an offline PWA.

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

## GitHub Pages Deployment

A GitHub Actions workflow is included at `.github/workflows/deploy.yml`.

1. Push this repository to GitHub on the `main` branch.
2. In your repository, go to **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **GitHub Actions**.

Each push to `main` builds with the correct repository base path and deploys automatically.
