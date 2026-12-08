import { Socket } from 'socket.io-client';
import { fetchMonitoringIceServers } from './api';
import { MonitoringConnectionStatus } from '../types';

export interface SignalMessage {
  sessionId: string;
  fromId: string;
  type: 'offer' | 'answer' | 'ice-candidate' | 'viewer-ready';
  sdp?: RTCSessionDescriptionInit | null;
  candidate?: RTCIceCandidateInit | null;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export class ScreenMonitorSender {
  private socket: Socket;
  private sessionToken: string;
  private getStream: () => MediaStream | null;
  private onMonitoringStateChange?: (active: boolean, adminName?: string) => void;

  private pc: RTCPeerConnection | null = null;
  private activeSessionId: string | null = null;
  private activeAdminId: string | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private cachedIceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  private offerSent = false;
  private disposed = false;

  constructor(options: {
    socket: Socket;
    sessionToken: string;
    getStream: () => MediaStream | null;
    onMonitoringStateChange?: (active: boolean, adminName?: string) => void;
  }) {
    this.socket = options.socket;
    this.sessionToken = options.sessionToken;
    this.getStream = options.getStream;
    this.onMonitoringStateChange = options.onMonitoringStateChange;
    this.bindEvents();
    void this.preloadIceServers();
  }

  private async preloadIceServers() {
    try {
      const cfg = await fetchMonitoringIceServers(this.sessionToken);
      if (Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0) {
        this.cachedIceServers = cfg.iceServers;
      }
    } catch {
      // Keep default STUN
    }
  }

  private handleSessionStarted = (payload: {
    sessionId: string;
    adminId: string;
    adminName?: string;
  }) => {
    if (this.disposed || !payload?.sessionId || !payload?.adminId) return;
    const stream = this.getStream();
    const videoTrack = stream?.getVideoTracks()[0];
    if (!stream || !videoTrack || videoTrack.readyState !== 'live') {
      this.socket.emit('monitoring:share-status', { active: false });
      return;
    }

    // Prepare session state and wait for Admin's viewer-ready signal so there is zero offer collision
    this.stopSession();
    this.activeSessionId = payload.sessionId;
    this.activeAdminId = payload.adminId;
    this.offerSent = false;
    this.onMonitoringStateChange?.(true, payload.adminName);
  };

  private handleSessionEnded = (payload: { sessionId?: string }) => {
    if (this.disposed) return;
    if (!payload?.sessionId || payload.sessionId === this.activeSessionId) {
      this.stopSession();
    }
  };

  private handleSignal = async (msg: SignalMessage) => {
    if (this.disposed || !msg?.sessionId || !msg?.fromId) return;

    // Handle viewer-ready even if monitoring:session_started hasn't arrived yet
    if (msg.type === 'viewer-ready') {
      if (this.activeSessionId && msg.sessionId !== this.activeSessionId) {
        return;
      }
      if (!this.activeSessionId) {
        this.activeSessionId = msg.sessionId;
        this.activeAdminId = msg.fromId;
        this.offerSent = false;
        this.onMonitoringStateChange?.(true);
      }
      if (!this.offerSent || !this.pc || this.pc.connectionState === 'failed') {
        await this.createAndSendOffer(msg.sessionId, msg.fromId);
      }
      return;
    }

    if (
      !this.pc ||
      !this.activeSessionId ||
      msg.sessionId !== this.activeSessionId ||
      msg.fromId !== this.activeAdminId
    ) {
      return;
    }

    try {
      if (msg.type === 'answer' && msg.sdp) {
        if (this.pc.signalingState === 'have-local-offer') {
          await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await this.flushCandidates();
        }
      } else if (msg.type === 'ice-candidate' && msg.candidate) {
        if (this.pc.remoteDescription) {
          await this.pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
        } else {
          this.pendingCandidates.push(msg.candidate);
        }
      }
    } catch {
      // Ignore stale signaling race
    }
  };

  private bindEvents() {
    this.socket.on('monitoring:session_started', this.handleSessionStarted);
    this.socket.on('monitoring:session_ended', this.handleSessionEnded);
    this.socket.on('monitoring:signal', this.handleSignal);
  }

  private async flushCandidates() {
    if (!this.pc) return;
    const queued = [...this.pendingCandidates];
    this.pendingCandidates = [];
    for (const candidate of queued) {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    }
  }

  private async createAndSendOffer(sessionId: string, adminId: string) {
    const stream = this.getStream();
    const videoTrack = stream?.getVideoTracks()[0];
    if (!stream || !videoTrack || videoTrack.readyState !== 'live') {
      this.socket.emit('monitoring:share-status', { active: false });
      return;
    }

    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    this.pendingCandidates = [];
    this.offerSent = true;

    const pc = new RTCPeerConnection({ iceServers: this.cachedIceServers });
    this.pc = pc;

    const sender = pc.addTrack(videoTrack, stream);
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = 450_000;
      params.encodings[0].maxFramerate = 15;
      params.degradationPreference = 'maintain-framerate';
      await sender.setParameters(params).catch(() => {});
    } catch {
      // Browser may not support all sender parameters
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && this.activeSessionId === sessionId && this.activeAdminId === adminId) {
        this.socket.emit('monitoring:signal', {
          sessionId,
          targetId: adminId,
          type: 'ice-candidate',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (pc.connectionState === 'failed') {
        pc.restartIce?.();
      }
    };

    const offer = await pc.createOffer();
    if (this.disposed || this.pc !== pc) return;
    await pc.setLocalDescription(offer);
    this.socket.emit('monitoring:signal', {
      sessionId,
      targetId: adminId,
      type: 'offer',
      sdp: offer,
    });
  }

  /**
   * Stops WebRTC transmission while preserving the participant's local getDisplayMedia() stream.
   */
  stopSession() {
    this.activeSessionId = null;
    this.activeAdminId = null;
    this.offerSent = false;
    this.pendingCandidates = [];
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    this.onMonitoringStateChange?.(false);
  }

  destroy() {
    this.disposed = true;
    this.stopSession();
    this.socket.off('monitoring:session_started', this.handleSessionStarted);
    this.socket.off('monitoring:session_ended', this.handleSessionEnded);
    this.socket.off('monitoring:signal', this.handleSignal);
  }
}

export class ScreenMonitorViewer {
  private socket: Socket;
  private sessionToken: string;
  private onStream: (stream: MediaStream | null) => void;
  private onStatusChange: (status: MonitoringConnectionStatus, detail?: string) => void;
  private onRelayDetected?: (usingTurn: boolean) => void;

  private pc: RTCPeerConnection | null = null;
  private activeSessionId: string | null = null;
  private activeParticipantId: string | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private cachedIceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  private readyRetryTimer: number | null = null;
  private connectTimeoutTimer: number | null = null;
  private offerReceived = false;
  private disposed = false;

  constructor(options: {
    socket: Socket;
    sessionToken: string;
    onStream: (stream: MediaStream | null) => void;
    onStatusChange: (status: MonitoringConnectionStatus, detail?: string) => void;
    onRelayDetected?: (usingTurn: boolean) => void;
  }) {
    this.socket = options.socket;
    this.sessionToken = options.sessionToken;
    this.onStream = options.onStream;
    this.onStatusChange = options.onStatusChange;
    this.onRelayDetected = options.onRelayDetected;
    this.bindEvents();
    void this.preloadIceServers();
  }

  private async preloadIceServers() {
    try {
      const cfg = await fetchMonitoringIceServers(this.sessionToken);
      if (Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0) {
        this.cachedIceServers = cfg.iceServers;
      }
    } catch {
      // Keep default STUN
    }
  }

  private clearTimers() {
    if (this.readyRetryTimer !== null) {
      window.clearInterval(this.readyRetryTimer);
      this.readyRetryTimer = null;
    }
    if (this.connectTimeoutTimer !== null) {
      window.clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
  }

  private handleSignal = async (msg: SignalMessage) => {
    if (
      this.disposed ||
      !this.pc ||
      !this.activeSessionId ||
      msg.sessionId !== this.activeSessionId ||
      msg.fromId !== this.activeParticipantId
    ) {
      return;
    }

    try {
      if (msg.type === 'offer' && msg.sdp) {
        this.offerReceived = true;
        if (this.readyRetryTimer !== null) {
          window.clearInterval(this.readyRetryTimer);
          this.readyRetryTimer = null;
        }
        await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        await this.flushCandidates();
        const answer = await this.pc.createAnswer();
        if (this.disposed || this.activeSessionId !== msg.sessionId) return;
        await this.pc.setLocalDescription(answer);
        this.socket.emit('monitoring:signal', {
          sessionId: msg.sessionId,
          targetId: msg.fromId,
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

  private bindEvents() {
    this.socket.on('monitoring:signal', this.handleSignal);
  }

  private async flushCandidates() {
    if (!this.pc) return;
    const queued = [...this.pendingCandidates];
    this.pendingCandidates = [];
    for (const candidate of queued) {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    }
  }

  startViewing(sessionId: string, participantId: string) {
    this.stopViewing();
    this.activeSessionId = sessionId;
    this.activeParticipantId = participantId;
    this.offerReceived = false;
    this.onStatusChange('connecting');

    const pc = new RTCPeerConnection({ iceServers: this.cachedIceServers });
    this.pc = pc;
    pc.addTransceiver('video', { direction: 'recvonly' });

    pc.ontrack = (event) => {
      if (this.pc !== pc) return;
      this.clearTimers();
      const stream = event.streams[0] || new MediaStream([event.track]);
      this.onStream(stream);
      this.onStatusChange('connected', 'Connection established.');
    };

    pc.onicecandidate = (event) => {
      if (
        event.candidate &&
        this.activeSessionId === sessionId &&
        this.activeParticipantId === participantId
      ) {
        this.socket.emit('monitoring:signal', {
          sessionId,
          targetId: participantId,
          type: 'ice-candidate',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        this.clearTimers();
        this.onStatusChange('connected', 'Connection established.');
      } else if (pc.iceConnectionState === 'failed') {
        this.clearTimers();
        this.onStatusChange('failed', 'Connection failed (NAT/Firewall may require TURN relay).');
      }
    };

    pc.onconnectionstatechange = async () => {
      if (this.pc !== pc) return;
      if (pc.connectionState === 'connected') {
        this.clearTimers();
        this.onStatusChange('connected', 'Connection established.');
        try {
          const stats = await pc.getStats();
          let usingTurn = false;
          stats.forEach((report) => {
            if (report.type === 'candidate-pair' && report.state === 'succeeded') {
              const local = stats.get(report.localCandidateId);
              if (local?.candidateType === 'relay') usingTurn = true;
            }
          });
          this.onRelayDetected?.(usingTurn);
        } catch {
          // Ignore stats error
        }
      } else if (pc.connectionState === 'disconnected') {
        this.onStatusChange('disconnected', 'Connection lost. Attempting to reconnect.');
      } else if (pc.connectionState === 'failed') {
        this.clearTimers();
        this.onStatusChange('failed', 'Connection failed (NAT/Firewall may require TURN relay).');
      }
    };

    const sendReady = () => {
      if (this.disposed || this.activeSessionId !== sessionId || this.offerReceived) return;
      this.socket.emit('monitoring:signal', {
        sessionId,
        targetId: participantId,
        type: 'viewer-ready',
      });
    };

    sendReady();
    let attempts = 0;
    this.readyRetryTimer = window.setInterval(() => {
      attempts += 1;
      if (attempts >= 5 || this.offerReceived) {
        if (this.readyRetryTimer !== null) {
          window.clearInterval(this.readyRetryTimer);
          this.readyRetryTimer = null;
        }
        return;
      }
      sendReady();
    }, 1500);

    this.connectTimeoutTimer = window.setTimeout(() => {
      if (this.pc === pc && pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected') {
        this.onStatusChange(
          'failed',
          this.offerReceived
            ? 'P2P connection timed out. Configure TURN relay for cross-network viewing.'
            : 'Participant did not respond with video stream.'
        );
      }
    }, 15000);
  }

  stopViewing() {
    this.clearTimers();
    this.activeSessionId = null;
    this.activeParticipantId = null;
    this.offerReceived = false;
    this.pendingCandidates = [];
    if (this.pc) {
      this.pc.ontrack = null;
      this.pc.onicecandidate = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    this.onStream(null);
  }

  destroy() {
    this.disposed = true;
    this.stopViewing();
    this.socket.off('monitoring:signal', this.handleSignal);
  }
}
