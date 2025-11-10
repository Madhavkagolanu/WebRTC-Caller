import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { supabase } from "./lib/supabaseClient";

export default function Caller() {
  const [callState, setCallState] = useState("idle");
  const [callDuration, setCallDuration] = useState(0);
  const [error, setError] = useState("");
  
  const peerConnection = useRef(null);
  const callTimer = useRef(null);
  const pendingCandidates = useRef([]);
  const audioRef = useRef(null);
  const supabaseChannel = useRef(null);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (supabaseChannel.current) {
        supabase.removeChannel(supabaseChannel.current);
      }
      if (peerConnection.current) {
        peerConnection.current.close();
      }
      clearInterval(callTimer.current);
    };
  }, []);

  // Timer for call duration
  useEffect(() => {
    if (callState === "connected") {
      callTimer.current = setInterval(() => {
        setCallDuration(prev => prev + 1);
      }, 1000);
    } else {
      clearInterval(callTimer.current);
    }

    return () => clearInterval(callTimer.current);
  }, [callState]);

  const startCall = async () => {
    setCallState("calling");
    setCallDuration(0);
    setError("");
    pendingCandidates.current = [];
  
    try {
      // Enhanced ICE servers configuration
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
            credential: "KEagy6dQV33yJz0H2khlg0BRfQc="
          },
          {
            urls: "turn:relay1.expressturn.com:3478?transport=tcp",
            username: "000000002076783844",
            credential: "KEagy6dQV33yJz0H2khlg0BRfQc="
          },
          {
            urls: "turns:relay1.expressturn.com:5349?transport=tcp",
            username: "000000002076783844",
            credential: "KEagy6dQV33yJz0H2khlg0BRfQc="
          }
        ],
        iceCandidatePoolSize: 10
      };

      peerConnection.current = new RTCPeerConnection(config);

      // Handle connection state changes
      peerConnection.current.onconnectionstatechange = () => {
        console.log("Connection state:", peerConnection.current.connectionState);
        if (peerConnection.current.connectionState === "disconnected" || 
            peerConnection.current.connectionState === "failed") {
          endCall();
        }
      };

      // Get audio stream with better quality
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1
        } 
      });
      
      stream.getTracks().forEach(track => {
        peerConnection.current.addTrack(track, stream);
      });

      // ICE candidates
      peerConnection.current.onicecandidate = async (event) => {
        if (event.candidate) {
          try {
            await supabase.from("signals").insert([{
              type: "candidate",
              data: event.candidate
            }]);
          } catch (err) {
            console.error("Failed to send ICE candidate:", err);
          }
        }
      };
      

      // Handle remote stream
      peerConnection.current.ontrack = (event) => {
        console.log("🎧 Received remote audio stream from admin");
        if (audioRef.current && event.streams[0]) {
          audioRef.current.srcObject = event.streams[0];
        }
      };

      // Create and send offer
      const offer = await peerConnection.current.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: false
      });
      
      await peerConnection.current.setLocalDescription(offer);
      
      await supabase.from("signals").insert([{ 
        type: "offer", 
        data: offer
      }]);
      

      // Listen for responses with better filtering
      supabaseChannel.current = supabase
        .channel("caller-channel")
        .on(
          "postgres_changes",
          { 
            event: "INSERT", 
            schema: "public", 
            table: "signals",
            filter: "type=eq.answer" 
          },
          async (payload) => {
            const pc = peerConnection.current;
            if (!pc) return;

            try {
              await pc.setRemoteDescription(payload.new.data);
              setCallState("connected");

              // Add queued ICE candidates
              for (const candidate of pendingCandidates.current) {
                try {
                  await pc.addIceCandidate(candidate);
                } catch (err) {
                  console.warn("Failed to add queued candidate:", err);
                }
              }
              pendingCandidates.current = [];
            } catch (err) {
              console.error("Failed to set remote description:", err);
              setError("Failed to establish connection");
              setCallState("idle");
            }
          }
        )
        .on(
          "postgres_changes",
          { 
            event: "INSERT", 
            schema: "public", 
            table: "signals",
            filter: "type=eq.busy" 
          },
          (payload) => {
            setCallState("busy");
          }
        )
        .on(
          "postgres_changes",
          { 
            event: "INSERT", 
            schema: "public", 
            table: "signals",
            filter: "type=eq.candidate" 
          },
          async (payload) => {
            const pc = peerConnection.current;
            if (!pc) return;

            try {
              if (pc.remoteDescription) {
                await pc.addIceCandidate(payload.new.data);
              } else {
                pendingCandidates.current.push(payload.new.data);
              }
            } catch (err) {
              console.error("Failed to add ICE candidate:", err);
            }
          }
        )
        .subscribe();

      // Timeout for no response
      setTimeout(() => {
        if (callState === "calling") {
          setCallState("busy");
          setError("No response from admin");
        }
      }, 30000);

    } catch (error) {
      console.error("Call failed:", error);
      setCallState("busy");
      setError("Failed to start call: " + error.message);
    }
  };

  const endCall = () => {
    setCallState("idle");
    setError("");
    
    if (peerConnection.current) {
      peerConnection.current.getSenders().forEach(sender => {
        if (sender.track) {
          sender.track.stop();
        }
      });
      peerConnection.current.close();
      peerConnection.current = null;
    }
    
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
    
    pendingCandidates.current = [];
    clearInterval(callTimer.current);
    
    if (supabaseChannel.current) {
      supabase.removeChannel(supabaseChannel.current);
      supabaseChannel.current = null;
    }
  };

  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="caller-container">
      <audio ref={audioRef} autoPlay controls style={{ display: 'none' }} />
      
      {error && (
        <div className="error-banner">
          {error}
        </div>
      )}

      <AnimatePresence mode="wait">
        {callState === "idle" && (
          <motion.div
            key="idle"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            className="call-box"
          >
            <h3>Ready to Chat? 🎙️</h3>
            <p>Connect with our admin for instant support</p>
            <motion.button
              onClick={startCall}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              className="call-btn"
            >
              📞 Call Admin
            </motion.button>
            <div className="fun-text">
              <small>🔥 Pro tip: Have your questions ready!</small>
            </div>
          </motion.div>
        )}

        {callState === "calling" && (
          <motion.div
            key="calling"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="call-box calling"
          >
            <motion.div
              animate={{ scale: [1, 1.2, 1] }}
              transition={{ duration: 1.5, repeat: Infinity }}
              className="pulse-ring"
            >
              📞
            </motion.div>
            <h3>Ringing... 🔔</h3>
            <p>Searching for available admin</p>
            <div className="fun-text">
              <small>🎵 Playing hold music in our heads...</small>
            </div>
            <button onClick={endCall} className="cancel-btn">
              Cancel
            </button>
          </motion.div>
        )}

        {callState === "connected" && (
          <motion.div
            key="connected"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="call-box connected"
          >
            <motion.div
              animate={{ rotate: [0, 10, -10, 0] }}
              transition={{ duration: 2, repeat: Infinity }}
              className="connected-icon"
            >
              🎧
            </motion.div>
            <h3>Live Conversation! 🎯</h3>
            <div className="duration">Time: {formatTime(callDuration)}</div>
            <p>You're connected with admin</p>
            <div className="fun-text">
              <small>💡 Pro tip: Speak clearly and have fun!</small>
            </div>
            <button onClick={endCall} className="end-btn">
              🚫 End Call
            </button>
          </motion.div>
        )}

        {callState === "busy" && (
          <motion.div
            key="busy"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="call-box busy"
          >
            <div className="busy-icon">😴</div>
            <h3>All Admins Busy!</h3>
            <p>Our team is currently helping others</p>
            <div className="fun-text">
              <small>⏰ Try again in a few minutes!</small>
              <br />
              <small>☕ Maybe grab a coffee meanwhile?</small>
            </div>
            <button onClick={endCall} className="retry-btn">
              Try Again
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}