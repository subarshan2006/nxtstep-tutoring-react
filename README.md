# NxtStep Tutoring — React + Vite

Portable React conversion of the redesigned NxtStep Tutoring website. The original visual design, logo, hero image, embedded LinkedIn post, enquiry form, tutor report, admin report tables and CSV export are retained. The separately hosted ChatGPT Site is not modified by this export.

## Run in VS Code

Install Node.js 22.13+ (Node 24 LTS recommended). Open this folder in VS Code and run:

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. The dev server includes the API and automatically creates a local SQLite database in `data/nxtstep.sqlite`. No separate terminal or database installation is necessary.

## Features and routes

- `/`: marketing homepage, actual LinkedIn embed, responsive design, public enquiry form.
- `/privacy-policy` and `/terms-and-conditions`: public legal pages for OAuth and website usage.
- `/session-report`: authorized staff reporting form (Google OAuth login).
- `/session-admin`: private monthly reports, tutor/student filters, CSV export.
- `/enquiry-admin`: private enquiries dashboard.
- `/classrooms`: admin Google Classroom Connect & student synchronization dashboard.
- `src/components/Home.jsx`: React homepage design and form.
- `src/components/Legal.jsx` and `src/legalContent.js`: Privacy Policy and Terms & Conditions pages.
- `src/components/Staff.jsx`: React Google OAuth login, report forms and admin dashboards.
- `src/components/ClassroomConnect.jsx`: Google Classroom connection, sync, pagination, and student mapping UI.
- `src/styles.css` and `src/staff.css`: responsive styles.
- `public/assets`: logo and student image.
- `server/api.mjs`: portable Node API using built-in SQLite and Google OAuth authentication.
- `server/classroom.mjs`: Google Classroom OAuth offline-access flow, encrypted token storage, sync, and student mapping APIs.
- `server/index.mjs`: production web server.

## Configure Google OAuth & Google Classroom

1. In Google Cloud Console, enable **Google Classroom API** for your project.
2. Under **OAuth consent screen / Google Auth Platform -> Branding**, configure:
   - Homepage: `https://www.nxtsteptutoring.com/`
   - Privacy Policy: `https://www.nxtsteptutoring.com/privacy-policy`
   - Terms of Service: `https://www.nxtsteptutoring.com/terms-and-conditions`
3. Under **Clients -> Authorized redirect URIs**, add both login and Classroom Connect callbacks:
   - Local dev: `http://localhost:5173/api/auth/google/callback` and `http://localhost:5173/api/classroom/callback`
   - Local production preview (`npm start`): `http://localhost:3000/api/auth/google/callback` and `http://localhost:3000/api/classroom/callback`
   - Production: `https://www.nxtsteptutoring.com/api/auth/google/callback` and `https://www.nxtsteptutoring.com/api/classroom/callback`
4. Copy `.env.example` to `.env` and set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, a strong `SESSION_SECRET`, `ADMIN_EMAIL` (default `kavitha.nextsteptutoring@gmail.com`), and optional `TUTOR_EMAILS` (comma-separated).
5. Website login uses minimal `openid email profile` scopes. Connecting Google Classroom on `/classrooms` uses a separate offline-access OAuth flow requesting read-only Classroom scopes (`classroom.courses.readonly`, `classroom.rosters.readonly`, `classroom.profile.emails`, `classroom.courseworkmaterials.readonly`, `classroom.coursework.students.readonly`) and stores AES-256-GCM encrypted tokens in SQLite (`oauth_connections`, `classrooms`, `classroom_students`, `audit_logs`).

## Email notifications

Set RESEND_API_KEY and RESEND_FROM_EMAIL (a verified Resend sender) in the host's private environment settings. The recipient is kavitha.nextsteptutoring@gmail.com. Without these settings, submissions are still saved locally and shown with "Email not configured". Never put the secret in React or a VITE_ environment variable.

## GitHub

Create an empty **private** repository named `nxtstep-tutoring`. From this folder:

```sh
git init
git add .
git commit -m "Initial NxtStep Tutoring React website"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/nxtstep-tutoring.git
git push -u origin main
```

Replace YOUR_USERNAME. The .gitignore excludes local database files, .env secrets, node_modules, and generated build output. Existing ChatGPT Site records are not included in this export.

## Deploy the full website

Use a Node.js web service with HTTPS (not static GitHub Pages).

- Build command: `npm ci && npm run build`
- Start command: `npm start`
- Node version: 22.13 or newer.
- Port: host-provided PORT.
- Configure the environment variables privately.
- Configure DATA_PATH to a file on a persistent disk; without persistent storage, submissions can be lost on restart/redeployment. Back up the database and use a single instance.
- Verify a test enquiry and staff-only access before connecting your custom domain.
- Connect www.nxtsteptutoring.com to the chosen hosting provider using its own DNS records. If using this independent hosting, do not use a previously supplied ChatGPT Sites DNS target.

Static hosting can display the Vite frontend but cannot process forms or authorize staff. Deploy this Node service for the full application. LinkedIn embedding depends on LinkedIn, and does not automatically retrieve future posts.

## Local build checks

```sh
npm run build
npm start
```

Open http://localhost:3000. Test the admin roles using test-only credentials and a separate DATA_PATH. Do not include personal student data or database files in GitHub.
