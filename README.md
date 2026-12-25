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
- `/session-report`: authorized staff reporting form.
- `/session-admin`: private monthly reports, tutor/student filters, CSV export.
- `/enquiry-admin`: private enquiries dashboard.
- `src/components/Home.jsx`: React homepage design and form.
- `src/components/Staff.jsx`: React report forms and data dashboards.
- `src/styles.css` and `src/staff.css`: responsive styles.
- `public/assets`: logo and student image.
- `server/api.mjs`: small portable Node API using built-in SQLite.
- `server/index.mjs`: production web server.

## Configure staff access (optional)

Admin access is deliberately locked until configured. No default production password is included. Copy `.env.example` to `.env`, set `ADMIN_EMAIL` and a unique long `ADMIN_PASSWORD` (at least 12 characters), and optionally specify individual tutor accounts:

```env
TUTOR_ACCOUNTS_JSON='[{"email":"tutor@example.com","password":"choose-a-unique-long-password"}]'
```

A browser HTTP Basic authentication prompt protects the staff pages and APIs; use HTTPS in production. Tutors can submit session reports but cannot read reports or enquiries. This portable access method is separate from the original ChatGPT-hosted authentication. For a production business system with more employees, migrate to a managed identity service with MFA and an admin-managed staff directory. The server has basic request throttling; shared reverse proxies can affect IP-based limits.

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
