import { Socket } from 'socket.io-client';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export class SpotlightAudioManager {
  private socket: Socket;
  private localStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private pendingCandidates = new Map<string, RTCIceCandidateInit[]>();
  private pendingListeners = new Set<string>();
  private audioEl: HTMLAudioElement | null = null;
  private isSpeaker = false;
  private sessionSeq = 0;

  constructor(socket: Socket) {
    this.socket = socket;
    this.bindSignals();
  }

  private bindSignals() {
    this.socket.on('webrtc:speaker_ready', () => {
      if (!this.isSpeaker) {
        this.socket.emit('webrtc:ready_to_listen');
      }
    });

    this.socket.on('webrtc:listener_joined', async ({ listenerId }) => {
      if (!this.isSpeaker || !listenerId) return;
      if (!this.localStream) {
        this.pendingListeners.add(listenerId);
        return;
      }
      await this.offerToListener(listenerId);
    });

    this.socket.on('webrtc:offer', async ({ speakerId, sdp }) => {
      if (this.isSpeaker || !speakerId) return;
      const mySeq = this.sessionSeq;
      try {
        const pc = this.createPeer(speakerId);
        pc.ontrack = (event) => {
          if (!this.audioEl) {
            this.audioEl = document.createElement('audio');
            this.audioEl.autoplay = true;
          }
          this.audioEl.srcObject = event.streams[0];
          this.audioEl.play().catch(() => {});
        };
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        if (this.sessionSeq !== mySeq) return;
        await this.flushCandidates(speakerId, pc);
        const answer = await pc.createAnswer();
        if (this.sessionSeq !== mySeq) return;
        await pc.setLocalDescription(answer);
        this.socket.emit('webrtc:answer', { targetId: speakerId, sdp: answer });
      } catch {
        // Ignore stale offer race
      }
    });

    this.socket.on('webrtc:answer', async ({ listenerId, sdp }) => {
      if (!this.isSpeaker || !listenerId) return;
      const pc = this.peers.get(listenerId);
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await this.flushCandidates(listenerId, pc);
      } catch {
        // Ignore stale answer race
      }
    });

    this.socket.on('webrtc:ice_candidate', async ({ fromId, candidate }) => {
      if (!candidate || !fromId) return;
      const pc = this.peers.get(fromId);
      if (!pc || !pc.remoteDescription) {
        const list = this.pendingCandidates.get(fromId) || [];
        list.push(candidate);
        this.pendingCandidates.set(fromId, list);
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale ICE candidate
      }
    });
  }

  private async offerToListener(listenerId: string) {
    if (!this.localStream || !this.isSpeaker) return;
    const mySeq = this.sessionSeq;
    try {
      const pc = this.createPeer(listenerId);
      this.localStream.getTracks().forEach((track) => {
        pc.addTrack(track, this.localStream!);
      });
      const offer = await pc.createOffer();
      if (this.sessionSeq !== mySeq) return;
      await pc.setLocalDescription(offer);
      this.socket.emit('webrtc:offer', { targetId: listenerId, sdp: offer });
    } catch {
      // Ignore stale offer error
    }
  }

  private async flushCandidates(remoteId: string, pc: RTCPeerConnection) {
    const queued = this.pendingCandidates.get(remoteId);
    if (!queued || queued.length === 0) return;
    this.pendingCandidates.delete(remoteId);
    for (const c of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore
      }
    }
  }

  private createPeer(remoteId: string): RTCPeerConnection {
    const existing = this.peers.get(remoteId);
    if (existing) existing.close();

    const pc = new RTCPeerConnection(ICE_SERVERS);
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.socket.emit('webrtc:ice_candidate', {
          targetId: remoteId,
          candidate: event.candidate,
        });
      }
    };
    this.peers.set(remoteId, pc);
    return pc;
  }

  async startSpeaker(): Promise<boolean> {
    this.stop();
    this.isSpeaker = true;
    const mySeq = this.sessionSeq;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.sessionSeq !== mySeq || !this.isSpeaker) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }
      this.localStream = stream;
      this.socket.emit('webrtc:speaker_ready');

      const waiting = Array.from(this.pendingListeners);
      this.pendingListeners.clear();
      for (const listenerId of waiting) {
        await this.offerToListener(listenerId);
      }
      return true;
    } catch {
      return false;
    }
  }

  startListener() {
    this.stop();
    this.isSpeaker = false;
    this.socket.emit('webrtc:ready_to_listen');
  }

  stop() {
    this.sessionSeq += 1;
    this.pendingListeners.clear();
    this.pendingCandidates.clear();
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    for (const pc of this.peers.values()) {
      pc.close();
    }
    this.peers.clear();
    if (this.audioEl) {
      this.audioEl.srcObject = null;
    }
  }

  destroy() {
    this.stop();
    this.socket.off('webrtc:speaker_ready');
    this.socket.off('webrtc:listener_joined');
    this.socket.off('webrtc:offer');
    this.socket.off('webrtc:answer');
    this.socket.off('webrtc:ice_candidate');
  }
}
