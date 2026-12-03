import { useCallback, useEffect, useRef, useState } from 'react';

export interface ActiveCallState {
  peerId: string;
  peerName: string;
  peerAvatar: string | null;
  direction: 'outgoing' | 'incoming';
  status: 'ringing' | 'connected';
  connectedAt: number | null;
}

interface UseWebRtcVoiceProps {
  wsSend: (payload: Record<string, unknown>) => void;
  currentUserId: string | null;
  micMuted: boolean;
  deafened: boolean;
}

export function useWebRtcVoice({
  wsSend,
  currentUserId,
  micMuted,
  deafened,
}: UseWebRtcVoiceProps) {
  const [activeVoiceChannelId, setActiveVoiceChannelId] = useState<string | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [hasMic, setHasMic] = useState(true);
  const [callSeconds, setCallSeconds] = useState(0);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteAudiosRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserIntervalRef = useRef<number | null>(null);
  const lastSpeakingRef = useRef(false);

  const stopLocalMedia = useCallback(() => {
    if (analyserIntervalRef.current) {
      window.clearInterval(analyserIntervalRef.current);
      analyserIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    setIsSpeaking(false);
    lastSpeakingRef.current = false;
  }, []);

  const closeAllPeers = useCallback(() => {
    for (const pc of peerConnectionsRef.current.values()) {
      pc.close();
    }
    peerConnectionsRef.current.clear();
    for (const audio of remoteAudiosRef.current.values()) {
      audio.srcObject = null;
      audio.remove();
    }
    remoteAudiosRef.current.clear();
  }, []);

  const ensureLocalMedia = useCallback(async (): Promise<MediaStream | null> => {
    if (localStreamRef.current) return localStreamRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      localStreamRef.current = stream;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = !micMuted && !deafened;
      });
      setHasMic(true);

      // Speaking detector
      try {
        const ctx = new AudioContext();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        audioCtxRef.current = ctx;
        const data = new Uint8Array(analyser.frequencyBinCount);

        analyserIntervalRef.current = window.setInterval(() => {
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / data.length;
          const speakingNow = avg > 14 && !micMuted && !deafened;
          if (speakingNow !== lastSpeakingRef.current) {
            lastSpeakingRef.current = speakingNow;
            setIsSpeaking(speakingNow);
          }
        }, 220);
      } catch {
        // Ignore audio context restriction
      }

      return stream;
    } catch {
      setHasMic(false);
      return null;
    }
  }, [micMuted, deafened]);

  // Sync mute/deafen state to local tracks, remote audios, and voice channel WS state
  useEffect(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !micMuted && !deafened;
      });
    }
    for (const audio of remoteAudiosRef.current.values()) {
      audio.muted = deafened;
    }
    if (activeVoiceChannelId) {
      wsSend({
        type: 'voice:state',
        muted: micMuted || deafened,
        deafened,
        speaking: isSpeaking && !micMuted && !deafened,
      });
    }
  }, [micMuted, deafened, isSpeaking, activeVoiceChannelId, wsSend]);

  // Call duration timer
  useEffect(() => {
    if (!activeCall || activeCall.status !== 'connected' || !activeCall.connectedAt) {
      setCallSeconds(0);
      return;
    }
    const id = window.setInterval(() => {
      setCallSeconds(Math.floor((Date.now() - (activeCall.connectedAt || Date.now())) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeCall]);

  const createPeerConnection = useCallback(
    (peerId: string): RTCPeerConnection => {
      const existing = peerConnectionsRef.current.get(peerId);
      if (existing) existing.close();

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          wsSend({
            type: 'rtc:ice-candidate',
            targetUserId: peerId,
            candidate: event.candidate,
          });
        }
      };

      pc.ontrack = (event) => {
        let audio = remoteAudiosRef.current.get(peerId);
        if (!audio) {
          audio = document.createElement('audio');
          audio.autoplay = true;
          audio.muted = deafened;
          remoteAudiosRef.current.set(peerId, audio);
        }
        audio.srcObject = event.streams[0];
        audio.play().catch(() => {});
      };

      peerConnectionsRef.current.set(peerId, pc);
      return pc;
    },
    [deafened, wsSend]
  );

  const joinVoiceChannel = useCallback(
    async (channelId: string) => {
      await ensureLocalMedia();
      setActiveVoiceChannelId(channelId);
      wsSend({
        type: 'voice:join',
        channelId,
        muted: micMuted || deafened,
        deafened,
      });
    },
    [ensureLocalMedia, wsSend, micMuted, deafened]
  );

  const leaveVoiceChannel = useCallback(() => {
    if (!activeVoiceChannelId) return;
    wsSend({ type: 'voice:leave' });
    setActiveVoiceChannelId(null);
    if (!activeCall) {
      closeAllPeers();
      stopLocalMedia();
    }
  }, [activeVoiceChannelId, activeCall, wsSend, closeAllPeers, stopLocalMedia]);

  const startDirectCall = useCallback(
    async (peerId: string, peerName: string, peerAvatar: string | null) => {
      await ensureLocalMedia();
      setActiveCall({
        peerId,
        peerName,
        peerAvatar,
        direction: 'outgoing',
        status: 'ringing',
        connectedAt: null,
      });
      wsSend({
        type: 'call:invite',
        targetUserId: peerId,
      });
    },
    [ensureLocalMedia, wsSend]
  );

  const acceptIncomingCall = useCallback(async () => {
    if (!activeCall || activeCall.direction !== 'incoming') return;
    await ensureLocalMedia();
    const peerId = activeCall.peerId;
    setActiveCall((prev) =>
      prev ? { ...prev, status: 'connected', connectedAt: Date.now() } : null
    );
    wsSend({ type: 'call:accept', targetUserId: peerId });

    const pc = createPeerConnection(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    wsSend({ type: 'rtc:offer', targetUserId: peerId, offer });
  }, [activeCall, ensureLocalMedia, wsSend, createPeerConnection]);

  const rejectOrEndCall = useCallback(() => {
    if (!activeCall) return;
    const duration =
      activeCall.status === 'connected' && activeCall.connectedAt
        ? Math.round((Date.now() - activeCall.connectedAt) / 1000)
        : 0;
    wsSend({
      type: activeCall.status === 'ringing' && activeCall.direction === 'incoming' ? 'call:reject' : 'call:end',
      targetUserId: activeCall.peerId,
      durationSec: duration,
    });
    setActiveCall(null);
    if (!activeVoiceChannelId) {
      closeAllPeers();
      stopLocalMedia();
    }
  }, [activeCall, activeVoiceChannelId, wsSend, closeAllPeers, stopLocalMedia]);

  const handleSignalingMessage = useCallback(
    async (msg: Record<string, unknown>) => {
      const type = String(msg.type);
      const fromUserId = typeof msg.fromUserId === 'string' ? msg.fromUserId : null;
      if (!fromUserId || fromUserId === currentUserId) return;

      if (type === 'call:invite') {
        setActiveCall({
          peerId: fromUserId,
          peerName: String(msg.fromDisplayName || 'Kullanıcı'),
          peerAvatar: msg.fromAvatarUrl ? String(msg.fromAvatarUrl) : null,
          direction: 'incoming',
          status: 'ringing',
          connectedAt: null,
        });
      } else if (type === 'call:accept') {
        setActiveCall((prev) =>
          prev && prev.peerId === fromUserId
            ? { ...prev, status: 'connected', connectedAt: Date.now() }
            : prev
        );
      } else if (type === 'call:reject' || type === 'call:end') {
        setActiveCall((prev) => (prev && prev.peerId === fromUserId ? null : prev));
        const pc = peerConnectionsRef.current.get(fromUserId);
        if (pc) {
          pc.close();
          peerConnectionsRef.current.delete(fromUserId);
        }
        if (!activeVoiceChannelId) stopLocalMedia();
      } else if (type === 'rtc:offer' && msg.offer) {
        await ensureLocalMedia();
        const pc = createPeerConnection(fromUserId);
        await pc.setRemoteDescription(new RTCSessionDescription(msg.offer as RTCSessionDescriptionInit));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        wsSend({ type: 'rtc:answer', targetUserId: fromUserId, answer });
      } else if (type === 'rtc:answer' && msg.answer) {
        const pc = peerConnectionsRef.current.get(fromUserId);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.answer as RTCSessionDescriptionInit));
        }
      } else if (type === 'rtc:ice-candidate' && msg.candidate) {
        const pc = peerConnectionsRef.current.get(fromUserId);
        if (pc) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit)).catch(() => {});
        }
      }
    },
    [currentUserId, activeVoiceChannelId, ensureLocalMedia, createPeerConnection, stopLocalMedia, wsSend]
  );

  useEffect(() => {
    return () => {
      closeAllPeers();
      stopLocalMedia();
    };
  }, [closeAllPeers, stopLocalMedia]);

  return {
    activeVoiceChannelId,
    activeCall,
    callSeconds,
    isSpeaking,
    hasMic,
    joinVoiceChannel,
    leaveVoiceChannel,
    startDirectCall,
    acceptIncomingCall,
    rejectOrEndCall,
    handleSignalingMessage,
  };
}
