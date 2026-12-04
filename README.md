# Watch Party

Watch Party is a web application for watching videos together remotely. This
repository starts with the authentication foundation only; Module 1 product
features are not implemented yet.

## Technology

This project follows the JavaScript PERN approach used in
[bored-games](https://github.com/DiamondHo314/bored-games):

- **P**ostgreSQL — relational database
- **E**xpress.js — Node.js API
- **R**eact — UI, served with Vite
- **N**ode.js — JavaScript runtime
- **Database access:** `pg` with parameterized SQL, as in the reference project
- **Authentication:** Passport Local, `express-session`, PostgreSQL session
  storage, and `bcryptjs`
- **Styling:** Tailwind CSS

The assignment also lists TypeScript, Next.js, Prisma, Vercel, and Socket.IO.
Per the project's explicit stack decision, this starter uses JavaScript,
Vite/React, and `pg` rather than TypeScript, Next.js, or Prisma. Socket.IO and
real-time features are deferred until the room features are started. See
[AGENTS.md](./AGENTS.md) for the full technology rationale, current scope,
routes, and contributor handoff.

## Run locally

Requirements: Node.js 20.19+ and PostgreSQL.

1. Copy `backend/.env.example` to `backend/.env` and set the PostgreSQL
   connection values and a strong `SESSION_SECRET`.
2. From the repository root, install dependencies and create the database table:

   ```sh
   npm install
   npm run db:populate
   ```

3. Start the frontend and API:

   ```sh
   npm run dev
   ```

   Frontend: <http://localhost:5173>
   API: <http://localhost:8080>

Register at `/register`, then sign in at `/login`. Successful authentication
leads to the protected `/dashboard`.
