import React, { useRef, useState, useEffect, useCallback } from 'react';
import { openDB } from 'idb';
import { useNavigate } from 'react-router-dom';
import { useTwoFingerLongPress } from './useTwoFingerLongPress';

const DB_NAME = 'video-db';
const STORE_NAME = 'videos';

const DOUBLE_TAP_MS = 350;

const initDB = async () => {
  return openDB(DB_NAME, 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
    },
  });
};

const App = () => {
  const [recording, setRecording] = useState(false);
  const [useNativeCapture, setUseNativeCapture] = useState(false);
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const navigate = useNavigate();
  const containerRef = useRef(null);

  // Source of truth for "are we currently recording", read synchronously
  // inside toggleRecording — avoids any chance of acting on a stale
  // render's closure of the `recording` state value.
  const recordingRef = useRef(false);
  // Guards against a second toggle firing while the first is still
  // mid-flight (e.g. waiting on the camera permission check).
  const busyRef = useRef(false);

  // Single-finger double-tap tracking.
  const lastTapTimeRef = useRef(0);
  const sawMultiTouchRef = useRef(false);

  useEffect(() => {
    if (
      !window.MediaRecorder ||
      (!MediaRecorder.isTypeSupported('video/webm') &&
        !MediaRecorder.isTypeSupported('video/mp4'))
    ) {
      setUseNativeCapture(true);
    }
  }, []);

  // Nudge mobile Safari to collapse its address bar down to the minimal
  // bar when visited as a plain tab (not via Add to Home Screen). Harmless
  // no-op on desktop/Android, and doesn't touch touch-event handling at all.
  useEffect(() => {
    const id = window.setTimeout(() => window.scrollTo(0, 1), 0);
    return () => window.clearTimeout(id);
  }, []);

  // Make sure the camera is always released if the component unmounts
  // mid-recording (e.g. navigating away).
  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Releasing the camera and clearing the "recording" indicator always
  // happen together here, each in its own try/catch, so one throwing can
  // never leave the other half done (UI says stopped but camera stays live,
  // or vice versa).
  const stopEverything = useCallback(() => {
    try {
      mediaRecorderRef.current?.stop();
    } catch (err) {
      console.error('Error stopping recorder:', err);
    }
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    } catch (err) {
      console.error('Error releasing camera:', err);
    }
    streamRef.current = null;
    recordingRef.current = false;
    setRecording(false);
  }, []);

  const toggleRecording = useCallback(async () => {
    if (useNativeCapture || busyRef.current) return;
    busyRef.current = true;

    try {
      if (!recordingRef.current) {
        // Best-effort: enters real browser fullscreen where the Fullscreen
        // API supports it (desktop, Android Chrome). iOS Safari doesn't
        // support this for plain elements, so it silently no-ops there —
        // on iPhone, fullscreen-from-launch comes from "Add to Home Screen".
        if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
          document.documentElement.requestFullscreen().catch(() => {});
        }

        // Camera is requested fresh for each recording and released right
        // after, so it's never active in the background. Once the user has
        // granted permission for this site, the browser remembers that
        // choice and won't prompt again on subsequent calls in the same
        // session (unless the user revokes it themselves).
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        streamRef.current = stream;

        let options = {};
        if (MediaRecorder.isTypeSupported('video/webm')) {
          options.mimeType = 'video/webm';
        } else if (MediaRecorder.isTypeSupported('video/mp4')) {
          options.mimeType = 'video/mp4';
        }

        mediaRecorderRef.current = new MediaRecorder(stream, options);
        chunksRef.current = [];

        mediaRecorderRef.current.ondataavailable = (e) => {
          if (e.data.size > 0) {
            chunksRef.current.push(e.data);
          }
        };

        mediaRecorderRef.current.onstop = async () => {
          const blob = new Blob(chunksRef.current, { type: options.mimeType || 'video/webm' });
          const db = await initDB();
          await db.add(STORE_NAME, { video: blob, timestamp: new Date().toISOString() });
        };

        mediaRecorderRef.current.start(1000);
        recordingRef.current = true;
        setRecording(true);
      } else {
        stopEverything();
      }
    } catch (err) {
      console.error('Error toggling recording:', err);
      // Whatever failed partway, never leave the camera open with the UI
      // saying otherwise.
      stopEverything();
    } finally {
      busyRef.current = false;
    }
  }, [useNativeCapture, stopEverything]);

  const longPress = useTwoFingerLongPress(() => navigate('/0'));

  // Touch listeners are attached manually (not via JSX props) and marked
  // { passive: false } on purpose: React's JSX touch handlers are passive
  // by default, which means e.preventDefault() inside them is silently
  // ignored. Without a real preventDefault, iOS Safari's native
  // double-tap-to-zoom gesture recognizer can intercept a second tap that
  // lands near the same spot as the first — which is exactly what made
  // same-point double-taps behave differently from two-point double-taps.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || useNativeCapture) return;

    const onTouchStart = (e) => {
      e.preventDefault();
      if (e.touches.length >= 2) {
        sawMultiTouchRef.current = true;
      }
      longPress.onTouchStart(e);
    };

    const onTouchMove = (e) => {
      e.preventDefault();
      longPress.onTouchMove(e);
    };

    const onTouchEnd = (e) => {
      e.preventDefault();
      if (e.touches.length === 0) {
        if (!sawMultiTouchRef.current) {
          const now = Date.now();
          if (now - lastTapTimeRef.current < DOUBLE_TAP_MS) {
            lastTapTimeRef.current = 0;
            toggleRecording();
          } else {
            lastTapTimeRef.current = now;
          }
        }
        sawMultiTouchRef.current = false;
      }
      longPress.onTouchEnd(e);
    };

    const onTouchCancel = (e) => {
      sawMultiTouchRef.current = false;
      longPress.onTouchCancel();
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    el.addEventListener('touchcancel', onTouchCancel, { passive: false });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [useNativeCapture, toggleRecording, longPress]);

  return useNativeCapture ? (
    <input
      type="file"
      accept="video/*"
      capture="environment"
      onChange={async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const db = await initDB();
        await db.add(STORE_NAME, { video: file, timestamp: new Date().toISOString() });
        e.target.value = null;
      }}
      style={{ display: 'none' }}
    />
  ) : (
    <div
      ref={containerRef}
      // Mouse fallback for testing on desktop, where there's no touchscreen.
      onDoubleClick={toggleRecording}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100dvw',
        height: '100dvh',
        backgroundColor: '#000',
        margin: 0,
        padding: 0,
        touchAction: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none',
        WebkitTouchCallout: 'none',
        // Thin border is the only visible sign that recording is live.
        boxShadow: recording ? 'inset 0 0 0 3px #ff2d2d' : 'none',
        transition: 'box-shadow 120ms ease',
        boxSizing: 'border-box',
      }}
    />
  );
};

export default App;
