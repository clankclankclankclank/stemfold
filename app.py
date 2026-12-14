import argparse
import json
import math
import re
import shutil
import struct
import subprocess
import sys
import time
import wave
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock
from uuid import uuid4

from flask import Flask, Response, jsonify, request, send_from_directory, url_for


ROOT = Path(__file__).resolve().parent
MODEL_DIR = ROOT / ".models"
QUALITY_MODELS = {
    "fast": ["--model_filename", "mel-roformer-zfturbo-vocals-v1-mlx"],
    "high": [
        "--model_filename", "mel_band_roformer_instrumental_instv7n_gabox.ckpt",
        "--mdxc_overlap", "5", "--save_converted_safetensors",
    ],
}
TRACK_NAMES = {"Vocals": "vocals", "Instrumental": "instrumental"}
MAX_UPLOAD_MB = 100
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
MAX_AUDIO_SECONDS = 15 * 60
RESULT_LIFETIME = 60 * 60
AUDIO_FORMATS = "aac,aiff,flac,matroska,webm,mov,mp4,m4a,mp3,ogg,wav"


class AudioError(Exception):
    pass


def prepare_audio(upload, job_dir):
    source = job_dir / "upload"
    audio = job_dir / "mix.wav"
    upload.save(source)
    if source.stat().st_size > MAX_UPLOAD_BYTES:
        raise AudioError(f"Choose a file under {MAX_UPLOAD_MB} MB.")

    try:
        subprocess.run(
            [
                "ffmpeg", "-nostdin", "-v", "error", "-xerror",
                "-protocol_whitelist", "file", "-format_whitelist", AUDIO_FORMATS,
                "-i", str(source), "-map", "0:a:0", "-map_metadata", "-1",
                "-t", str(MAX_AUDIO_SECONDS + 1),
                "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", str(audio),
            ],
            check=True,
            capture_output=True,
            timeout=120,
        )
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise AudioError("This audio could not be read. Try MP3, WAV, M4A, FLAC or OGG.") from exc

    source.unlink()
    with wave.open(str(audio), "rb") as decoded:
        duration = decoded.getnframes() / decoded.getframerate()
    if duration > MAX_AUDIO_SECONDS:
        raise AudioError("Choose audio up to 15 minutes long.")
    if duration < 0.1:
        raise AudioError("Choose audio at least 0.1 seconds long.")
    return audio


def separate_audio(audio, job_dir, quality):
    command = [
        str(Path(sys.executable).with_name("mlx-audio-separator")), str(audio),
        *QUALITY_MODELS[quality], "--model_file_dir", str(MODEL_DIR),
        "--output_dir", str(job_dir), "--output_format", "WAV",
        "--custom_output_names", json.dumps(TRACK_NAMES),
    ]
    subprocess.run(command, check=True, timeout=1200)
    for name in TRACK_NAMES.values():
        with wave.open(str(job_dir / f"{name}.wav"), "rb") as track:
            if not track.getnframes():
                raise AudioError("The separator produced an empty track. Try another file.")
    audio.unlink()


def trim_wav(path, raw_start, raw_end):
    with wave.open(str(path), "rb") as track:
        channels = track.getnchannels()
        sample_width = track.getsampwidth()
        rate = track.getframerate()
        total_frames = track.getnframes()

    try:
        start, end = float(raw_start), float(raw_end)
    except (TypeError, ValueError):
        raise AudioError("Enter a start and end time in seconds.") from None
    if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end):
        raise AudioError("The end time must be after the start time.")
    if end > (total_frames + 0.5) / rate:
        raise AudioError("The trim range must fit within the track.")

    first_frame = round(start * rate)
    end_frame = min(round(end * rate), total_frames)
    frames = end_frame - first_frame
    if frames <= 0:
        raise AudioError("The selected range is too short.")

    frame_size = channels * sample_width
    data_size = frames * frame_size
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF", 36 + data_size, b"WAVE", b"fmt ", 16, 1,
        channels, rate, rate * frame_size, frame_size, sample_width * 8,
        b"data", data_size,
    )

    def audio_chunks():
        with wave.open(str(path), "rb") as track:
            track.setpos(first_frame)
            yield header
            for offset in range(0, frames, 16_384):
                yield track.readframes(min(16_384, frames - offset))

    return Response(
        audio_chunks(),
        mimetype="audio/wav",
        headers={"Content-Length": str(len(header) + data_size), "Cache-Control": "no-store"},
    )


def create_app(results_dir):
    app = Flask(__name__, static_folder=None)
    app.config.update(
        MAX_CONTENT_LENGTH=MAX_UPLOAD_BYTES + 64 * 1024,
        TRUSTED_HOSTS=["localhost", "127.0.0.1"],
    )
    processing = Lock()

    @app.get("/")
    def index():
        if (ROOT / "dist" / "index.html").is_file():
            return send_from_directory(ROOT / "dist", "index.html", max_age=0)
        return send_from_directory(ROOT, "local.html", max_age=0)

    @app.get("/assets/<path:filename>")
    def frontend_asset(filename):
        return send_from_directory(ROOT / "dist" / "assets", filename)

    @app.get("/stemfold.svg")
    def icon():
        return send_from_directory(ROOT / "public", "stemfold.svg")

    @app.get("/health")
    def health():
        return jsonify(engine="mlx")

    @app.after_request
    def isolate_browser_runtime(response):
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"
        return response

    @app.errorhandler(413)
    def too_large(_error):
        return jsonify(error=f"Choose a file under {MAX_UPLOAD_MB} MB."), 413

    @app.post("/split")
    def split():
        if request.headers.get("X-Requested-With") != "AudioSplitter":
            return jsonify(error="Open the local Audio Splitter page to upload a file."), 403

        quality = request.form.get("quality", "fast")
        if quality not in QUALITY_MODELS:
            return jsonify(error="Choose Fast or High quality."), 400

        upload = request.files.get("audio")
        if not upload or not upload.filename:
            return jsonify(error="Choose an audio file first."), 400
        if not processing.acquire(blocking=False):
            return jsonify(error="Another file is processing. Try again when it finishes."), 409

        job_id = uuid4()
        job_dir = results_dir / job_id.hex
        try:
            cutoff = time.time() - RESULT_LIFETIME
            for previous in results_dir.iterdir():
                if re.fullmatch("[0-9a-f]{32}", previous.name) and previous.stat().st_mtime < cutoff:
                    shutil.rmtree(previous, ignore_errors=True)

            job_dir.mkdir()
            audio = prepare_audio(upload, job_dir)
            separate_audio(audio, job_dir, quality)
            tracks = {
                name: url_for("track", job_id=job_id, name=name)
                for name in TRACK_NAMES.values()
            }
            return jsonify(tracks=tracks)
        except AudioError as exc:
            shutil.rmtree(job_dir, ignore_errors=True)
            return jsonify(error=str(exc)), 422
        except (OSError, subprocess.SubprocessError, wave.Error, EOFError):
            app.logger.exception("Audio separation failed")
            shutil.rmtree(job_dir, ignore_errors=True)
            return jsonify(error="Audio separation failed. Check the server log and try again."), 500
        finally:
            processing.release()

    @app.get("/tracks/<uuid:job_id>/<any(vocals,instrumental):name>.wav")
    def track(job_id, name):
        job_dir = results_dir / job_id.hex
        if "start" in request.args or "end" in request.args:
            try:
                return trim_wav(job_dir / f"{name}.wav", request.args.get("start"), request.args.get("end"))
            except FileNotFoundError:
                return jsonify(error="This track has expired. Split the audio again."), 404
            except AudioError as exc:
                return jsonify(error=str(exc)), 400
            except (wave.Error, EOFError, OSError):
                return jsonify(error="This track could not be read. Split the audio again."), 422
        return send_from_directory(job_dir, f"{name}.wav", mimetype="audio/wav", max_age=0)

    return app


def main():
    parser = argparse.ArgumentParser(description="Run the local audio splitter.")
    parser.add_argument("--port", type=int, default=8070)
    parser.add_argument("--results-dir", type=Path, help="Reuse a private results directory.")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Port must be between 1 and 65535.")
    if not shutil.which("ffmpeg"):
        parser.error("FFmpeg is required. Install it with brew install ffmpeg.")

    if args.results_dir:
        args.results_dir.mkdir(mode=0o700, exist_ok=True)
        create_app(args.results_dir).run(host="127.0.0.1", port=args.port)
    else:
        with TemporaryDirectory(prefix="audio-splitter-") as results_dir:
            create_app(Path(results_dir)).run(host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
