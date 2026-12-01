import React, { useEffect, useRef, useState } from 'react';
import { usePlayerStore } from '@/stores/playerStore';
import { YouTubeEngineHost } from './YouTubeEngineHost';

/**
 * Persistent global AudioEngine host mounted once at the application root.
 * - Always keeps a single HTML5 <audio> element mounted in stream mode so route transitions
 *   never interrupt playback.
 * - Keeps YouTubeEngineHost unmounted during idle/hydrated browsing or after close(),
 *   and arms it immediately once playback starts (or engine mode is 'youtube') for instant fallback.
 */
export const AudioEngineHost: React.FC = () => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeEngine = usePlayerStore((s) => s.activeEngine);
  const youtubeFallbackEnabled = usePlayerStore((s) => s.youtubeFallbackEnabled);
  const hasCurrentAudio = usePlayerStore((s) => Boolean(s.currentAudio));
  const isPlaybackActive = usePlayerStore(
    (s) =>
      s.isPlaying ||
      s.playbackStatus === 'playing' ||
      s.playbackStatus === 'loading' ||
      s.playbackStatus === 'buffering'
  );
  const setAudioElement = usePlayerStore((s) => s.setAudioElement);
  const [ytArmed, setYtArmed] = useState(false);

  useEffect(() => {
    if (!hasCurrentAudio) {
      setYtArmed(false);
      return;
    }
    if (activeEngine === 'youtube' || isPlaybackActive) {
      setYtArmed(true);
    }
  }, [hasCurrentAudio, activeEngine, isPlaybackActive]);

  useEffect(() => {
    setAudioElement(audioRef.current);
    return () => {
      setAudioElement(null);
    };
  }, [setAudioElement]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as unknown as { __WAVELINK_ENGINE__?: string }).__WAVELINK_ENGINE__ = activeEngine;
    }
  }, [activeEngine]);

  const shouldMountYouTube =
    activeEngine === 'youtube' || (youtubeFallbackEnabled && hasCurrentAudio && ytArmed);

  return (
    <>
      <audio
        ref={audioRef}
        id="wavelink-html-audio"
        preload="metadata"
        playsInline
        aria-hidden="true"
        style={{
          position: 'fixed',
          top: -9999,
          left: -9999,
          width: 1,
          height: 1,
          opacity: 0.001,
          pointerEvents: 'none',
        }}
      />
      {shouldMountYouTube && <YouTubeEngineHost />}
    </>
  );
};
