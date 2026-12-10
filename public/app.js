const $ = id => document.getElementById(id);
let token = localStorage.getItem("connectlive_token");
let username = localStorage.getItem("connectlive_username");
let socket = null, localStream = null, currentRoom = "";
const peers = new Map();
const remoteNames = new Map();
const iceServers = [{ urls: "stun:stun.l.google.com:19302" }];

function message(text, target = "appMessage") { $(target).textContent = text || ""; }
function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(path, { ...options, headers });
}
function showWorkspace() {
  $("authPanel").classList.toggle("hidden", !!token);
  $("workspace").classList.toggle("hidden", !token);
  $("accountArea").textContent = token ? `Signed in as ${username}` : "Not signed in";
}
showWorkspace();

$("authForm").addEventListener("click", async event => {
  const mode = event.target.dataset.mode;
  if (!mode) return;
  event.preventDefault();
  const name = $("username").value.trim(), password = $("password").value;
  try {
    const response = await fetch(`/api/${mode}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: name, password })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    token = data.token; username = data.username;
    localStorage.setItem("connectlive_token", token);
    localStorage.setItem("connectlive_username", username);
    showWorkspace(); connectSocket(); message("");
  } catch (err) { message(err.message, "authMessage"); }
});

function connectSocket() {
  if (socket) socket.disconnect();
  socket = io({ auth: { token } });
  socket.on("connect_error", err => message(err.message));
  socket.on("app-error", message);
  socket.on("room-users", users => {
    users.forEach(user => makePeer(user.socketId, user.username, true));
    updateCount(users.length + 1);
  });
  socket.on("user-joined", user => {
    remoteNames.set(user.socketId, user.username);
    updateCount(peers.size + 1);
    message(`${user.username} joined the room.`);
  });
  socket.on("offer", async ({ from, offer, username: remoteUser }) => {
    remoteNames.set(from, remoteUser);
    const pc = makePeer(from, remoteUser, false);
    await pc.setRemoteDescription(offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit("answer", { to: from, answer: pc.localDescription });
  });
  socket.on("answer", async ({ from, answer }) => {
    const pc = peers.get(from);
    if (pc && pc.signalingState !== "stable") await pc.setRemoteDescription(answer);
  });
  socket.on("ice-candidate", async ({ from, candidate }) => {
    const pc = peers.get(from);
    if (pc && candidate) { try { await pc.addIceCandidate(candidate); } catch (e) { console.warn(e); } }
  });
  socket.on("user-left", id => {
    peers.get(id)?.close(); peers.delete(id); remoteNames.delete(id);
    $(`tile-${CSS.escape(id)}`)?.remove(); updateCount(peers.size + (localStream ? 1 : 0));
  });
  socket.on("whiteboard-draw", drawLine);
  socket.on("whiteboard-clear", clearCanvas);
  socket.on("file-shared", addFileLink);
}
if (token) connectSocket();

function updateCount(count) { $("participantCount").textContent = `${count} participant${count === 1 ? "" : "s"}`; }
function addVideoTile(id, name, stream, muted = false) {
  let tile = document.getElementById(`tile-${CSS.escape(id)}`);
  if (!tile) {
    tile = document.createElement("div"); tile.className = "video-tile"; tile.id = `tile-${id}`;
    const video = document.createElement("video"); video.autoplay = true; video.playsInline = true; video.muted = muted;
    const label = document.createElement("span"); label.className = "video-name"; label.textContent = name;
    tile.append(video, label); $("videos").querySelector(".empty-state")?.remove(); $("videos").append(tile);
  }
  tile.querySelector("video").srcObject = stream;
}
function makePeer(id, name, initiator) {
  if (peers.has(id)) return peers.get(id);
  const pc = new RTCPeerConnection({ iceServers });
  peers.set(id, pc); remoteNames.set(id, name || "Participant");
  if (localStream) localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
  pc.ontrack = event => addVideoTile(id, remoteNames.get(id) || "Participant", event.streams[0]);
  pc.onicecandidate = event => {
    if (event.candidate) socket.emit("ice-candidate", { to: id, candidate: event.candidate });
  };
  pc.onconnectionstatechange = () => {
    if (["failed", "closed"].includes(pc.connectionState)) {
      pc.close(); peers.delete(id); document.getElementById(`tile-${CSS.escape(id)}`)?.remove();
    }
  };
  if (initiator) {
    pc.createOffer().then(offer => pc.setLocalDescription(offer))
      .then(() => socket.emit("offer", { to: id, offer: pc.localDescription }))
      .catch(err => message(`Call setup error: ${err.message}`));
  }
  return pc;
}

$("joinBtn").onclick = async () => {
  if (!socket?.connected) return message("Please wait for the secure connection.");
  currentRoom = $("roomName").value.trim();
  if (!currentRoom) return message("Enter a room name.");
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    addVideoTile("local", `${username} (You)`, localStream, true);
    socket.emit("join-room", currentRoom);
    $("roomStatus").textContent = `Connected to room: ${currentRoom}`;
    ["leaveBtn", "cameraBtn", "micBtn", "screenBtn", "uploadBtn", "clearBoardBtn"].forEach(id => $(id).disabled = false);
    $("joinBtn").disabled = true; updateCount(peers.size + 1); message("");
  } catch (err) { message(`Camera/microphone permission needed: ${err.message}`); }
};
$("leaveBtn").onclick = leaveRoom;
function leaveRoom() {
  peers.forEach(pc => pc.close()); peers.clear(); remoteNames.clear();
  if (localStream) localStream.getTracks().forEach(t => t.stop());
  localStream = null;
  if (socket) socket.disconnect();
  $("videos").innerHTML = '<div class="empty-state">Your video call will appear here.</div>';
  $("roomStatus").textContent = "You left the room.";
  ["leaveBtn", "cameraBtn", "micBtn", "screenBtn", "uploadBtn", "clearBoardBtn"].forEach(id => $(id).disabled = true);
  $("joinBtn").disabled = false; updateCount(0);
  if (token) connectSocket();
}
$("cameraBtn").onclick = () => {
  const track = localStream?.getVideoTracks()[0]; if (!track) return;
  track.enabled = !track.enabled; $("cameraBtn").textContent = track.enabled ? "Camera on" : "Camera off";
};
$("micBtn").onclick = () => {
  const track = localStream?.getAudioTracks()[0]; if (!track) return;
  track.enabled = !track.enabled; $("micBtn").textContent = track.enabled ? "Mute mic" : "Unmute mic";
};
$("screenBtn").onclick = async () => {
  try {
    const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const screenTrack = screen.getVideoTracks()[0];
    for (const pc of peers.values()) {
      const sender = pc.getSenders().find(s => s.track?.kind === "video");
      if (sender) await sender.replaceTrack(screenTrack);
    }
    $("videos").querySelector("#tile-local video").srcObject = screen;
    screenTrack.onended = async () => {
      const cameraTrack = localStream?.getVideoTracks()[0];
      if (cameraTrack) {
        for (const pc of peers.values()) {
          const sender = pc.getSenders().find(s => s.track?.kind === "video");
          if (sender) await sender.replaceTrack(cameraTrack);
        }
        $("videos").querySelector("#tile-local video").srcObject = localStream;
      }
    };
  } catch (err) { message(`Screen sharing unavailable: ${err.message}`); }
};
$("copyRoomBtn").onclick = async () => {
  if (!$("roomName").value.trim()) return message("Enter a room name first.");
  try { await navigator.clipboard.writeText($("roomName").value.trim()); message("Room name copied."); }
  catch { message("Clipboard permission was not available."); }
};

$("fileForm").onsubmit = async event => {
  event.preventDefault();
  const file = $("fileInput").files[0]; if (!file) return message("Choose a file first.");
  const form = new FormData(); form.append("file", file);
  try {
    const response = await api("/api/files", { method: "POST", body: form });
    const data = await response.json(); if (!response.ok) throw new Error(data.error);
    addFileLink({ ...data, by: username });
    socket.emit("file-shared", data); $("fileInput").value = ""; message("File uploaded.");
  } catch (err) { message(err.message); }
};
function addFileLink(file) {
  const li = document.createElement("li"), link = document.createElement("a"), by = document.createElement("span");
  link.href = "#"; link.textContent = file.name; link.onclick = async e => {
    e.preventDefault();
    const response = await api(`/api/files/${encodeURIComponent(file.id)}`);
    if (!response.ok) return message("Could not download this file.");
    const blob = await response.blob(), url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = file.name; a.click();
    URL.revokeObjectURL(url);
  };
  by.textContent = `Shared by ${file.by || "a participant"}`; li.append(link, by); $("fileList").prepend(li);
}

// Shared whiteboard: normalized coordinates keep drawing responsive.
const canvas = $("whiteboard"), ctx = canvas.getContext("2d");
let drawing = false, lastPoint = null;
function pointFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
}
function drawLine(data) {
  ctx.strokeStyle = data.color || "#5146df"; ctx.lineWidth = 2.5; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(data.x1 * canvas.width, data.y1 * canvas.height);
  ctx.lineTo(data.x2 * canvas.width, data.y2 * canvas.height); ctx.stroke();
}
canvas.addEventListener("pointerdown", e => { if (!currentRoom) return; drawing = true; lastPoint = pointFromEvent(e); });
canvas.addEventListener("pointermove", e => {
  if (!drawing || !lastPoint) return;
  const p = pointFromEvent(e), data = { x1: lastPoint.x, y1: lastPoint.y, x2: p.x, y2: p.y, color: "#5146df" };
  drawLine(data); socket.emit("whiteboard-draw", data); lastPoint = p;
});
window.addEventListener("pointerup", () => { drawing = false; lastPoint = null; });
function clearCanvas() { ctx.clearRect(0, 0, canvas.width, canvas.height); }
$("clearBoardBtn").onclick = () => { clearCanvas(); socket.emit("whiteboard-clear"); };
