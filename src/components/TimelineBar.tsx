import {
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type { ClipMetadata } from '../types/character';

const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2];
const FIXED_TICK_DT = 1 / 60;

interface TimelineBarProps {
  clips: ClipMetadata[];
  selectedClipName: string | null;
  playing: boolean;
  looping: boolean;
  speed: number;
  currentTime: number;
  duration: number;
  onSelectClip: (clipName: string | null) => void;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onSpeedChange: (speed: number) => void;
  onSeek: (seconds: number) => void;
}

export function TimelineBar({
  clips,
  selectedClipName,
  playing,
  looping,
  speed,
  currentTime,
  duration,
  onSelectClip,
  onTogglePlay,
  onToggleLoop,
  onSpeedChange,
  onSeek,
}: TimelineBarProps) {
  const hasActiveClip = selectedClipName !== null && duration > 0;
  const clampedTime = hasActiveClip ? Math.max(0, Math.min(duration, currentTime)) : 0;
  const progressPct = hasActiveClip ? (clampedTime / duration) * 100 : 0;
  const currentTick = Math.round(clampedTime * 60);
  const totalTicks = Math.max(0, Math.round(duration * 60));

  const stepBy = (deltaTicks: number) => {
    if (!hasActiveClip) return;
    const next = clampedTime + deltaTicks * FIXED_TICK_DT;
    if (looping && duration > 0) {
      onSeek(((next % duration) + duration) % duration);
    } else {
      onSeek(Math.max(0, Math.min(duration, next)));
    }
  };

  return (
    <div className="timeline-bar" aria-label="Animation playback controls">
      <div className="timeline-controls-row">
        <div className="transport-group">
          <button
            type="button"
            className="icon-btn icon-btn-primary"
            onClick={onTogglePlay}
            disabled={!hasActiveClip}
            title={playing ? 'Pause (Space)' : 'Play (Space)'}
            aria-label={playing ? 'Pause animation' : 'Play animation'}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => stepBy(-1)}
            disabled={!hasActiveClip}
            title="Step back 1 tick (60 Hz) ["
            aria-label="Step back one tick"
          >
            <SkipBack size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => stepBy(1)}
            disabled={!hasActiveClip}
            title="Step forward 1 tick (60 Hz) ]"
            aria-label="Step forward one tick"
          >
            <SkipForward size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onSeek(0)}
            disabled={!hasActiveClip}
            title="Reset to 0.00s"
            aria-label="Reset playback to start"
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            className={`icon-btn ${looping ? 'is-toggled' : ''}`}
            onClick={onToggleLoop}
            disabled={!hasActiveClip}
            title={looping ? 'Looping enabled' : 'Play once'}
            aria-label="Toggle looping"
          >
            <Repeat size={13} />
          </button>
        </div>

        <div className="timeline-clip-select">
          <label htmlFor="timeline-clip-picker" className="sr-only">
            Active animation clip
          </label>
          <select
            id="timeline-clip-picker"
            value={selectedClipName ?? ''}
            onChange={(e) => onSelectClip(e.target.value || null)}
            disabled={clips.length === 0}
          >
            <option value="">Rest Pose (No Clip)</option>
            {clips.map((clip) => (
              <option key={`${clip.index}-${clip.name}`} value={clip.name}>
                {clip.name} ({clip.duration.toFixed(2)}s)
              </option>
            ))}
          </select>
        </div>

        <div className="speed-group" aria-label="Playback speed">
          {SPEED_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`speed-pill mono ${Math.abs(speed - preset) < 0.01 ? 'is-active' : ''}`}
              onClick={() => onSpeedChange(preset)}
              disabled={!hasActiveClip}
            >
              {preset}×
            </button>
          ))}
        </div>

        <div className="time-readout mono">
          <span className="time-current">{clampedTime.toFixed(2)}s</span>
          <span className="time-sep">/</span>
          <span>{duration.toFixed(2)}s</span>
          <span className="time-ticks">
            t {currentTick}/{totalTicks}
          </span>
        </div>
      </div>

      <div className="scrubber-row">
        <div className="scrubber-track">
          <div className="scrubber-fill" style={{ width: `${progressPct}%` }} />
          <input
            type="range"
            className="scrubber-input"
            min={0}
            max={hasActiveClip ? duration : 1}
            step={0.001}
            value={clampedTime}
            disabled={!hasActiveClip}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Scrub animation timeline"
          />
        </div>
      </div>
    </div>
  );
}
