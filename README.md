# ConnectLive – Real-Time Communication App

A student project demonstrating multi-user video/audio calls, screen sharing, file sharing, a collaborative whiteboard, authentication, and real-time signaling.

## Features
- User registration and login with bcrypt password hashing and JWT authentication.
- Multi-user peer-to-peer audio/video using WebRTC.
- Socket.io signaling for room membership, SDP offers/answers, and ICE candidates.
- Screen sharing using the browser Screen Capture API.
- Authenticated file upload/download (10 MB limit).
- Shared drawing whiteboard using Socket.io events.
- Responsive interface.

## Requirements
- Node.js 18 or later
- npm
- A modern browser (Chrome, Edge, or Firefox recommended)

## Setup
1. Extract the project ZIP and open the folder in a terminal.
2. Install packages:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env`.
4. Set a long, random `JWT_SECRET` value in `.env`.
5. Start the server:
   ```bash
   npm start
   ```
6. Open `http://localhost:3000` in your browser.
7. Create accounts in two browser windows/devices, enter the same room name, and join.

## Testing checklist
- Register two different users and log in.
- Join the same room from two browser windows.
- Allow camera and microphone access and test the call.
- Toggle camera and microphone.
- Start screen sharing and stop it using the browser's sharing control.
- Upload a small file and download it from the file list.
- Draw on the whiteboard in one window and confirm the drawing appears in the other.
- Leave the room and confirm the participant count updates.

## Project structure
```text
connectlive/
├── public/
│   ├── index.html
│   ├── style.css
│   └── app.js
├── data/             # created automatically; user records
├── uploads/          # created automatically; uploaded files
├── .env.example
├── .gitignore
├── package.json
├── server.js
└── README.md
```

## Architecture
- Express serves the frontend and REST endpoints.
- JWT protects API routes and Socket.io connections.
- Socket.io exchanges WebRTC signaling messages and synchronizes whiteboard/file events.
- WebRTC sends audio/video directly between participants (mesh topology).
- Multer handles file uploads; bcrypt hashes account passwords.

## Security and deployment notes
This is an educational starter project, not a production-ready conferencing service. Use HTTPS in deployment; browsers generally require a secure context for camera, microphone, and screen capture. For users on different networks, configure a TURN server; the included public STUN server alone may not establish every connection. Mesh WebRTC uses more bandwidth as participant count grows.
Before production, add persistent database storage, rate limiting, CSRF/origin protections as appropriate, stronger upload content validation and malware scanning, room authorization, upload ownership/room access checks, retention controls, and operational monitoring. The demo uses local JSON storage and local disk uploads. Whiteboard drawing is synchronized live but not persisted for late joiners.
