import { useCallback, useEffect, useRef, useState } from 'react';

function describeCameraError(error) {
  const name = error?.name || '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      title: 'Camera access is blocked',
      message:
        'Allow camera access for ProductVision POS in Windows Settings → Privacy & security → Camera (turn on "Let desktop apps access your camera"), then try again.',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      title: 'No camera found',
      message: 'Connect a webcam to this computer, then choose Retry.',
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      title: 'Camera is unavailable',
      message: 'Another app may be using your camera. Close it, then try again.',
    };
  }

  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return {
      title: 'Camera settings are not supported',
      message: 'Choose a different camera from the list and try again.',
    };
  }

  return {
    title: 'Camera could not start',
    message: 'Check that your webcam is connected and not in use by another app, then try again.',
  };
}

export function useCamera({ autoStart = false } = {}) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const requestRef = useRef(0);

  const [status, setStatus] = useState('idle');
  const [error, setError] = useState(null);
  const [devices, setDevices] = useState([]);
  const [activeDeviceId, setActiveDeviceId] = useState('');

  const releaseStream = useCallback(() => {
    requestRef.current += 1;
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return;
    }

    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const cameras = list
        .filter((device) => device.kind === 'videoinput')
        .map((device, index) => ({
          id: device.deviceId,
          label: device.label || `Camera ${index + 1}`,
        }));
      setDevices(cameras);
    } catch {
      // Keep the last known camera list when enumeration is unavailable.
    }
  }, []);

  const stop = useCallback(() => {
    releaseStream();
    setStatus('idle');
    setError(null);
  }, [releaseStream]);

  const start = useCallback(
    async (requestedDeviceId) => {
      const mediaDevices = navigator.mediaDevices;
      if (!mediaDevices?.getUserMedia) {
        releaseStream();
        setStatus('error');
        setError({
          title: 'Camera unavailable',
          message: 'This device does not expose a camera to the app.',
        });
        return false;
      }

      const requestId = requestRef.current + 1;
      requestRef.current = requestId;

      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }

      setStatus('requesting');
      setError(null);

      const baseConstraints = {
        width: { ideal: 1280 },
        height: { ideal: 720 },
      };

      let stream;
      try {
        try {
          stream = await mediaDevices.getUserMedia({
            audio: false,
            video: requestedDeviceId
              ? { ...baseConstraints, deviceId: { exact: requestedDeviceId } }
              : baseConstraints,
          });
        } catch (firstError) {
          const canRetryDefault =
            Boolean(requestedDeviceId) &&
            (firstError?.name === 'OverconstrainedError' || firstError?.name === 'NotFoundError');
          if (!canRetryDefault) {
            throw firstError;
          }
          stream = await mediaDevices.getUserMedia({ audio: false, video: baseConstraints });
        }
      } catch (cameraError) {
        if (requestId !== requestRef.current) {
          return false;
        }
        setStatus('error');
        setError(describeCameraError(cameraError));
        void refreshDevices();
        return false;
      }

      if (requestId !== requestRef.current) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return false;
      }

      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => {});
      }

      const videoTrack = stream.getVideoTracks()[0];
      const settings = videoTrack?.getSettings?.() || {};
      setActiveDeviceId(settings.deviceId || requestedDeviceId || '');
      setStatus('active');

      videoTrack?.addEventListener('ended', () => {
        if (streamRef.current !== stream) {
          return;
        }
        streamRef.current = null;
        requestRef.current += 1;
        if (videoRef.current) {
          videoRef.current.srcObject = null;
        }
        setStatus('error');
        setError({
          title: 'Camera disconnected',
          message: 'Your camera was disconnected. Reconnect it, then try again.',
        });
        void refreshDevices();
      });

      void refreshDevices();
      return true;
    },
    [refreshDevices, releaseStream],
  );

  const bindVideo = useCallback((node) => {
    videoRef.current = node;
    if (node && streamRef.current) {
      if (node.srcObject !== streamRef.current) {
        node.srcObject = streamRef.current;
      }
      void node.play().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!autoStart) {
      return undefined;
    }
    void start();
    return () => {
      releaseStream();
    };
  }, [autoStart, releaseStream, start]);

  useEffect(() => {
    if (!navigator.mediaDevices?.addEventListener) {
      return undefined;
    }

    const handleDeviceChange = () => {
      void refreshDevices();
    };

    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [refreshDevices]);

  return {
    videoRef,
    bindVideo,
    status,
    error,
    devices,
    activeDeviceId,
    start,
    stop,
    refreshDevices,
  };
}
