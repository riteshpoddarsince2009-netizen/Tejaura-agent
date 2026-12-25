import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Square, Volume2, VolumeX, X } from 'lucide-react';

import { controlPlaneApi } from '../api/client.ts';

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function playAudio(base64: string, mimeType: string): Promise<void> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const audio = new Audio(url);
  const cleanup = () => URL.revokeObjectURL(url);
  audio.addEventListener('ended', cleanup, { once: true });
  audio.addEventListener('error', cleanup, { once: true });
  return audio.play();
}

export function VoiceBar({
  onTranscript,
  variant = 'floating',
}: {
  onTranscript?: (text: string) => void;
  variant?: 'floating' | 'inline';
}) {
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [readReplies, setReadReplies] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (!readReplies) return;
    const handler = (event: Event) => {
      const text = String((event as CustomEvent<unknown>).detail ?? '').trim();
      if (!text || recording || busy) return;
      void controlPlaneApi
        .speakText(text.slice(0, 4_000))
        .then((result) => playAudio(result.data.audio_base64, result.data.mime_type))
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Voice playback failed.');
        });
    };
    window.addEventListener('tejaura:assistant-final', handler);
    return () => window.removeEventListener('tejaura:assistant-final', handler);
  }, [busy, readReplies, recording]);

  useEffect(
    () => () => {
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  const transcribe = useCallback(async (blob: Blob) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (blob.size === 0) throw new Error('No audio was captured.');
      const base64 = toBase64(await blob.arrayBuffer());
      const result = await controlPlaneApi.transcribeVoice({
        audio_base64: base64,
        mime_type: blob.type || 'audio/webm',
      });
      const text = String(result.data.text ?? '').trim();
      if (!text) throw new Error('The voice worker returned an empty transcript.');
      onTranscript?.(text);
      setNotice('Transcript added to the composer.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice transcription failed.');
    } finally {
      setBusy(false);
    }
  }, [onTranscript]);

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    setError(null);
    setNotice(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('This browser does not support microphone recording.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        chunksRef.current = [];
        void transcribe(blob);
      };
      recorder.start();
      setRecording(true);
    } catch (err) {
      setRecording(false);
      setError(err instanceof Error ? err.message : 'Microphone permission was denied.');
    }
  }

  const unavailable = error?.includes('VOICE_WORKER_NOT_CONFIGURED');

  const messagePanel = (error || notice) && (
    <div
      role={error ? 'alert' : 'status'}
      className={`w-[260px] border p-2.5 text-[11px] ${
        variant === 'inline' ? 'absolute bottom-full right-0 z-20 mb-2' : 'max-w-[280px]'
      } ${
        error
          ? 'border-rust/40 bg-[#1d1110] text-rust'
          : 'border-jade/40 bg-[#0f1816] text-jade'
      }`}
    >
      <div className="flex items-start gap-2">
        <span className="flex-1">{error ?? notice}</span>
        <button
          type="button"
          aria-label="Dismiss voice message"
          onClick={() => {
            setError(null);
            setNotice(null);
          }}
          className="shrink-0 opacity-70 hover:opacity-100"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
    </div>
  );

  const controls = (
    <div
      className={
        variant === 'floating'
          ? 'flex items-center gap-1 border border-line bg-graphite/95 p-1'
          : 'relative flex items-center gap-1'
      }
    >
      <button
        type="button"
        onClick={() => void toggleRecording()}
        disabled={busy}
        aria-label={recording ? 'Stop voice recording' : 'Start voice recording'}
        aria-pressed={recording}
        className={`inline-flex items-center justify-center transition-colors disabled:opacity-50 ${
          variant === 'floating' ? 'h-11 w-11' : 'h-9 w-9'
        } ${
          recording
            ? 'bg-rust text-ink'
            : variant === 'floating'
              ? 'bg-jade text-ink hover:bg-jade/85'
              : 'border border-line text-muted hover:border-line-strong hover:text-ivory'
        }`}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : recording ? (
          <Square className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Mic className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        onClick={() => setReadReplies((current) => !current)}
        aria-label={readReplies ? 'Stop reading replies aloud' : 'Read replies aloud'}
        aria-pressed={readReplies}
        title={readReplies ? 'Read replies aloud: on' : 'Read replies aloud: off'}
        className={`inline-flex items-center justify-center transition-colors ${
          variant === 'floating' ? 'h-9 w-9' : 'h-9 w-9'
        } ${readReplies ? 'text-jade' : 'text-quiet hover:text-ivory'}`}
      >
        {readReplies ? (
          <Volume2 className="h-4 w-4" aria-hidden="true" />
        ) : (
          <VolumeX className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );

  if (variant === 'inline') {
    return (
      <div className="relative flex items-center">
        {messagePanel}
        {controls}
      </div>
    );
  }

  return (
    <div className="fixed z-30 right-4 bottom-20 flex flex-col items-end gap-2 print:hidden lg:bottom-6">
      {messagePanel}
      {controls}
      {unavailable && (
        <span className="bg-graphite/95 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
          Local voice worker is not configured.
        </span>
      )}
    </div>
  );
}
