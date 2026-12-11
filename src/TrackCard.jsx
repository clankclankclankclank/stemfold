import { useEffect, useId, useRef, useState } from 'react';
import { AudioLines, Download, Mic2, Scissors } from 'lucide-react';
import { selectionUrl } from './audio.js';

function pauseOtherTracks(event) {
  const player = event.currentTarget;
  for (const other of player.closest('section').querySelectorAll('audio')) {
    if (other !== player) other.pause();
  }
}

function Trimmer({ track, filename, duration, label }) {
  const titleId = useId();
  const [start, setStart] = useState('0');
  const [end, setEnd] = useState(String(duration));
  const [selection, setSelection] = useState('');
  const [error, setError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const request = useRef(null);
  const objectUrl = useRef('');

  function clear() {
    request.current?.abort();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = '';
  }

  useEffect(() => clear, []);

  const from = Number(start);
  const to = Number(end);
  const valid = start !== '' && end !== '' && from >= 0 && to > from && to <= duration;
  const percent = value => Math.min(100, Math.max(0, value * 100 / duration));

  function change(set, value) {
    clear();
    setSelection('');
    setError('');
    setPreparing(false);
    set(value);
  }

  async function prepare() {
    clear();
    const controller = new AbortController();
    request.current = controller;
    setPreparing(true);
    setError('');
    try {
      const url = await selectionUrl(track, from, to, controller.signal);
      if (controller.signal.aborted) {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        return;
      }
      if (url.startsWith('blob:')) objectUrl.current = url;
      setSelection(url);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause.message);
    } finally {
      if (!controller.signal.aborted) setPreparing(false);
    }
  }

  return (
    <details className="trimmer">
      <summary id={titleId}><Scissors size={16} /> Trim {label.toLowerCase()}</summary>
      <div className="trim-body" aria-labelledby={titleId}>
        <div className="timeline" style={{ '--from': `${percent(from)}%`, '--to': `${percent(to)}%` }}>
          <input aria-label={`${label} trim start handle`} type="range" min="0" max={duration} step="any"
            value={from} onChange={event => change(setStart, String(Math.min(Number(event.target.value).toFixed(3), Math.max(0, to - .001))))} />
          <input aria-label={`${label} trim end handle`} type="range" min="0" max={duration} step="any"
            value={to} onChange={event => change(setEnd, String(Math.min(duration, Math.max(Number(event.target.value).toFixed(3), from + .001))))} />
        </div>
        <div className="trim-times">
          <label>Start (seconds)<input type="number" min="0" max={duration} step="any" value={start}
            onChange={event => change(setStart, event.target.value)} /></label>
          <label>End (seconds)<input type="number" min="0" max={duration} step="any" value={end}
            onChange={event => change(setEnd, event.target.value)} /></label>
        </div>
        <p className="trim-length">{valid ? `${(to - from).toFixed(3)} seconds selected` : 'Choose a valid start and end time.'}</p>
        {selection ? (
          <>
            <audio src={selection} controls preload="metadata" aria-label={`Preview trimmed ${label.toLowerCase()}`} onPlay={pauseOtherTracks} />
            <a className="button secondary" href={selection} download={`${filename}-trimmed.wav`}><Download size={16} /> Download selection</a>
          </>
        ) : (
          <button className="button secondary" type="button" disabled={!valid || preparing} onClick={prepare}>
            {preparing ? 'Preparing selection…' : 'Preview trim'}
          </button>
        )}
        {error && <p role="alert" className="error">{error}</p>}
      </div>
    </details>
  );
}

export function TrackCard({ kind, url, basename }) {
  const [duration, setDuration] = useState(0);
  const vocal = kind === 'vocals';
  const label = vocal ? 'Vocals' : 'Instrumental';
  const Icon = vocal ? Mic2 : AudioLines;
  const filename = `${basename}-${kind}`;
  return (
    <article className={`track-card ${kind}`}>
      <div className="track-head">
        <span className="track-icon"><Icon size={19} /></span>
        <div><p>Track {vocal ? 'A' : 'B'}</p><h3>{label}</h3></div>
        <span className="format">WAV</span>
      </div>
      {url && (
        <>
          <audio src={url} controls preload="metadata" aria-label={`Preview ${label.toLowerCase()}`}
            onLoadedMetadata={event => setDuration(event.currentTarget.duration)} onPlay={pauseOtherTracks} />
          <a className="button secondary" href={url} download={`${filename}.wav`}><Download size={16} /> Download {label.toLowerCase()}</a>
          {Number.isFinite(duration) && duration > 0 && <Trimmer track={url} filename={filename} duration={duration} label={label} />}
        </>
      )}
    </article>
  );
}
