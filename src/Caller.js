import { useState } from "react";
import { supabase } from "./lib/supabaseClient";

export default function Caller() {
  const [inCall, setInCall] = useState(false);

  const startCall = async () => {
    console.log("🎬 Starting call...");
    const peer = new RTCPeerConnection();

    // Audio setup
    const localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    localStream.getTracks().forEach(track => peer.addTrack(track, localStream));

    // Show your local mic is working
    const audioEl = document.createElement("audio");
    audioEl.srcObject = localStream;
    audioEl.autoplay = true;
    audioEl.muted = true; // Avoid feedback
    document.body.appendChild(audioEl);

    // ICE candidates
    peer.onicecandidate = async (event) => {
      if (event.candidate) {
        console.log("📤 Sending ICE candidate");
        await supabase.from("signals").insert([{ type: "candidate", data: event.candidate }]);
      }
    };

    // Create offer
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    console.log("📤 Sending offer...");
    await supabase.from("signals").insert([{ type: "offer", data: offer }]);

    // Listen for answer or candidates
    supabase
      .channel("caller-channel")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "signals" },
        async (payload) => {
          if (payload.new.type === "answer") {
            console.log("📥 Received answer");
            await peer.setRemoteDescription(new RTCSessionDescription(payload.new.data));
            setInCall(true);
            alert("Connected! You can talk now.");
          }
          if (payload.new.type === "candidate") {
            console.log("📥 Received ICE candidate");
            try {
              await peer.addIceCandidate(payload.new.data);
            } catch (err) {
              console.error("Failed to add ICE candidate:", err);
            }
          }
        }
      )
      .subscribe();
  };

  return (
    <div style={{ textAlign: "center", marginTop: "50px" }}>
      <h2>User Call Page</h2>
      <button onClick={startCall} disabled={inCall}>
        {inCall ? "In Call" : "Call Admin"}
      </button>
    </div>
  );
}
