<p align="center"><img src="public/stemfold.svg" alt="Stemfold logo" width="96"></p>
<h1 align="center">Stemfold</h1>
<p align="center">Separate a song into vocals and instrumental, on your own device.</p>
<p align="center"><a href="https://stemfold.vercel.app/"><strong>Open Stemfold</strong></a></p>

<p align="center">
  <img src="branding/badges/react.svg" alt="React">
  <img src="branding/badges/vite.svg" alt="Vite">
  <img src="branding/badges/js.svg" alt="JavaScript">
  <img src="branding/badges/python.svg" alt="Python">
</p>

## What you can do

- Split a mixed audio file into a vocal track and an instrumental track.
- Preview each track, trim it with handles or exact times, and download it as WAV.
- Work without uploading your music. The web app runs the separation model in your browser.
- Run higher-quality RoFormer models through an optional local engine on Apple Silicon Macs.

## Use the app

1. Drop an audio file onto **Source audio** or click the picker. Browser support varies by codec. MP3 and PCM WAV are good starting points.
2. Click **Split audio**. On the first browser run, Stemfold fetches the separation model and ONNX runtime. The first run can take longer than later runs.
3. Play or download **Track A · Vocals** and **Track B · Instrumental** independently.
4. To export a clip, open the track’s trim controls. Drag the two handles or enter start and end times in seconds. Click **Preview trim** to prepare the clip, then play it or click **Download selection**.

Trimmed WAVs copy the selected sample frames and preserve the source stem. Output stays in the current browser session for the hosted version, so download anything you want to keep before refreshing.

## Engines and limits

| Engine | Where it runs | Audio limits | Model |
| --- | --- | --- | --- |
| Browser | Recent desktop browsers with Web Audio and WebAssembly | 100 MB, 5 minutes | UVR MDX-Net Voc FT |
| RoFormer · High quality | Python on Apple Silicon | 100 MB, 15 minutes | Gabox Mel-Band RoFormer InstV7n |
| RoFormer · Fast | Python on Apple Silicon | 100 MB, 15 minutes | ZFTurbo Mel-Band RoFormer Vocals v1 |

The hosted app downloads model and runtime assets. It never sends the source recording or output stems to Vercel or to the model host. WebGPU is preferred where the browser supports it. ONNX Runtime can fall back to WebAssembly, which takes longer. Start with a short clip when testing a new device. Separation quality varies by material and engine.

The Python engine binds to loopback. It decodes input with FFmpeg and runs one separation job at a time. Its WAV URLs are temporary. Older jobs are cleaned up on subsequent uploads, and the default temporary results directory is removed on normal shutdown.

## Run locally

Use **Node.js 24 LTS** and npm. The frontend works by itself.

```sh
git clone https://github.com/clankclankclankclank/stemfold.git
cd stemfold
npm ci
npm run dev
```

Vite prints the local URL. To build and serve the production bundle locally:

```sh
npm run build
npm run preview
```

Run the tests with `node --test model.test.js`.

### Optional Apple Silicon engine

Use Python 3.12 on an Apple Silicon Mac with FFmpeg on your PATH. Use a macOS version supported by the MLX wheel installed for your Python version. The first RoFormer run downloads model weights, and the High quality model also caches a converted copy on disk. Allow approximately 2 GB for the model cache in addition to the Python environment.

```sh
brew install ffmpeg
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm ci
npm run build
.venv/bin/python app.py --port 8070
```

Open <http://localhost:8070/>. Flask serves the built React app and its audio endpoints on the same origin. During frontend development, keep Flask running on port 8070 and run `npm run dev` in a second terminal. Vite proxies the local audio endpoints. If the local engine is detected, the app defaults to High quality and offers all three engines. Flask also includes a standalone local page for Python runs before the React bundle is built.

### Local API

| Method and path | Purpose |
| --- | --- |
| `GET /health` | Reports the local MLX engine to the frontend. |
| `POST /split` | Receives multipart `audio` and optional `quality` (`fast` or `high`). Requires `X-Requested-With: AudioSplitter`. Returns temporary URL paths under `tracks.vocals` and `tracks.instrumental`. |
| `GET /tracks/<job-id>/<stem>.wav` | Returns the full WAV. Add both `start` and `end` query parameters in seconds to request a trimmed WAV. |

Errors from the split and trim endpoints use an `error` string in JSON. An invalid trim range returns HTTP 400. A concurrent split returns HTTP 409.

## Deploy to Vercel

Import your fork into Vercel and select the **Vite** preset. The root directory is the repository root. Vercel installs npm dependencies, runs `npm run build`, and serves `dist/`. No environment variables or Vercel Functions are required.

The response headers in `vercel.json` enable cross-origin isolation for threaded WebAssembly. Keep both headers if moving the frontend to another host. Cross-origin model and runtime assets also need compatible CORS headers.

The Vercel site uses the browser engine. The Python engine requires an Apple Silicon Mac and runs separately on localhost.

## Project layout

| Path | Responsibility |
| --- | --- |
| `src/main.jsx` | React workspace, file picker, engine selection and processing status |
| `src/TrackCard.jsx` | Stem preview, full download, timeline and precision trim controls |
| `src/audio.js` | Browser and local separation adapters, WAV clipping and object URL cleanup |
| `app.py` | Local Flask API, FFmpeg decode, MLX inference and WAV streaming |
| `local.html` | Standalone interface for running Python without a frontend build |
| `vercel.json` | Static deployment and WebAssembly runtime headers |

## Troubleshooting

- **The browser cannot read the file.** Try PCM WAV or MP3. A browser may reject files whose codecs it cannot decode. The local Python engine supports additional codecs through FFmpeg.
- **The browser model cannot load.** Check access to Hugging Face and jsDelivr, then retry. Use a recent desktop browser. Try a short input if the browser runs out of GPU or system memory.
- **RoFormer is missing from the engine selector.** Start Flask on port 8070 and load the local URL. The Vercel deployment uses its own browser engine.
- **A local download expired.** Run the split again. Download the desired outputs before restarting Flask.

## Credits

Browser separation uses [web-audio-separation](https://github.com/incidentist/web-audio-separation), [ONNX Runtime Web](https://onnxruntime.ai/docs/get-started/with-javascript/web.html), and the [Ultimate Vocal Remover](https://github.com/Anjok07/ultimatevocalremovergui) MDX model. The macOS engine uses [MLX Audio Separator](https://github.com/ssmall256/mlx-audio-separator), with models from [ZFTurbo and Gabox](https://huggingface.co/ssmall256/mlx-audio-separator). Model weights are downloaded at runtime and are outside this repository.

## License

Stemfold is available under the [MIT License](LICENSE). Models and dependencies keep their own licenses.
