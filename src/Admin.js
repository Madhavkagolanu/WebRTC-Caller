import { useEffect, useState, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { supabase } from "./lib/supabaseClient";

export default function Admin() {
  const [authState, setAuthState] = useState("pending");
  const [callState, setCallState] = useState("waiting");
  const [password, setPassword] = useState("");
  const [callDuration, setCallDuration] = useState(0);
  const [error, setError] = useState("");

  const peerConnection = useRef(null);
  const callTimer = useRef(null);
  const audioRef = useRef(null);
  const supabaseChannel = useRef(null);
  const pendingOffer = useRef(null);
  const ringtoneRef = useRef(null);

  const ADMIN_PASSWORD = "admin";

  // Multiple reliable ringtone URLs as fallbacks
  const RINGTONE_URLS = [
    "https://samplelib.com/lib/preview/mp3/sample-15s.mp3",
    "https://samplelib.com/lib/preview/mp3/sample-12s.mp3",
    "https://samplelib.com/lib/preview/mp3/sample-9s.mp3",
    "https://samplelib.com/lib/preview/mp3/sample-6s.mp3"
  ];

  // Initialize audio on component mount
  useEffect(() => {
    initializeRingtone();
    
    return () => {
      cleanupWebRTC();
      if (ringtoneRef.current) {
        ringtoneRef.current.pause();
        ringtoneRef.current = null;
      }
    };
  }, []);

  const initializeRingtone = async () => {
    try {
      // Try each ringtone URL until one works
      for (const url of RINGTONE_URLS) {
        try {
          const audio = new Audio();
          audio.loop = true;
          audio.preload = "auto";
          audio.volume = 0.7;
          
          // Test if the audio source is supported
          await new Promise((resolve, reject) => {
            audio.addEventListener('canplaythrough', resolve, { once: true });
            audio.addEventListener('error', reject, { once: true });
            audio.src = url;
            audio.load();
          });
          
          ringtoneRef.current = audio;
          console.log(`✅ Ringtone loaded successfully: ${url}`);
          break; // Stop trying once we find a working URL
        } catch (err) {
          console.warn(`❌ Ringtone failed: ${url}`, err);
          continue; // Try next URL
        }
      }
      
      if (!ringtoneRef.current) {
        console.error("❌ All ringtone URLs failed");
        setError("Audio notifications unavailable - ringtone failed to load");
      }
    } catch (err) {
      console.error("Ringtone initialization failed:", err);
    }
  };

  const cleanupWebRTC = () => {
    if (supabaseChannel.current) {
      supabase.removeChannel(supabaseChannel.current);
      supabaseChannel.current = null;
    }
    if (peerConnection.current) {
      peerConnection.current.getSenders().forEach((sender) => {
        if (sender.track) {
          sender.track.stop();
        }
      });
      peerConnection.current.close();
      peerConnection.current = null;
    }
    clearInterval(callTimer.current);
    pendingOffer.current = null;
    stopRingtone();
  };

  // Timer for call duration
  useEffect(() => {
    if (callState === "connected") {
      callTimer.current = setInterval(() => {
        setCallDuration((prev) => prev + 1);
      }, 1000);
    } else {
      clearInterval(callTimer.current);
      if (callState === "waiting") {
        setCallDuration(0);
      }
    }

    return () => clearInterval(callTimer.current);
  }, [callState]);

  // Handle incoming call state changes
  useEffect(() => {
    if (callState === "incoming") {
      playRingtone();
    } else {
      stopRingtone();
    }
  }, [callState]);

  const handleLogin = (e) => {
    e.preventDefault();
    setError("");

    if (password === ADMIN_PASSWORD) {
      setAuthState("authenticated");
      initializeWebRTC();
      
      // Warm up audio context
      const warmUpAudio = async () => {
        try {
          if (ringtoneRef.current) {
            // Create a temporary audio context to warm up
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            const audioContext = new AudioContext();
            
            // Resume audio context (required by some browsers)
            if (audioContext.state === 'suspended') {
              await audioContext.resume();
            }
            
            console.log("✅ Audio context warmed up successfully");
          }
        } catch (err) {
          console.log("Audio warm-up failed:", err);
        }
      };
      warmUpAudio();
    } else {
      setError("Invalid password. Please try again.");
      setPassword("");
    }
  };

  const initializeWebRTC = async () => {
    try {
      cleanupWebRTC();

      const config = {
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          { urls: "stun:stun1.l.google.com:19302" },
          { urls: "stun:stun2.l.google.com:19302" },
          { urls: "stun:stun3.l.google.com:19302" },
          { urls: "stun:stun4.l.google.com:19302" },
          {
            urls: "turn:relay1.expressturn.com:3478?transport=udp",
            username: "000000002076783844",
            credential: "KEagy6dQV33yJz0H2khlg0BRfQc=",
          },
          {
            urls: "turn:relay1.expressturn.com:3478?transport=tcp",
            username: "000000002076783844",
            credential: "KEagy6dQV33yJz0H2khlg0BRfQc=",
          },
          {
            urls: "turns:relay1.expressturn.com:5349?transport=tcp",
            username: "000000002076783844",
            credential: "KEagy6dQV33yJz0H2khlg0BRfQc=",
          },
        ],
        iceCandidatePoolSize: 10,
        iceTransportPolicy: "all",
        bundlePolicy: "max-bundle",
        rtcpMuxPolicy: "require",
      };

      peerConnection.current = new RTCPeerConnection(config);

      peerConnection.current.onconnectionstatechange = () => {
        const state = peerConnection.current.connectionState;
        console.log("Connection state:", state);

        if (state === "connected") {
          console.log("✅ WebRTC connection established successfully");
        } else if (state === "disconnected" || state === "failed") {
          console.log("❌ WebRTC connection failed");
          disconnectCall();
        }
      };

      peerConnection.current.oniceconnectionstatechange = () => {
        console.log(
          "ICE connection state:",
          peerConnection.current.iceConnectionState
        );
      };

      peerConnection.current.ontrack = (event) => {
        console.log("🎧 Remote audio track received:", event.streams[0]);
        if (audioRef.current && event.streams[0]) {
          audioRef.current.srcObject = event.streams[0];
          audioRef.current
            .play()
            .catch((e) => console.log("Audio play failed:", e));
        }
      };

      peerConnection.current.onicecandidate = async (event) => {
        if (event.candidate) {
          try {
            console.log("📤 Sending ICE candidate");
            await supabase.from("signals").insert([
              {
                type: "candidate",
                data: event.candidate,
                timestamp: new Date().toISOString(),
              },
            ]);
          } catch (err) {
            console.error("Failed to send ICE candidate:", err);
          }
        } else {
          console.log("✅ All ICE candidates sent");
        }
      };

      supabaseChannel.current = supabase
        .channel("admin-call-channel")
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "signals",
            filter: "type=eq.offer",
          },
          async (payload) => {
            console.log("📞 Received offer:", payload.new);

            if (callState === "waiting" && !pendingOffer.current) {
              try {
                pendingOffer.current = payload.new.data;
                setCallState("incoming");

                await setupPeerConnectionForIncomingCall();
              } catch (err) {
                console.error("Error handling incoming offer:", err);
                setError("Failed to handle incoming call");
                setCallState("waiting");
                pendingOffer.current = null;
              }
            }
          }
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "signals",
            filter: "type=eq.candidate",
          },
          async (payload) => {
            const pc = peerConnection.current;
            if (!pc) return;

            try {
              console.log("📥 Received ICE candidate");
              if (pc.remoteDescription && pc.remoteDescription.type) {
                await pc.addIceCandidate(payload.new.data);
                console.log("✅ ICE candidate added successfully");
              } else {
                if (!pc.queuedCandidates) pc.queuedCandidates = [];
                pc.queuedCandidates.push(payload.new.data);
                console.log("⏳ ICE candidate queued");
              }
            } catch (err) {
              console.error("Failed to add ICE candidate:", err);
            }
          }
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") {
            console.log("✅ Admin channel subscribed successfully");
          } else {
            console.error("❌ Admin channel subscription failed:", status);
          }
        });
    } catch (err) {
      console.error("WebRTC initialization failed:", err);
      setError("Failed to initialize call system: " + err.message);
    }
  };

  const setupPeerConnectionForIncomingCall = async () => {
    const pc = peerConnection.current;
    if (!pc) return;

    try {
      const localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });

      localStream.getTracks().forEach((track) => {
        pc.addTrack(track, localStream);
      });

      console.log("🎤 Local audio stream added");
    } catch (err) {
      console.error("Failed to get local media:", err);
      throw err;
    }
  };

  const answerCall = async () => {
    try {
      const pc = peerConnection.current;
      if (!pc || !pendingOffer.current) {
        throw new Error("No pending offer to answer");
      }

      console.log("🔄 Answering call...");

      await pc.setRemoteDescription(pendingOffer.current);
      console.log("✅ Remote description set");

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      console.log("✅ Local description set");

      await supabase.from("signals").insert([
        {
          type: "answer",
          data: answer,
        },
      ]);

      console.log("📤 Answer sent to caller");

      if (pc.queuedCandidates && pc.queuedCandidates.length > 0) {
        console.log(
          `🔄 Processing ${pc.queuedCandidates.length} queued ICE candidates`
        );
        for (const candidate of pc.queuedCandidates) {
          try {
            await pc.addIceCandidate(candidate);
          } catch (err) {
            console.warn("Failed to add queued candidate:", err);
          }
        }
        pc.queuedCandidates = [];
      }

      setCallState("connected");
      pendingOffer.current = null;
      console.log("✅ Call answered successfully");
    } catch (err) {
      console.error("❌ Answer failed:", err);
      setCallState("waiting");
      setError("Failed to answer call: " + err.message);
      pendingOffer.current = null;
    }
  };

  const playRingtone = async () => {
    if (!ringtoneRef.current) {
      console.warn("⚠️ No ringtone available");
      return;
    }

    try {
      ringtoneRef.current.currentTime = 0;
      ringtoneRef.current.volume = 0.7;
      
      const playPromise = ringtoneRef.current.play();
      
      if (playPromise !== undefined) {
        await playPromise;
        console.log("✅ Ringtone playback started successfully");
      }
    } catch (err) {
      console.error("❌ Ringtone playback failed:", err);
      
      // Show user-friendly message with click to enable
      setError("Click anywhere on the page to enable call notifications");
      
      const enableAudio = () => {
        document.removeEventListener('click', enableAudio);
        setError(""); // Clear error message
        playRingtone(); // Retry after user interaction
      };
      document.addEventListener('click', enableAudio);
    }
  };

  const stopRingtone = () => {
    if (ringtoneRef.current) {
      ringtoneRef.current.pause();
      ringtoneRef.current.currentTime = 0;
    }
  };

  const rejectCall = async () => {
    try {
      await supabase.from("signals").insert([
        {
          type: "busy",
          data: { reason: "Call rejected by admin" },
        },
      ]);

      console.log("📤 Busy signal sent");
    } catch (err) {
      console.error("Failed to send busy signal:", err);
    }
    setCallState("waiting");
    pendingOffer.current = null;
  };

  const disconnectCall = async () => {
    try {
      cleanupWebRTC();
      await initializeWebRTC();
    } catch (err) {
      console.error("Error during disconnect:", err);
    }

    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }

    setCallState("waiting");
    setCallDuration(0);
    pendingOffer.current = null;
  };

  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  if (authState === "pending") {
    return (
      <div className="admin-container">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="auth-box"
        >
          <div className="logo">🔒</div>
          <h2>Admin Access</h2>
          <p className="subtitle">Enter password to access call dashboard</p>

          <form onSubmit={handleLogin}>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter admin password"
              className="password-input"
              required
            />
            <motion.button
              type="submit"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              className="login-btn"
            >
              🔑 Login to Dashboard
            </motion.button>
          </form>

          {error && <div className="error">{error}</div>}

          <div className="security-note">
            <strong>Security Notice:</strong> Unauthorized access is prohibited.
            This area contains sensitive call management features.
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="admin-dashboard">
      <audio
        ref={audioRef}
        autoPlay
        style={{ display: "none" }}
        onLoadedMetadata={() => console.log("Call audio metadata loaded")}
        onCanPlay={() => console.log("Call audio can play")}
      />

      <div className="dashboard-header">
        <h1>📞 Admin Call Center</h1>
        <p>Professional call management dashboard</p>
        {error && <div className="error-banner">{error}</div>}
      </div>

      <AnimatePresence mode="wait">
        {callState === "waiting" && (
          <motion.div
            key="waiting"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            className="status-card status-waiting"
          >
            <motion.div
              animate={{ rotate: [0, 5, -5, 0] }}
              transition={{ duration: 2, repeat: Infinity }}
              className="status-icon"
            >
              🎧
            </motion.div>
            <h2>Ready for Calls</h2>
            <p className="status-message">
              Your line is open and waiting for incoming calls
            </p>
            <div className="connection-status">
              <div className="status-indicator connected"></div>
              <span>WebRTC Connected</span>
            </div>
          </motion.div>
        )}

        {callState === "incoming" && (
          <motion.div
            key="incoming"
            initial={{ opacity: 0, x: 100 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -100 }}
            className="status-card status-incoming"
          >
            <motion.div
              animate={{ scale: [1, 1.2, 1] }}
              transition={{ duration: 1, repeat: Infinity }}
              className="status-icon"
            >
              📞
            </motion.div>
            <h2>Incoming Call!</h2>
            <p className="status-message">
              Customer is calling... Answer promptly for best service
            </p>
            <div className="action-buttons">
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={answerCall}
                className="btn btn-answer"
              >
                ✅ Answer Call
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={rejectCall}
                className="btn btn-reject"
              >
                ❌ Reject
              </motion.button>
            </div>
          </motion.div>
        )}

        {callState === "connected" && (
          <motion.div
            key="connected"
            initial={{ opacity: 0, y: 50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -50 }}
            className="status-card status-connected"
          >
            <motion.div
              animate={{ rotateY: 360 }}
              transition={{ duration: 2, repeat: Infinity }}
              className="status-icon"
            >
              🎯
            </motion.div>
            <h2>Call Connected</h2>
            <div className="call-duration">{formatTime(callDuration)}</div>
            <p className="status-message">
              Live conversation with customer - Provide excellent support!
            </p>
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={disconnectCall}
              className="btn btn-disconnect"
            >
              🚫 End Call
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="dashboard-stats">
        <div className="stat-card">
          <div className="stat-number">
            {callState === "connected" ? "1" : "0"}
          </div>
          <div className="stat-label">Active Calls</div>
        </div>
        <div className="stat-card">
          <div className="stat-number">{formatTime(callDuration)}</div>
          <div className="stat-label">Current Call</div>
        </div>
        <div className="stat-card">
          <div className="stat-number">
            {peerConnection.current
              ? peerConnection.current.connectionState
              : "N/A"}
          </div>
          <div className="stat-label">Connection</div>
        </div>
      </div>

      <div className="admin-info">
        <strong>Admin Dashboard Active</strong> • Professional Call Management •
        Secure Connection • Ready to assist customers
      </div>
    </div>
  );
}