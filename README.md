# VoiceCraft

Convert e-books (FB2, EPUB, TXT) to MP3 audiobooks using various Text-to-Speech technologies.

<img width="1868" height="1683" alt="image" src="https://github.com/user-attachments/assets/b5f7e440-2a5f-4c6f-8d00-754d617b4d5c" />

## Features

- **Nine TTS providers on Windows x64** - RHVoice, Piper, Silero, Coqui XTTS-v2, Bark Small, ElevenLabs, VoxCPM2, Higgs Audio v3 and Qwen3-TTS
- **60+ voices** - Multiple voices in Russian and English
- **Format support** - FB2, EPUB, TXT
- **Speed control** - from 0.5x to 2.0x
- **Multiple themes** - Light/dark/system theme support
- **Multi-language UI** - English and Russian interface
- **Auto-splitting** - large books split into parts
- **GPU acceleration** - Vulkan for VoxCPM2, Higgs and Qwen3-TTS. The Python engines have separate CUDA and DirectML settings.

## TTS Providers

### 1. RHVoice
**Speed: Fast | Quality: Good | Offline**

Lightweight offline engine based on Windows SAPI with minimal installation size (~15 MB per voice). Provides instant speech generation with very low CPU usage, making it perfect for converting large books quickly.

#### Russian voices:
- Aleksandr (Male)
- Irina, Anna, Elena (Female)

#### English voices:
- Bdl, Alan (Male)
- Slt, Clb (Female)

Download: [RHVoice releases](https://github.com/RHVoice/RHVoice/releases)

### 2. Piper (ONNX models)
**Speed: Fast | Quality: Good | Offline**

Neural TTS engine powered by ONNX Runtime. Offers excellent voice quality with fast generation — processes text 10-50x faster than real-time on most CPUs.

#### Russian voices (4):
- Denis, Dmitri, Ruslan (Male)
- Irina (Female)

#### English voices (29):
**US voices:** Amy, Kathleen, Kristin, HFC Female, LJSpeech (Female) • Arctic, Bryce, Danny, HFC Male, Joe, John, Kusal, L2Arctic, Lessac, LibriTTS, Norman, Reza Ibrahim, Ryan, Sam (Male)

**GB voices:** Alba, Cori, Jenny Dioco, Southern English Female (Female) • Alan, Aru, Northern English Male, Semaine, VCTK (Male)

Download models: [Piper Voices](https://github.com/rhasspy/piper/releases/tag/v1.2.0)

### 3. Silero (PyTorch)
**Speed: Medium | Quality: Excellent | Offline**

Advanced neural TTS engine built on PyTorch. Delivers natural, expressive speech with excellent prosody.

#### Russian voices (5):
- Aidar, Eugene (Male)
- Baya, Kseniya, Xenia (Female)

#### English voices (4):
- Male 1, Male 2 (Male)
- Female 1, Female 2 (Female)

Models download automatically on first use (~100-200 MB).

### 4. Coqui XTTS-v2
**Speed: Slow | Quality: Premium | Offline**

State-of-the-art multilingual model with 14 built-in speaker voices. Produces the most natural-sounding speech among local engines with exceptional emotional range and prosody.

#### Voices (14, same for all languages):
**Female:** Claribel Dervla, Daisy Studious, Gracie Wise, Tammie Ema, Alison Dietlinde, Ana Florence, Annmarie Nele, Asya Anara

**Male:** Andrew Chipper, Badr Odhiambo, Dionisio Schuyler, Royston Min, Viktor Eka, Abrahan Mack

Supports 17 languages including Russian, English, Spanish, French, German, Italian, Portuguese, Polish, Turkish, Dutch, Czech, Arabic, Chinese, Japanese, Hungarian, Korean, and Hindi.

### 5. Bark Small
**Speed: Slow | Quality: Experimental | Offline**

Suno Bark Small is a generative text-to-audio model for expressive short-form speech. It supports Russian and English speaker presets and can produce pauses, laughter, sighs and other non-verbal sounds. Bark is best treated as experimental for audiobooks because it can deviate from the exact source text more than conventional TTS models.

#### Russian voices:
- 10 Bark Russian speaker presets

#### English voices:
- 10 Bark English speaker presets

Model downloads during Bark setup. GPU acceleration is supported through CUDA or DirectML when available, with CPU fallback for DirectML generation issues.

### 6. ElevenLabs (Cloud API)
**Speed: Fast | Quality: Premium | Online**

Premium cloud-based TTS with cutting-edge AI voice synthesis. Offers studio-quality output with remarkable naturalness.

#### Russian voices:
- Adam (Male)
- Rachel (Female)

#### English voices:
- Adam, Josh, Sam (Male)
- Rachel, Domi, Bella (Female)

**Setup:**
1. Create account at [ElevenLabs](https://elevenlabs.io/)
2. Get API key from your profile
3. Add to `.env` file:
```
ELEVENLABS_API_KEY=your_api_key_here
```

### 7–9. Local speech with audio.cpp (Windows x64)

Select a model, download it, choose a device and play a preview before opening a book.
The first install also downloads the shared [audio.cpp 0.9.9](https://github.com/0xShug0/audio.cpp/releases/tag/v0.9.9)
runtime (59 MB). Each set of [GGUF weights](https://huggingface.co/audio-cpp/audio.cpp-gguf) is optional.

| Model | Download | Voice controls |
| --- | ---: | --- |
| VoxCPM2 original | 4.96 GB | Voice description, optional recorded reference |
| Higgs Audio v3 TTS 4B Q8_0 | 5.10 GB | Optional recording, emotion and inline speech controls |
| Qwen3-TTS 12Hz 1.7B VoiceDesign BF16 | 4.18 GB | Voice description |
| Qwen3-TTS 12Hz 1.7B Base Q8_0 | 2.70 GB | Clone a recording with an optional transcript |
| Qwen3-TTS 12Hz 1.7B CustomVoice Q8_0 | 2.82 GB | Nine speakers and a delivery instruction |

These models use FFmpeg and run locally without Python. Automatic selection prefers
a discrete Vulkan GPU over integrated graphics and retries on CPU if GPU synthesis
fails. A manually selected device stays fixed. Download size differs from peak VRAM use.
Close other GPU workloads before synthesizing. For a consistent narrator across a
book, use a clean 3–30 second recording of one speaker you have permission to use.
VoiceCraft uses the whole clip. For Qwen Base, enter exactly what the speaker says
or leave the transcript empty to match only the speaker's timbre.
For previously saved recordings over 30 seconds and up to 60 seconds, the app
shows a notice and uses only the first 12 seconds. The original stays intact.

To keep a voice created by Qwen VoiceDesign, play a short preview, choose **Save
voice** and name the recording. VoiceCraft selects the saved clip and its transcript
in clone mode. Download Base if prompted, then check a different sentence before
starting the book. Without a saved sample, VoiceDesign can change the narrator's
timbre between fragments. VoxCPM2 and Higgs reuse their first generated fragment
when no recording is selected.

Each mode shows its download size and installation status. Use the menu next to
the size to open the models folder, reinstall a package or remove it while keeping
saved voices. Downloads can be cancelled and resumed. The app verifies SHA-256 before installation.
Packaged builds store these files under `%APPDATA%\voicecraft\tts_resources\audio-cpp`.
Development builds use the project’s `tts_resources/audio-cpp` directory.

```mermaid
flowchart LR
  UI[Model and voice selection] --> IPC[Electron main process]
  IPC -->|Install on demand| Assets[Verified runtime and GGUF]
  Assets --> CLI[audio.cpp]
  IPC -->|Book or preview| CLI
  CLI --> Vulkan[Vulkan GPU]
  CLI --> CPU
  Vulkan --> FFmpeg
  CPU --> FFmpeg
  FFmpeg --> WAV[Preview]
  FFmpeg --> MP3[Book parts]
```

Run `node --test scripts/test-audio-downloads.cjs scripts/test-audio-models.cjs scripts/test-native-profiles.cjs scripts/test-native-tts.cjs scripts/test-server-lifecycle.cjs`
to test downloads, voice settings, device selection and text splitting. For a hardware smoke test set
`VOICECRAFT_NATIVE_SMOKE=1` after installing VoxCPM2, Higgs, Qwen VoiceDesign and FFmpeg in development.

## Installation

### Prerequisites

- Node.js 18+
- Windows 10/11
- Python 3.9+ (for Silero and Coqui)

### Quick Start

1. **Clone repository**
```bash
git clone <repo-url>
cd voicecraft
```

2. **Install dependencies**
```bash
npm install
```

3. **Setup TTS components**

Run the universal setup script:

```bash
# Via npm (recommended)
npm run setup

# Or directly via PowerShell
powershell .\scripts\setup-all.ps1
```

This will install:
- Piper TTS
- FFmpeg
- Silero TTS
- Coqui XTTS-v2
- Bark Small

4. **Download voice models**

#### For RHVoice:
Download and install from [RHVoice releases](https://github.com/RHVoice/RHVoice/releases). Voices will be automatically detected after installation.

#### For Piper:
Download voices from [Piper releases](https://github.com/rhasspy/piper/releases/tag/v1.2.0) and extract to:
```
tts_resources/piper/voices/
```

Structure:
```
tts_resources/
  piper/
    voices/
      ru_RU/
        denis/
          medium/
            ru_RU-denis-medium.onnx
            ru_RU-denis-medium.onnx.json
      en_US/
        lessac/
          medium/
            en_US-lessac-medium.onnx
            en_US-lessac-medium.onnx.json
```

#### For Silero:
Models download automatically on first use (~100-200 MB).
```bash
# Install only Silero
npm run setup:silero
```

#### For Coqui XTTS-v2:
Model downloads automatically on first use (~2 GB). Requires Python 3.9+ and GPU recommended for faster generation.

#### For Bark Small:
Model downloads during setup. Requires Python 3.9+ and GPU recommended for faster generation. Use shorter previews first because Bark is generative and may not follow long text exactly.

#### For ElevenLabs:
Add your API key to `.env` file:
```
ELEVENLABS_API_KEY=your_api_key_here
```

## Usage

### Development mode
```bash
npm run dev
```

### Build application
```bash
npm run build
npm run package
```

## Project Structure

```
voicecraft/
├── electron/               # Electron main process
│   ├── main.ts            # Main process entry point
│   ├── preload.ts         # IPC bridge (preload script)
│   ├── main/
│   │   ├── window.ts      # Window management
│   │   └── handlers/      # IPC handlers
│   └── services/
│       ├── parser.ts      # Book parsing
│       ├── setup/         # Dependency installation
│       └── tts/           # TTS services
├── src/                   # React frontend
│   ├── App.tsx           # Main component
│   ├── i18n/             # Internationalization (EN/RU)
│   ├── components/       # UI components
│   ├── hooks/            # React hooks
│   ├── fsm/              # State machine
│   └── utils/            # Utility functions
├── tts_resources/        # TTS resources
│   ├── piper/           # Piper TTS
│   ├── silero/          # Silero TTS
│   ├── coqui/           # Coqui XTTS-v2
│   ├── ffmpeg/          # FFmpeg for conversion
│   └── tts_server.py    # Python TTS server
├── scripts/
│   ├── setup-all.ps1    # Universal setup
│   ├── setup-silero.ps1 # Setup only Silero
│   └── release.cjs      # Release automation
└── .env                 # Environment variables (API keys)
```

## Performance

| Provider    | Speed    | Quality    | Model Size   | Type     | Recommendation            |
|-------------|----------|------------|--------------|----------|---------------------------|
| RHVoice     | Fast     | Good       | ~15 MB       | CPU      | Quick processing          |
| Piper       | Fast     | Good       | ~50 MB       | CPU      | Balanced option           |
| Silero      | Medium   | Excellent  | ~100-200 MB  | CPU/GPU  | Natural Russian voices    |
| Coqui       | Slow     | Premium    | ~2 GB        | CPU/GPU  | Best offline quality      |
| Bark Small  | Slow     | Experimental | ~4.8 GB     | CPU/GPU  | Expressive short passages |
| ElevenLabs  | Fast     | Premium    | Cloud        | API      | Best overall quality      |

### GPU Acceleration

Silero and Coqui support hardware acceleration for faster speech generation:

| Accelerator | Supported GPUs | PyTorch Size | Speed Boost |
|-------------|----------------|--------------|-------------|
| **CUDA**    | NVIDIA (GTX 10xx+, RTX series) | ~2.3 GB | 3-10x |
| **DirectML** | AMD Radeon on Windows | ~250 MB | 2-5x |
| **CPU**     | Any | ~150-200 MB | Baseline |

CUDA is available for Silero, Coqui and Bark. DirectML is available for Coqui XTTS-v2 and Bark Small.

#### Enabling GPU Acceleration

1. **During initial setup**: When installing Silero, Coqui or Bark, select your preferred accelerator (CUDA, DirectML, or CPU). DirectML appears for Coqui and Bark when an AMD Radeon GPU is detected.

2. **Change accelerator later**: Go to Settings → TTS Setup → click "Reinstall" button next to Silero or Coqui to change the accelerator

#### Requirements

**For NVIDIA CUDA:**
- NVIDIA GPU with CUDA support (GTX 10xx or newer recommended)
- Latest NVIDIA drivers installed
- Automatically detected via `nvidia-smi`

**For AMD DirectML:**
- AMD Radeon GPU on Windows
- Latest AMD Adrenalin drivers installed
- DirectML dependencies are installed automatically
- Coqui voice cloning runs on CPU for cloned-voice requests when DirectML is selected, because XTTS voice cloning uses operations that DirectML does not support
- Bark DirectML support is experimental; if a DirectML generation operation fails, the Bark script retries on CPU

#### Auto-Detection

The application automatically detects available GPUs:
- Priority order: CUDA → DirectML → CPU
- GPU name and VRAM are displayed in the setup dialog
- If no compatible GPU is found, CPU mode is used

### Parallelization

- **RHVoice**: up to 30 parallel threads
- **Piper**: up to 10 parallel threads
- **Silero**: up to 5 parallel threads
- **Coqui**: 1 thread (sequential processing)
- **ElevenLabs**: up to 3 parallel requests

## Troubleshooting

### RHVoice not working
- Install RHVoice from [official releases](https://github.com/RHVoice/RHVoice/releases)
- Restart application after installation
- Voices are detected automatically via Windows SAPI

### Piper not working
- Make sure voice models are downloaded
- Check directory structure
- `.onnx` and `.onnx.json` files must be in same folder

### Silero slow generation
- Normal - it uses PyTorch models
- First run downloads models (~100-200 MB)
- For large books consider Piper or RHVoice

### Coqui XTTS-v2 issues
- First run downloads ~2 GB model
- GPU recommended for faster generation
- Requires Python 3.9+
- Check that `tts_resources/coqui/venv` exists

### Bark Small issues
- Bark is generative and may deviate from long source text
- Use short previews to evaluate a speaker preset before converting a book
- DirectML support is experimental; CPU fallback can be slower on AMD
- Check that `tts_resources/bark-*/python/python.exe` and `generate.py` exist

### ElevenLabs not working
- Check that API key is set in `.env` file
- Verify API key is valid at elevenlabs.io
- Check internet connection

### FFmpeg errors
- Make sure FFmpeg is installed: `npm run setup`
- Check that `tts_resources/ffmpeg/ffmpeg.exe` exists

## License

MIT

## Acknowledgements

- [RHVoice](https://github.com/RHVoice/RHVoice) - Lightweight SAPI voices
- [Piper](https://github.com/rhasspy/piper) - Fast ONNX TTS models
- [Silero](https://github.com/snakers4/silero-models) - Natural PyTorch voices
- [Coqui TTS](https://github.com/coqui-ai/TTS) - State-of-the-art XTTS-v2 model
- [Suno Bark](https://github.com/suno-ai/bark) - Generative text-to-audio model
- [ElevenLabs](https://elevenlabs.io/) - Premium cloud TTS
- [FFmpeg](https://ffmpeg.org/) - Audio conversion
