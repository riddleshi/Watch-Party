# Watch Party — contributor and Copilot handoff

## Project intent

Create a web application for synchronized watch parties with friends. The
assignment describes three feature modules. This repository contains the
account/authentication foundation, room creation, a watch-room player, live room
presence, synchronized YouTube playback, and room chat.

## Stack decision

Use the same JavaScript/PERN architecture as the project owner's
[`bored-games`](https://github.com/DiamondHo314/bored-games) repository. The
assignment's proposed technology list is noted below, but the explicit project
decision is to use the previous project's tools and patterns.

| Area | Chosen technology | Use |
| --- | --- | --- |
| Language | JavaScript | Keep frontend and backend in JavaScript, as in `bored-games`; do not introduce TypeScript without permission. |
| Frontend | React + Vite + React Router | Client-side UI and routes; same setup as the reference frontend. |
| Styling | Tailwind CSS | Utility styling; reference project currently uses Tailwind's Vite plugin. |
| API | Node.js + Express | REST API, same backend model as `bored-games`. |
| Database | PostgreSQL + `pg` | Use the `pg` pool and parameterized SQL like the reference project. |
| Authentication | Passport Local + `express-session` + `bcryptjs` | Passport local email/password authentication and server-side session cookies. |
| Session storage | `express-session` default store | Matches the reference project. Sessions are held in memory and disappear when the API restarts; replace this only after the owner approves a different session-store technology. |
| Real-time room events | Socket.IO | Live room presence, playlist, control-lock, and playback messages. Run one API instance unless a shared adapter is added. |
| Later peer-to-peer work | Browser WebRTC | Voice/local media transport; Socket.IO may be used for signaling but should not relay large media files. |
| Deployment | Render | Run the Express/Socket.IO API as a long-lived web service, not a serverless function. |

### Assignment list versus project decision

The assignment proposes JavaScript and TypeScript, Next.js (React), Express,
Tailwind CSS, PostgreSQL, Prisma, Vercel, and Socket.IO. The project owner
explicitly chose PERN exactly as in `bored-games`; therefore this skeleton uses
JavaScript, Vite/React, Express, PostgreSQL through `pg`, and Tailwind, with no
Prisma, TypeScript, or Next.js. If the team later wants to change this decision,
ask the project owner before replacing the stack.

## Requirements, organized by module

### Common workflows

- Register with username, email, and password.
- Log in to reach an account dashboard.
- Search for other users and manage friend requests from the Friends dashboard.
- Later: dashboard can expose room history and favorite media.
- Admin sign-in/control panel is a separate role/feature and is not part of this
  initial authentication skeleton.

### Module 1 — current status

1. **Partial:** authentication dashboard exists; profile editing, avatar cropping,
   password changes, and session management are not implemented.
2. **In progress:** public/private room creation, password hashes, source choice,
   and share URLs exist. The backend now supports safe room previews, password
   checking, participant tokens, active-member tracking, and an authorized
   lobby response. The frontend join page, password prompt, lobby, and room
   error states are implemented.
3. **Initial real-time slice implemented:** custom YouTube controls,
   host-authorized playlist and lock controls, synchronized play/pause/seek,
   drift correction above 1.5 seconds, manual re-sync, live participant list,
   join/leave notifications, connection status, and invite-link copying.
   Participant presence is tracked in server memory and mirrored in the
   `room_participants` table; active presence clears when the API restarts.
   Multiple API instances need a shared Socket.IO adapter. The room sidebar
   also has real-time chat: the latest 100 messages are held in memory and sent
   to new and reconnecting room participants. Bathroom-break requests require
   approval from every other connected participant; active breaks are in-memory
   and can be ended by the requester.
4. **Partial:** YouTube links can be added and embedded in the player. Other
   video sources, source preview, and broader embed diagnostics are not
   implemented.

### Module 2 — in progress

Join-by-link, private room admission, participant tokens, and authorized lobby
data are implemented. The frontend uses `/roomPreview/:roomCode`, `/joinRoom`,
and `/lobby/:roomCode`; database-backed behavior still needs local manual testing.

Watch history/re-hosting, reactions, and scheduled parties remain out of scope.
Chat is ephemeral Socket.IO text messaging, not persisted in PostgreSQL; its
history clears when the last room participant leaves or the API restarts.

### Module 3 — out of current scope

Player layouts and host controls, host reassignment/reconnection, invitations by
email, synchronized playback, live participant panel, WebRTC local-file sharing,
and room diagnostics.

## Implemented authentication foundation

- Registration with a username, email, and password.
- Login by email and password.
- Logout and a session-check endpoint.
- Minimal authenticated dashboard.
- PostgreSQL `player` table, following the reference project's naming pattern.
- Bcrypt password hashing; no plaintext password storage.
- Passport serializes only the user ID into the session.
- HttpOnly, SameSite=Lax session cookie with Secure enabled in production.
- Validation and generic invalid-credentials response; credentials are not
  written to logs.

The session lifetime is seven days. As in the reference project, Express's
default in-memory session store is used; sessions disappear when the API process
restarts. Do not return password hashes or session contents from API routes.

## Repository map

- `frontend/src/` — Vite/React application.
- `frontend/src/pages/` — landing, login, register, and dashboard route screens.
- `frontend/src/pages/RoomPlayerPage.jsx` — watch-room player, Socket.IO client,
  live participant list, synchronized YouTube playback, drift correction,
  invite sharing, real-time chat, and panel collapse/fullscreen controls.
- `frontend/src/utils/youtube.js` — YouTube video URL parsing and validation.
- `frontend/src/components/` — shared auth form.
- `frontend/src/api.js` — credentialed API helper.
- `backend/app.js` — Express middleware and route mounting.
- `backend/server.js` — API process startup and database readiness check.
- `backend/realtime/roomRealtime.js` — Socket.IO room authorization, presence,
  chat, playlist, playback state, and sync event broadcasts.
- `backend/config/passport.js` — Passport Local strategy and session serialization.
- `backend/controllers/authController.js` — register, login, logout, session check.
- `backend/controllers/socialController.js` — authenticated user search, friend
  requests, and friend-list responses.
- `backend/controllers/roomController.js` — compatibility export facade used by
  `routes/roomRouter.js`; implementations are grouped under
  `backend/controllers/room/`.
- `backend/controllers/room/accessController.js` — room creation, safe invite
  preview, room details, and guest admission.
- `backend/controllers/room/lobbyController.js` — host/guest lobby authorization,
  participant snapshots, and admission-lock changes.
- `backend/controllers/room/lifecycleController.js` — end-room validation,
  optional memory snapshot preparation, and post-commit socket notification.
- `backend/controllers/room/memoryController.js` and `memoryHelpers.js` — saved
  memories, comments, movie lookup, media authorization, and YouTube history shaping.
- `backend/controllers/room/helpers.js` — shared room validation, credential,
  response-shaping, and error helpers imported by the controller modules.
- `backend/routes/authRouter.js` — authentication endpoints.
- `backend/routes/roomRouter.js` — room HTTP endpoints and the room-controller
  facade they call.
- `backend/db/pool.js` — PostgreSQL connection pool, using `DB_HOST`, `DB_USER`,
  `DB_NAME`, `DB_PASSWORD`, and `DB_PORT`.
- `backend/db/queries.js` — compatibility facade that re-exports the domain
  query modules, preserving existing imports and the shared mutable export object
  used by tests.
- `backend/db/playerQueries.js`, `roomLifecycleQueries.js`,
  `roomParticipantQueries.js`, `memoryQueries.js`, and `socialQueries.js` —
  parameterized SQL grouped by player, room lifecycle, participant, memory, and
  social domains. Each module uses the shared pool from `pool.js`.
- `backend/db/populatedb.js` — initial `player` table creation, following the
  reference project's `Client`/SQL-constant pattern.
- `backend/realtime/roomRealtime.js` — compatibility entry point that resolves
  query dependencies, installs Socket.IO authorization, and preserves the public
  `initialPlaybackState` and `parseYouTubeVideoId` exports.
- `backend/realtime/room/authorization.js` — validates handshake credentials and
  attaches trusted identity to the socket.
- `backend/realtime/room/connection.js` — initializes participant presence and
  sends the first room snapshot.
- `backend/realtime/room/playbackState.js` and `playbackHandlers.js` — sanitize
  stored playlist/playback state and handle ordered playback/control events.
- `backend/realtime/room/presenceHandlers.js`, `chatHandlers.js`, and
  `bathroomHandlers.js` — handle reconnect grace, ephemeral chat, and unanimous
  bathroom-break voting.
- `backend/realtime/room/state.js` — process-local presence/chat/bathroom maps,
  event-state helpers, and per-room mutation queues.

## Backend request and event flow

- HTTP room calls enter `backend/routes/roomRouter.js`, which invokes the stable
  `backend/controllers/roomController.js` facade. That facade re-exports the
  focused endpoint modules under `backend/controllers/room/`.
- Controllers validate and authorize requests, then call `backend/db/queries.js`.
  The facade re-exports domain query functions; those functions use the shared
  `pg` pool and parameterized SQL. Room join/activation and termination checks
  use transactions and room-row locks to preserve capacity and lifecycle rules.
- `backend/server.js` creates the HTTP/Socket.IO server and calls
  `installRoomRealtime` from `backend/realtime/roomRealtime.js`. The auth
  middleware sets trusted socket identity before `connection.js` creates room
  presence and sends `room:joined`.
- Connection setup registers focused event modules. Playback handlers serialize
  writes per room, persist through the query facade, then broadcast updates;
  presence, chat, and bathroom handlers update their bounded in-memory state and
  emit their corresponding events. The frontend room page consumes these events.

## API contract

API base URL is `http://localhost:8080` in development:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness/database connectivity check. |
| `POST` | `/register` | JSON body `{ "username", "email", "password" }`; creates user and logs them in. |
| `POST` | `/login` | JSON body `{ "email", "password" }`; starts an authenticated session. |
| `POST` | `/logout` | Destroys the current session and clears its cookie. |
| `GET` | `/profile` | Returns the signed-in user; returns `401` if unauthenticated. |
| `GET` | `/users/search?q=` | Requires a signed-in user; searches usernames, display names, and emails without returning email addresses. |
| `GET` | `/friends` | Requires a signed-in user; returns their friends and pending incoming/outgoing requests. |
| `POST` | `/friends/request` | Requires a signed-in user and `{ "recipientId" }`; sends a friend request. |
| `POST` | `/friends/request/:requestId/:action` | Requires a signed-in user; accepts or declines an incoming request with `action` set to `accept` or `decline`. |
| `POST` | `/room/:roomCode/terminate` | Requires `X-Room-Host-Token`; ends the room, deactivates participants, and saves a memory snapshot in one transaction. Repeating the request is harmless. |
| `GET` | `/memories` | Lists public room memories newest first; private memories are not included. |
| `GET` | `/room/:roomCode/memory` | Returns a room memory; private rooms require the host token or a participant token. |
| `GET` | `/room/:roomCode/comments` | Lists comments for an existing room memory. |
| `POST` | `/room/:roomCode/comments` | Adds `{ "authorName", "comment" }` to an existing memory; author names are limited to 50 characters and comments to 2,000. |
| `GET` | `/movieSearch?query=` | Searches TMDB and returns up to five movie results; uses `TMDB_READ_ACCESS_TOKEN` from the root `.env`. |
| `PATCH` | `/room/:roomCode/memory/movie` | Requires a room member token and `{ "movieId" }`; looks up the movie through TMDB and saves it to the room memory. |
| `GET` | `/room/:roomCode/preview` | Returns public room details or only private-room access details and participant count; never returns video or participant names. |
| `GET` | `/room/:roomCode/lobby` | Requires `X-Room-Participant-Token` or the host token; returns room playback state and active participants only after authorization. |
| `GET` | `/room/:roomCode` | Returns safe public room details before joining; private rooms require a valid host or joined session. |
| `POST` | `/room/:roomCode/join` | Validates display name, private password, admission lock, capacity, and name uniqueness; returns a participant token. |
| `PATCH` | `/room/:roomCode/admission-lock` | Lets the host block or allow new participants using `X-Room-Host-Token`. |

Frontend routes are `/roomPreview/:roomCode` for invite previews,
`/joinRoom` for invite-code entry or the private-room password prompt, and
`/lobby/:roomCode` for authorized lobby details. `/memory-wall` displays public
room memories and can highlight a specific room with `?room=CODE`. Existing
room-player screens remain at `/room/:roomCode`.

`POST /createRoom` returns a one-time `hostToken`; the frontend keeps this
separate credential in session storage and sends it only to the API/Socket.IO
server. The database stores its bcrypt hash and creates the host's first
participant record in the same transaction. Invite links contain only the room
code. Guests join with `{ "displayName", "password?" }`; the API returns a
random participant token, stores only its bcrypt hash, and accepts it as
`X-Room-Participant-Token` for lobby access. The frontend token-storage wiring
keeps it in session storage scoped to the room code.

The room player is at `/room/:roomCode`. Socket.IO authorizes hosts with the
host token and guests with either their participant token or the existing
server-side room session. Events include
`room:joined`, `participants:update`, `participant:event`, `playback:update`,
`playback:command`, `playlist:change`, `room:controls`, `chat:send`,
`chat:message`, `chat:error`, `bathroom:request`, `bathroom:vote`,
`bathroom:end-break`, `bathroom:state`, and `bathroom:error`. A bathroom break
begins only after all other connected participants approve; only the requester
can end an active break. Send `{ "text": "..." }` with `chat:send`; the server
assigns sender identity from the authenticated socket and broadcasts an ID,
display name, role, text, and timestamp. Messages must contain 1–500 trimmed
characters; each connection is limited to five messages per five seconds. The
latest 100 messages are included in `room:joined` and kept in process memory
only. They are cleared when the final participant leaves or the API restarts.

Playback and playlist state and distinct-video history are stored in the room
row; live participant state is kept in server memory and mirrored to
`room_participants` for active-count checks and authorized lobby responses.
Disconnected participants are retained for 30 seconds to allow reconnection.

Ended rooms return HTTP 410 from join, lobby, and watch-room requests, and new
Socket.IO connections are rejected. Termination emits `room:ended` with a
`redirectTo` path for connected clients and disconnects their sockets. Hosts
choose whether to save a memory before ending; declining ends the room without
inserting a `room_memories` row. When saving, the host selects Movie or YouTube
before termination. YouTube room memories store each distinct video ever added,
including videos removed from the active playlist, in
`room_memories.youtube_videos`. The idempotent database setup adds this JSONB
column and backfills existing memories from saved room history and playlists
when available. Videos removed before history tracking existed cannot be
recovered. The Memory Wall is read-only.

Viewers compare their position with the latest server playback timestamp and
seek when drift exceeds 1.5 seconds. **Jump to host** requests an immediate
state update. Deploy one API instance on Render unless a shared Socket.IO
adapter is configured. The existing default in-memory Express session store
also loses guest sessions when the API restarts.

Frontend requests must set `credentials: "include"` so the browser sends the
session cookie. Keep the frontend origin (`http://localhost:5173`) aligned with
the API's CORS allowlist.

## Local setup

1. Install Node.js and PostgreSQL; create a local database, e.g. `watch_party`.
2. Copy `backend/.env.example` to the repository root as `.env`. Set `DB_HOST`, `DB_USER`,
   `DB_NAME`, `DB_PASSWORD`, `DB_PORT`, and a randomly generated
   `SESSION_SECRET` (at least 32 characters). Never commit `.env` files or real
   credentials.
3. At the repository root run `npm install`, then `npm run db:populate`. The
   idempotent database script creates `room_participants`, adds the room
   admission-lock column, and records hosts for existing rooms.
4. Run both apps with `npm run dev`. Frontend uses port 5173; API uses 8080.
5. `npm run build` builds the Vite frontend and checks backend JavaScript syntax;
   `npm test` runs backend validation/realtime tests and frontend YouTube URL parsing tests.

## Collaboration rules

1. Preserve the JavaScript/Vite/Express/`pg` stack unless the owner approves a
   change. Do not introduce TypeScript, Next.js, Prisma, or a new framework
   without asking.
2. Use parameterized SQL for every database operation, adding query helpers to
   `backend/db/queries.js`. Keep table definitions in the SQL constant in
   `backend/db/populatedb.js`, following the reference project's pattern.
3. Use the existing Passport session for protected API work. Do not add a
   parallel JWT/session implementation.
4. Agree on shared table shapes and API payloads before parallel feature work.
   Keep feature changes focused and update this handoff when decisions/routes
   change.
5. Continue Module 1 in small coordinated slices. Basic room setup, invite
   joining, real-time participants, synchronized YouTube playback, friend
   search, and friend requests exist. Friend room push invitations, favorites,
   and other video sources are still absent.
6. Render is the selected host for the persistent Express/Socket.IO API. Do not
   scale horizontally until a shared Socket.IO adapter is configured.
7. Keep credentials and session secrets out of logs, responses, and source
   control.
