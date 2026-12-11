import { useEffect, useId, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ArrowRight, AudioLines, FileAudio, LockKeyhole, UploadCloud } from 'lucide-react';
import { localEngineAvailable, releaseTracks, splitAudio } from './audio.js';
import { TrackCard } from './TrackCard.jsx';
import './styles.css';

function FilePicker({ file, disabled, onChoose }) {
  const [dragging, setDragging] = useState(false);
  const id = useId();

  return (
    <div className={`picker ${dragging ? 'dragging' : ''}`}
      onDragOver={event => { event.preventDefault(); if (!disabled) setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => {
        event.preventDefault();
        setDragging(false);
        if (!disabled && event.dataTransfer.files.length) onChoose(event.dataTransfer.files[0]);
      }}>
      <label htmlFor={id}>
        <span className="upload-icon">{file ? <FileAudio size={28} /> : <UploadCloud size={28} />}</span>
        <strong>{file ? file.name : 'Drop your audio here'}</strong>
        <span>{file ? `${(file.size / 1048576).toFixed(1)} MB · Click to replace` : 'or click to browse files'}</span>
        <input id={id} type="file" accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.aiff,.opus"
          aria-label="Choose audio file" disabled={disabled}
          onChange={event => {
            if (event.target.files.length) onChoose(event.target.files[0]);
            event.target.value = '';
          }} />
      </label>
    </div>
  );
}

function App() {
  const [file, setFile] = useState(null);
  const [mode, setMode] = useState('browser');
  const [local, setLocal] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [tracks, setTracks] = useState(null);
  const running = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    localEngineAvailable(controller.signal).then(available => {
      if (available) {
        setLocal(true);
        setMode(current => running.current ? current : 'high');
      }
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  useEffect(() => () => releaseTracks(tracks), [tracks]);

  function choose(next) {
    setTracks(null);
    setFile(null);
    if (!next.size || next.size > 100 * 1048576) {
      setError(next.size ? 'Choose a file up to 100 MB.' : 'That file is empty.');
      return;
    }
    setError('');
    setFile(next);
  }

  async function submit(event) {
    event.preventDefault();
    if (!file || running.current) return;
    running.current = true;
    setError('');
    setTracks(null);
    setProgress({ label: 'Opening audio…' });
    try {
      setTracks(await splitAudio(file, mode, setProgress));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Audio separation failed. Try a different file.');
    } finally {
      running.current = false;
      setProgress(null);
    }
  }

  const basename = file?.name.replace(/\.[^.]+$/, '') || 'stemfold';
  return (
    <>
      <header className="shell topbar">
        <a className="brand" href="/"><img src="/stemfold.svg" alt="" width="37" height="37" />Stemfold</a>
        <span className="privacy"><LockKeyhole size={14} /> On-device processing</span>
      </header>
      <main className="shell">
        <div className="intro">
          <div><h1>Separate vocals<br />from any mix<span>.</span></h1>
          <p>Split a song into vocals and instrumental. Listen to each stem, trim the part you need, and export it as WAV.</p></div>
          <div className="signal" aria-hidden="true"><AudioLines /><div className="signal-line" /><div className="signal-stems"><span /><span /></div></div>
        </div>
        <div className="workspace">
          <section className="panel input-panel" aria-labelledby="input-title">
            <h2 id="input-title">Source audio</h2>
            <form onSubmit={submit}>
              <FilePicker file={file} disabled={Boolean(progress)} onChoose={choose} />
              <p className="help">Up to 100 MB · {mode === 'browser' ? '5 minutes' : '15 minutes'}</p>
              {local ? (
                <label className="engine">
                  <span>Separation engine</span>
                  <select value={mode} onChange={event => setMode(event.target.value)} disabled={Boolean(progress)}>
                    <option value="high">RoFormer · High quality</option>
                    <option value="fast">RoFormer · Fast</option>
                    <option value="browser">Browser · MDX-Net</option>
                  </select>
                </label>
              ) : <p className="engine-note">First split downloads the browser model.</p>}
              <button className="button primary" type="submit" disabled={!file || Boolean(progress)}>
                {progress ? 'Splitting audio…' : 'Split audio'} <ArrowRight size={18} />
              </button>
              {progress && <div className="progress"><p role="status">{progress.label}</p>
                <progress aria-label="Separation progress" value={progress.fraction} max="1" /></div>}
              {error && <p className="error" role="alert">{error}</p>}
            </form>
          </section>
          <section className="panel output-panel" aria-labelledby="output-title">
            <div className="output-head"><h2 id="output-title">Output tracks</h2>
              <span role="status">{tracks ? '2 WAV tracks ready' : '2 WAV tracks'}</span></div>
            {['vocals', 'instrumental'].map(kind => <TrackCard key={tracks?.[kind] ?? kind}
              kind={kind} url={tracks?.[kind]} basename={basename} />)}
            {!tracks && <p className="empty"><ArrowDown size={16} /> Your separated tracks will appear here.</p>}
          </section>
        </div>
        <footer>Audio stays on your device.</footer>
      </main>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
