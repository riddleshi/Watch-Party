# Watch Party

Watch Party is a web application for watching videos together remotely. The
current starter includes authentication, room creation, and an initial
YouTube-based watch-room player. Shared real-time playback and presence are not
implemented yet.

## Technology

This project follows the JavaScript PERN approach used in
[bored-games](https://github.com/DiamondHo314/bored-games):

- **P**ostgreSQL — relational database
- **E**xpress.js — Node.js API
- **R**eact — UI, served with Vite
- **N**ode.js — JavaScript runtime
- **Database access:** `pg` with parameterized SQL, as in the reference project
- **Authentication:** Passport Local, `express-session`, and `bcryptjs`
- **Styling:** Tailwind CSS

The assignment also lists TypeScript, Next.js, Prisma, Vercel, and Socket.IO.
Per the project's explicit stack decision, this starter uses JavaScript,
Vite/React, and `pg` rather than TypeScript, Next.js, or Prisma. Socket.IO and
real-time features are deferred until the room features are started. See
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
   ```

   Generate a session secret with
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
   Set `DB_USER` and `DB_PASSWORD` to the role and password you use, and never
   commit `.env` or share its contents.
3. From the repository root, install dependencies, then create the database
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

   The script reads `.env` from the repository root and creates the `player`
   table; it does not add sample users.
4. From the repository root, start the frontend and API:

   ```sh
   npm run dev
   ```

   Frontend: <http://localhost:5173>
   API: <http://localhost:8080>

Register at `/register`, then sign in at `/login`. Successful authentication
leads to the protected `/dashboard`.

## Watch room player

Create a room from the home screen and choose **Enter Room** to open its host
view. The share link opens as a viewer and prompts for a password for private
rooms. In the room, the host preview can add YouTube video URLs to the playlist,
play/pause, seek, lock or allow viewer controls, change volume, and use
fullscreen. The side panel contains the participant and playlist sections and
can be collapsed.

The **View as** selector is a local UI preview, not host authentication. Playlist
changes, lock state, and playback are currently held in that browser only;
there is no cross-client synchronization or live participant tracking. Only
YouTube video links are playable in this first player slice.
