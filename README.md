# Watch Party

Watch Party is a web application for watching videos together remotely. The
current starter includes authentication, room creation, and an initial
YouTube-based watch-room player with Socket.IO participant presence and
synchronized playback and real-time room chat.

## Technology

This project follows the JavaScript PERN approach used in
[bored-games](https://github.com/DiamondHo314/bored-games):

- **P**ostgreSQL — relational database
- **E**xpress.js — Node.js API
- **R**eact — UI, served with Vite
- **N**ode.js — JavaScript runtime
- **Database access:** `pg` with parameterized SQL, as in the reference project
- **Authentication:** Passport Local, `express-session`, and `bcryptjs`
- **Real-time:** Socket.IO for room presence, playback, and chat events
- **Styling:** Tailwind CSS

The assignment also lists TypeScript, Next.js, Prisma, and Vercel.
Per the project's explicit stack decision, this starter uses JavaScript,
Vite/React, and `pg` rather than TypeScript, Next.js, or Prisma. Deploy the API
as a long-running Render web service, not a serverless function. Live
participant state is in memory, so run one API instance unless a shared
Socket.IO adapter is added. See
[AGENTS.md](./AGENTS.md) for the full technology rationale, current scope,
routes, and contributor handoff.

## Run locally

Requirements: Node.js 20.19+ and PostgreSQL.

1. Create a PostgreSQL role and database if you do not already have them. For
   example, in `psql`:

   ```sql
   CREATE ROLE watch_party_user WITH LOGIN PASSWORD 'replace_with_a_local_password';
   CREATE DATABASE watch_party OWNER watch_party_user;
   ```

   If you already have a PostgreSQL role, use it instead of creating
   `watch_party_user`.
2. Create a `.env` file in the **repository root** (not in `backend/`) with your
   PostgreSQL connection details:

   ```env
   DB_HOST=localhost
   DB_USER=watch_party_user
   DB_NAME=watch_party
   DB_PASSWORD=replace_with_your_postgres_password
   DB_PORT=5432
   SESSION_SECRET=paste_a_random_secret_here
   WEB_ORIGIN=http://localhost:5173
   TMDB_READ_ACCESS_TOKEN=
   ONESIGNAL_APP_ID=
   ONESIGNAL_REST_API_KEY=
   ```

   Generate a session secret with
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
   Set `DB_USER` and `DB_PASSWORD` to the role and password you use, and never
   commit `.env` or share its contents.
3. Configure the frontend's public settings by copying
   `frontend/.env.example` to `frontend/.env`. Set `VITE_API_URL` if the API is
   not at `http://localhost:8080`, and set `VITE_ONESIGNAL_APP_ID` to the
   OneSignal App ID. In OneSignal, enable Web Push for the deployed site origin.
   The REST API key belongs only in the repository-root `.env`; never put it in
   a `VITE_` variable. Web push requires HTTPS in production (localhost is
   supported for development). Users must enable notifications from
   Dashboard → Friends on each device.
4. From the repository root, install dependencies, then create the database
   table. Either use the root script:

   ```sh
   npm install
   npm run db:populate
   ```

   Or run the database script directly from the backend directory:

   ```sh
   cd backend
   node db/populatedb.js
   cd ..
   ```

   The script reads `.env` from the repository root, creates the `player`,
   `rooms`, and `room_participants` tables, adds missing room columns, and
   creates the social, invitation, history, and memory tables idempotently,
   links signed-in room participants to their accounts, and does not add sample
   users.
5. From the repository root, start the frontend and API:

   ```sh
   npm run dev
   ```

   Frontend: <http://localhost:5173>
   API: <http://localhost:8080>

Register at `/register`, then sign in at `/login`. Successful authentication
leads to the protected `/dashboard`.

## Watch room player

Create a room from the home screen and choose **Enter Room** to open its host
view. Guests use the share link, enter a display name, and enter a password for
private rooms. The room screen includes a **Share invite** button, a live
participant panel with host badge, join time and connection status, join/leave
notifications, a real-time room chat, and a collapsible side panel.

The host can add YouTube URLs, play/pause, seek, lock or allow viewer controls,
change volume, and use fullscreen. Playback commands, playlist edits, and
control-lock changes are broadcast through Socket.IO and playback/playlist
state is stored in PostgreSQL. Viewers see a sync indicator and are
automatically re-synced when drift exceeds 1.5 seconds; **Jump to host** requests
an immediate re-sync. Only YouTube videos are playable.
The host can select **End room** from the room-created page or watch-room
header. The host can choose whether to add a memory before ending: a YouTube
memory lists every distinct video ever added to the room, including videos
removed from the active playlist, with titles when available. Movies can be
selected from TMDB or saved as a title without a poster. Choosing not to add a
memory ends the room without creating a memory record. Connected participants
are redirected after the room-end transaction succeeds.
Run `npm run db:populate` to apply the idempotent memory-list migration. It can
backfill videos still present in existing rooms' saved playlists; videos
removed before history tracking was added cannot be recovered.

The backend also exposes safe room previews at
`GET /room/:roomCode/preview`, join requests at
`POST /room/:roomCode/join`, and token-protected lobby data at
`GET /room/:roomCode/lobby`. Hosts can end a room with
`POST /room/:roomCode/terminate`; this deactivates participants and stores a
room-memory snapshot in one transaction. Public memories are listed at
`GET /memories`; a room's memory is available at `GET /room/:roomCode/memory`,
with private memories restricted to that room's members. Movie search uses the
TMDB read access token configured as `TMDB_READ_ACCESS_TOKEN` in the root
`.env`; keep this token out of source control. Public previews include room details; private
previews include only access details and the active participant count. Room
video details and participant names are returned only after joining. New guest
tokens are bcrypt-hashed in PostgreSQL. The home-page **Join a Watch Party**
button opens `/joinRoom` to accept a room code or invite link. Shared links open
`/roomPreview/:roomCode`; guests continue to `/joinRoom` for a private-room
password prompt or directly to `/lobby/:roomCode` after a successful join.
The global Memory Wall is at `/memory-wall`; `/memory-wall?room=CODE` highlights
that room's memory for its members.

## Friends, push invites, and history

The protected dashboard includes **Friends** and **History**. Friend search
uses `GET /users/search?q=...`; friend requests use `GET /friends`,
`POST /friends/request`, and `POST /friends/request/:requestId/:action`.
`POST /friends/:friendId/room-invite` sends a OneSignal web push to the friend's
external user ID. Invites use a random 24-hour, one-time token stored as a hash;
the token is bound to the invited account and permits that account to enter a
private room without sharing its room password. The invited user must sign in
with that account. The frontend registers the browser subscription with
OneSignal only after the user opts in; the backend REST key is never sent to the
browser.

Personal watch history is available at `GET /history` with optional `query`,
`from`, and `to` filters, and `GET /history/:roomCode` for party details.
Ending a room writes its memory and each signed-in participant's history row
within the same database transaction. History includes the room source, saved
video title when available, participants, and elapsed room duration. Anonymous
participants cannot have a personal account history entry.

The creator receives a separate random host credential. Its bcrypt hash is
stored in the database; the credential itself stays in the creator's browser
session storage and is not included in the invite URL. The server validates
host actions; the UI is not the security boundary. Participant presence is
process-local and clears when the API restarts. The existing Express in-memory
session store also means guest identity sessions are lost on API restart.

After adding real-time columns, run `npm run db:populate` once against the
configured database. It adds `host_token_hash` and `playback_state` to existing
`rooms` tables as needed.
