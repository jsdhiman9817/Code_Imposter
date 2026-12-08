import { Socket } from 'socket.io-client';
import { fetchMonitoringIceServers } from './api';

export interface HostAudioSignal {
  fromId: string;
  type: 'offer' | 'answer' | 'ice-candidate' | 'listener-ready';
  sdp?: RTCSessionDescriptionInit | null;
  candidate?: RTCIceCandidateInit | null;
}

const DEFAULT_ICE: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export class HostVoiceBroadcaster {
  private socket: Socket;
  private sessionToken: string;
  private localStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private pendingCandidates = new Map<string, RTCIceCandidateInit[]>();
  private cachedIceServers: RTCIceServer[] = DEFAULT_ICE;
  private active = false;
  private disposed = false;
  private onListenerCountChange?: (count: number) => void;

  constructor(options: {
    socket: Socket;
    sessionToken: string;
    onListenerCountChange?: (count: number) => void;
  }) {
    this.socket = options.socket;
    this.sessionToken = options.sessionToken;
    this.onListenerCountChange = options.onListenerCountChange;
    this.socket.on('host:mic_signal', this.handleSignal);
    void this.preloadIce();
  }

  private async preloadIce() {
    try {
      const cfg = await fetchMonitoringIceServers(this.sessionToken);
      if (Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0) {
        this.cachedIceServers = cfg.iceServers;
      }
    } catch {
      // Keep default STUN
    }
  }

  private handleSignal = async (msg: HostAudioSignal) => {
    if (this.disposed || !this.active || !msg?.fromId) return;
    const participantId = msg.fromId;

    try {
      if (msg.type === 'listener-ready') {
        await this.offerToListener(participantId);
        return;
      }
      const pc = this.peers.get(participantId);
      if (!pc) return;
      if (msg.type === 'answer' && msg.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        const queued = this.pendingCandidates.get(participantId) || [];
        this.pendingCandidates.delete(participantId);
        for (const c of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
      } else if (msg.type === 'ice-candidate' && msg.candidate) {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
        } else {
          const list = this.pendingCandidates.get(participantId) || [];
          list.push(msg.candidate);
          this.pendingCandidates.set(participantId, list);
        }
      }
    } catch {
      // Ignore stale signaling race
    }
  };

  private async offerToListener(participantId: string) {
    if (!this.localStream || !this.active) return;

    const existing = this.peers.get(participantId);
    if (existing) {
      existing.close();
      this.peers.delete(participantId);
    }

    const pc = new RTCPeerConnection({ iceServers: this.cachedIceServers });
    this.peers.set(participantId, pc);
    this.onListenerCountChange?.(this.peers.size);

    for (const track of this.localStream.getAudioTracks()) {
      pc.addTrack(track, this.localStream);
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && this.active) {
        this.socket.emit('host:mic_signal', {
          targetId: participantId,
          type: 'ice-candidate',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'closed' || pc.connectionState === 'failed') {
        this.peers.delete(participantId);
        this.onListenerCountChange?.(this.peers.size);
      }
    };

    const offer = await pc.createOffer();
    if (!this.active || this.peers.get(participantId) !== pc) return;
    await pc.setLocalDescription(offer);
    this.socket.emit('host:mic_signal', {
      targetId: participantId,
      type: 'offer',
      sdp: offer,
    });
  }

  async start(): Promise<void> {
    if (this.active) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access requires a supported browser and HTTPS/localhost.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
    this.localStream = stream;
    this.active = true;
    this.socket.emit('host:mic_start');
  }

  stop() {
    if (this.active) {
      this.socket.emit('host:mic_stop');
    }
    this.active = false;
    for (const pc of this.peers.values()) {
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
    this.peers.clear();
    this.pendingCandidates.clear();
    this.onListenerCountChange?.(0);
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
  }

  destroy() {
    this.disposed = true;
    this.stop();
    this.socket.off('host:mic_signal', this.handleSignal);
  }
}

export class HostVoiceListener {
  private socket: Socket;
  private sessionToken: string;
  private pc: RTCPeerConnection | null = null;
  private hostId: string | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private cachedIceServers: RTCIceServer[] = DEFAULT_ICE;
  private muted = false;
  private disposed = false;
  private onHostMicState: (active: boolean, hostName?: string) => void;

  constructor(options: {
    socket: Socket;
    sessionToken: string;
    muted?: boolean;
    onHostMicState: (active: boolean, hostName?: string) => void;
  }) {
    this.socket = options.socket;
    this.sessionToken = options.sessionToken;
    this.muted = Boolean(options.muted);
    this.onHostMicState = options.onHostMicState;

    this.socket.on('host:mic_started', this.handleStarted);
    this.socket.on('host:mic_stopped', this.handleStopped);
    this.socket.on('host:mic_signal', this.handleSignal);
    void this.preloadIce();
  }

  private async preloadIce() {
    try {
      const cfg = await fetchMonitoringIceServers(this.sessionToken);
      if (Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0) {
        this.cachedIceServers = cfg.iceServers;
      }
    } catch {
      // Keep default STUN
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.audioEl) {
      this.audioEl.muted = muted;
    }
  }

  private handleStarted = (payload: { hostId: string; hostName?: string }) => {
    if (this.disposed || !payload?.hostId) return;
    this.cleanupPeer();
    this.hostId = payload.hostId;
    this.onHostMicState(true, payload.hostName || 'Super Admin');

    const pc = new RTCPeerConnection({ iceServers: this.cachedIceServers });
    this.pc = pc;
    pc.addTransceiver('audio', { direction: 'recvonly' });

    pc.ontrack = (event) => {
      if (this.pc !== pc) return;
      if (!this.audioEl) {
        this.audioEl = document.createElement('audio');
        this.audioEl.autoplay = true;
      }
      this.audioEl.muted = this.muted;
      this.audioEl.srcObject = event.streams[0] || new MediaStream([event.track]);
      this.audioEl.play().catch(() => {});
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && this.hostId) {
        this.socket.emit('host:mic_signal', {
          targetId: this.hostId,
          type: 'ice-candidate',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    this.socket.emit('host:mic_signal', {
      targetId: payload.hostId,
      type: 'listener-ready',
    });
  };

  private handleStopped = () => {
    if (this.disposed) return;
    this.cleanupPeer();
    this.onHostMicState(false);
  };

  private handleSignal = async (msg: HostAudioSignal) => {
    if (this.disposed || !this.pc || !this.hostId || msg.fromId !== this.hostId) {
      return;
    }
    try {
      if (msg.type === 'offer' && msg.sdp) {
        await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        const queued = [...this.pendingCandidates];
        this.pendingCandidates = [];
        for (const c of queued) {
          await this.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        const answer = await this.pc.createAnswer();
        if (this.disposed || !this.pc) return;
        await this.pc.setLocalDescription(answer);
        this.socket.emit('host:mic_signal', {
          targetId: this.hostId,
          type: 'answer',
          sdp: answer,
        });
      } else if (msg.type === 'ice-candidate' && msg.candidate) {
        if (this.pc.remoteDescription) {
          await this.pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
        } else {
          this.pendingCandidates.push(msg.candidate);
        }
      }
    } catch {
      // Ignore stale signal
    }
  };

  private cleanupPeer() {
    this.hostId = null;
    this.pendingCandidates = [];
    if (this.pc) {
      this.pc.ontrack = null;
      this.pc.onicecandidate = null;
      this.pc.close();
      this.pc = null;
    }
    if (this.audioEl) {
      this.audioEl.srcObject = null;
    }
  }

  destroy() {
    this.disposed = true;
    this.cleanupPeer();
    this.socket.off('host:mic_started', this.handleStarted);
    this.socket.off('host:mic_stopped', this.handleStopped);
    this.socket.off('host:mic_signal', this.handleSignal);
  }
}
