require("dotenv").config();
const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET;
if (!SECRET) {
  console.error("Missing JWT_SECRET. Copy .env.example to .env and set a secret.");
  process.exit(1);
}

const DATA_DIR = path.join(__dirname, "data");
const UPLOAD_DIR = path.join(__dirname, "uploads");
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const USERS_FILE = path.join(DATA_DIR, "users.json");
if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, "[]");

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

function readUsers() {
  return JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
}
function writeUsers(users) {
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}
function createToken(user) {
  return jwt.sign({ id: user.id, username: user.username }, SECRET, { expiresIn: "8h" });
}
function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  try {
    req.user = jwt.verify(token, SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Please log in again." });
  }
}

app.post("/api/register", async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username))
    return res.status(400).json({ error: "Username must be 3–20 letters, numbers or underscores." });
  if (password.length < 8)
    return res.status(400).json({ error: "Password must be at least 8 characters." });
  const users = readUsers();
  if (users.some(u => u.username.toLowerCase() === username.toLowerCase()))
    return res.status(409).json({ error: "Username already exists." });
  const user = {
    id: crypto.randomUUID(),
    username,
    passwordHash: await bcrypt.hash(password, 12)
  };
  users.push(user);
  writeUsers(users);
  res.status(201).json({ token: createToken(user), username: user.username });
});

app.post("/api/login", async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  const user = readUsers().find(u => u.username.toLowerCase() === username.toLowerCase());
  if (!user || !(await bcrypt.compare(password, user.passwordHash)))
    return res.status(401).json({ error: "Invalid username or password." });
  res.json({ token: createToken(user), username: user.username });
});

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).slice(0, 12))
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    // Block HTML and executable file types for this demonstration app.
    const ext = path.extname(file.originalname).toLowerCase();
    if ([".html", ".htm", ".js", ".exe", ".bat", ".cmd", ".sh"].includes(ext))
      return cb(new Error("This file type is not allowed."));
    cb(null, true);
  }
});

app.post("/api/files", auth, (req, res) => {
  upload.single("file")(req, res, err => {
    if (err) return res.status(400).json({ error: err.message || "Upload failed." });
    if (!req.file) return res.status(400).json({ error: "Choose a file first." });
    res.status(201).json({
      id: path.basename(req.file.filename),
      name: path.basename(req.file.originalname),
      size: req.file.size
    });
  });
});

app.get("/api/files/:id", auth, (req, res) => {
  const id = path.basename(req.params.id);
  const fullPath = path.join(UPLOAD_DIR, id);
  if (!fs.existsSync(fullPath)) return res.status(404).json({ error: "File not found." });
  res.download(fullPath, "shared-file");
});

io.use((socket, next) => {
  try {
    socket.user = jwt.verify(socket.handshake.auth.token, SECRET);
    next();
  } catch {
    next(new Error("Authentication required"));
  }
});

io.on("connection", socket => {
  socket.on("join-room", roomInput => {
    const room = String(roomInput || "").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
    if (!room) return socket.emit("app-error", "Enter a valid room name.");
    const existing = Array.from(io.sockets.adapter.rooms.get(room) || []);
    socket.join(room);
    socket.data.room = room;
    socket.emit("room-users", existing.map(id => ({
      socketId: id,
      username: io.sockets.sockets.get(id)?.user?.username || "Guest"
    })));
    socket.to(room).emit("user-joined", {
      socketId: socket.id,
      username: socket.user.username
    });
  });

  socket.on("offer", ({ to, offer }) => {
    if (to && offer) io.to(to).emit("offer", { from: socket.id, offer, username: socket.user.username });
  });
  socket.on("answer", ({ to, answer }) => {
    if (to && answer) io.to(to).emit("answer", { from: socket.id, answer });
  });
  socket.on("ice-candidate", ({ to, candidate }) => {
    if (to && candidate) io.to(to).emit("ice-candidate", { from: socket.id, candidate });
  });
  socket.on("whiteboard-draw", payload => {
    if (socket.data.room) socket.to(socket.data.room).emit("whiteboard-draw", payload);
  });
  socket.on("whiteboard-clear", () => {
    if (socket.data.room) socket.to(socket.data.room).emit("whiteboard-clear");
  });
  socket.on("file-shared", file => {
    if (socket.data.room && file && file.id && file.name) {
      socket.to(socket.data.room).emit("file-shared", {
        id: path.basename(file.id), name: path.basename(file.name), by: socket.user.username
      });
    }
  });
  socket.on("disconnect", () => {
    if (socket.data.room) socket.to(socket.data.room).emit("user-left", socket.id);
  });
});

server.listen(PORT, () => console.log(`ConnectLive running at http://localhost:${PORT}`));
