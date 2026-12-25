import { useEffect, useState } from "react";
import ClassroomConnect from "./ClassroomConnect";

const BASE = import.meta.env.BASE_URL;
const day = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
};

const sessionColumns = [
  ["date", "Date"],
  ["studentName", "Student Name"],
  ["sessionNo", "Session No"],
  ["subject", "Subject"],
  ["tutorName", "Tutor Name"],
  ["sessionType", "Session Type"],
  ["studentUnderstanding", "Understanding (1–5)"],
  ["studentParticipation", "Participation (1–5)"],
  ["previousHomeworkStatus", "Homework Status"],
  ["tutorRemarks", "Tutor Remarks"],
  ["notificationStatus", "Email status"],
];

const enquiryColumns = [
  ["submittedAt", "Received"],
  ["name", "Parent"],
  ["email", "Email"],
  ["level", "Level"],
  ["curriculum", "Curriculum"],
  ["message", "Message"],
  ["notificationStatus", "Email status"],
];

const AUTH_ERRORS = {
  unauthorized: "Your Google account is not authorized for staff access. Ask the administrator to add your email.",
  unverified_email: "Your Google account email is not verified.",
  cancelled: "Google sign-in was cancelled.",
  not_configured: "Google OAuth is not configured on the server.",
  rate_limited: "Too many sign-in attempts. Please wait a minute and try again.",
  invalid_state: "Your sign-in session expired. Please try again.",
  oauth_failed: "Could not complete Google sign-in. Please try again.",
};

const emailStatus = (s) =>
  ({
    accepted: "Accepted by email service",
    failed: "Email failed",
    not_configured: "Email not configured",
    pending: "Pending",
  })[s] || "—";

async function request(url, options) {
  const res = await fetch(url, { cache: "no-store", ...options });
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error("Staff portal API is unavailable. Start the Node server (npm start or npm run dev) to sign in.");
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.24-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

function LoginScreen({ path, googleEnabled, authError }) {
  const loginHref = `/api/auth/google?next=${encodeURIComponent(path || "/session-report")}`;
  return (
    <div className="login-wrap">
      <div className="staff-card login-card">
        <span className="eyebrow">
          <span className="dot"></span> STAFF &amp; ADMIN ACCESS
        </span>
        <h1>Sign in to NxtStep Portal</h1>
        <p>
          Sign in with your authorized Google account to submit tutor session reports or view administrator dashboards.
        </p>

        {authError ? (
          <div className="staff-status error" role="alert">
            {authError}
          </div>
        ) : null}

        {googleEnabled ? (
          <a className="btn google-btn" href={loginHref}>
            <GoogleIcon />
            <span>Continue with Google</span>
          </a>
        ) : (
          <div className="staff-status error" role="status">
            Google OAuth is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.
          </div>
        )}

        <div className="login-roles">
          <div>
            <strong>Tutors</strong>
            <small>Access the session reporting form.</small>
          </div>
          <div>
            <strong>Administrators</strong>
            <small>Access session reports, CSV exports, and student enquiries.</small>
          </div>
        </div>

        <p className="login-legal">
          By signing in, you agree to our{" "}
          <a href={`${BASE}terms-and-conditions`}>Terms &amp; Conditions</a> and{" "}
          <a href={`${BASE}privacy-policy`}>Privacy Policy</a>.
        </p>
      </div>
    </div>
  );
}

function Rating({ name, title, low, high }) {
  return (
    <fieldset className="rating-field">
      <legend>{title}</legend>
      <div className="rating-options">
        {[1, 2, 3, 4, 5].map((v) => (
          <label className="rating-option" key={v}>
            <input type="radio" name={name} value={v} required />
            <span>{v}</span>
          </label>
        ))}
      </div>
      <div className="rating-labels">
        <span>1 — {low}</span>
        <span>5 — {high}</span>
      </div>
    </fieldset>
  );
}

function SessionReport({ user }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const defaultTutor = user?.name && user.name !== user.email ? user.name : "";

  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setStatus("");
    try {
      await request("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      const name = form.elements.tutorName.value;
      form.reset();
      form.elements.date.value = day();
      form.elements.tutorName.value = name;
      setSuccess(true);
      setStatus("Session report saved successfully.");
    } catch (err) {
      setSuccess(false);
      setStatus(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="staff-head">
        <span className="eyebrow">TUTOR PORTAL</span>
        <h1>Report a session</h1>
        <p>Record each completed tutoring session for monthly payroll and student session tracking.</p>
      </div>
      <div className="staff-grid">
        <form className="staff-form" onSubmit={submit}>
          <h3>Session details</h3>
          <label>
            Date
            <input type="date" name="date" defaultValue={day()} required />
          </label>
          <label>
            Student Name
            <input name="studentName" maxLength={120} required />
          </label>
          <div className="form-row">
            <label>
              Session No
              <input name="sessionNo" type="number" min="1" max="100000" step="1" required />
            </label>
            <label>
              Subject
              <input name="subject" maxLength={100} required />
            </label>
          </div>
          <label>
            Tutor Name
            <input name="tutorName" maxLength={120} defaultValue={defaultTutor} required />
          </label>
          <label>
            Session Type
            <select name="sessionType" required defaultValue="">
              <option value="">Select session type</option>
              <option>Regular</option>
              <option>Demo</option>
            </select>
          </label>
          <div className="progress-heading">
            <h3>Student progress</h3>
            <p>Rate the student's understanding and participation.</p>
          </div>
          <Rating name="studentUnderstanding" title="Student Understanding" low="Needs support" high="Excellent" />
          <Rating name="studentParticipation" title="Student Participation" low="Low" high="Excellent" />
          <label>
            Previous Homework Status
            <select name="previousHomeworkStatus">
              <option value="">Select if applicable</option>
              <option>Completed</option>
              <option>Partial</option>
              <option>Not completed</option>
            </select>
          </label>
          <label>
            Tutor Remarks
            <textarea name="tutorRemarks" rows="4" maxLength="2000" />
          </label>
          <button className="btn" disabled={busy}>
            {busy ? "Saving…" : "Submit session"}
          </button>
          <div className={"staff-status " + (success ? "success" : "error")} role="status">
            {status}
          </div>
        </form>
        <aside className="staff-aside">
          <div className="aside-icon">✓</div>
          <h3>Complete one report per class</h3>
          <p>Your report will be available to the administrator.</p>
          <hr />
          <h4>Signed in as {user.email}</h4>
          <p>Student information stays internal.</p>
        </aside>
      </div>
    </>
  );
}

function Records({ rows, columns }) {
  return (
    <div className="staff-card">
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {columns.map(([k, n]) => (
                <th key={k}>{n}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id || i}>
                {columns.map(([k]) => (
                  <td key={k} className={k === "tutorRemarks" ? "remarks-cell" : ""}>
                    {k === "notificationStatus"
                      ? emailStatus(r[k])
                      : k === "submittedAt"
                        ? new Date(r[k]).toLocaleString()
                        : r[k] ?? "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <div className="empty">No records found.</div>}
    </div>
  );
}

function counts(rows, key) {
  const countsMap = new Map();
  for (const r of rows) countsMap.set(r[key], (countsMap.get(r[key]) || 0) + 1);
  return [...countsMap.entries()].sort((a, b) => b[1] - a[1]);
}

function Breakdown({ title, items }) {
  return (
    <div className="staff-card">
      <h3>{title}</h3>
      <div className="breakdown">
        {items.length ? (
          items.map(([n, count]) => (
            <div key={n}>
              <span>{n}</span>
              <strong>{count} sessions</strong>
            </div>
          ))
        ) : (
          <p>No reports yet.</p>
        )}
      </div>
    </div>
  );
}

function Admin({ enquiries = false }) {
  const [month, setMonth] = useState(day().slice(0, 7));
  const [rows, setRows] = useState([]);
  const [tutor, setTutor] = useState("");
  const [student, setStudent] = useState("");
  const [status, setStatus] = useState("Loading…");

  useEffect(() => {
    let active = true;
    setStatus("Loading…");
    setRows([]);
    setTutor("");
    request(enquiries ? "/api/enquiries" : "/api/sessions?month=" + encodeURIComponent(month))
      .then((data) => {
        if (active) {
          setRows(data.rows);
          setStatus("");
        }
      })
      .catch((err) => {
        if (active) setStatus(err.message);
      });
    return () => {
      active = false;
    };
  }, [month, enquiries]);

  const filtered = rows.filter(
    (r) =>
      enquiries ||
      ((!tutor || r.tutorName === tutor) && (!student || r.studentName.toLowerCase().includes(student.toLowerCase())))
  );

  function csv() {
    const quote = (v) => '"' + String(v ?? "").replace(/^[=+\-@\t\r\n]/, "'$&").replace(/"/g, '""') + '"';
    const content = [sessionColumns.map((c) => c[1]), ...filtered.map((r) => sessionColumns.map((c) => r[c[0]]))]
      .map((row) => row.map(quote).join(","))
      .join("\r\n");
    const url = URL.createObjectURL(new Blob(["\ufeff" + content], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "nxtstep-sessions-" + month + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <>
      <div className="staff-head">
        <span className="eyebrow">ADMINISTRATION</span>
        <h1>{enquiries ? "Student enquiries" : "Monthly session reports"}</h1>
        <p>
          {enquiries
            ? "Review saved enquiries and email notification status."
            : "Review completed classes, tutor activity and student progress."}
        </p>
      </div>
      {!enquiries && (
        <div className="report-filters">
          <label>
            Month
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          </label>
          <label>
            Tutor
            <select value={tutor} onChange={(e) => setTutor(e.target.value)}>
              <option value="">All tutors</option>
              {counts(rows, "tutorName").map(([name]) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            Student search
            <input value={student} onChange={(e) => setStudent(e.target.value)} />
          </label>
          <button className="btn outline" disabled={!filtered.length} onClick={csv}>
            Export CSV
          </button>
        </div>
      )}
      <p role="status">{status}</p>
      {!enquiries && (
        <>
          <div className="stats">
            <div>
              <span>Reported sessions</span>
              <strong>{filtered.length}</strong>
            </div>
            <div>
              <span>Active tutors</span>
              <strong>{counts(filtered, "tutorName").length}</strong>
            </div>
            <div>
              <span>Students taught</span>
              <strong>{counts(filtered, "studentName").length}</strong>
            </div>
          </div>
          <Breakdown title="Tutor breakdown" items={counts(filtered, "tutorName")} />
          <Breakdown title="Student session overview" items={counts(filtered, "studentName")} />
        </>
      )}
      <Records rows={filtered} columns={enquiries ? enquiryColumns : sessionColumns} />
    </>
  );
}

function AdminRequired({ user, onLogout }) {
  return (
    <div className="login-wrap">
      <div className="staff-card login-card">
        <span className="eyebrow">ADMINISTRATOR ONLY</span>
        <h1>Administrator access required</h1>
        <p>
          You are currently signed in as <strong>{user.email}</strong> (Tutor). Only authorized administrators can view
          monthly session reports and student enquiries.
        </p>
        <div className="actions">
          <a className="btn" href={`${BASE}session-report`}>
            Go to Report session
          </a>
          <button className="btn outline" type="button" onClick={onLogout}>
            Sign out &amp; switch account
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Staff({ path }) {
  const [auth, setAuth] = useState({ loading: true, authenticated: false, user: null, googleEnabled: true });
  const [authError, setAuthError] = useState("");
  const isKnownRoute = ["/session-report", "/session-admin", "/enquiry-admin", "/classrooms"].includes(path);
  const isAdminRoute = path === "/session-admin" || path === "/enquiry-admin" || path === "/classrooms";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errCode = params.get("auth_error");
    if (errCode) {
      setAuthError(AUTH_ERRORS[errCode] || AUTH_ERRORS.oauth_failed);
      params.delete("auth_error");
      const cleanUrl = window.location.pathname + (params.toString() ? "?" + params.toString() : "");
      window.history.replaceState({}, "", cleanUrl);
    }

    let active = true;
    request("/api/auth/me")
      .then((data) => {
        if (active) {
          setAuth({
            loading: false,
            authenticated: Boolean(data.authenticated),
            user: data.user || null,
            googleEnabled: Boolean(data.googleEnabled),
          });
        }
      })
      .catch((err) => {
        if (active) {
          setAuthError(err.message);
          setAuth({ loading: false, authenticated: false, user: null, googleEnabled: false });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  async function logout() {
    try {
      await request("/api/auth/logout", { method: "POST" });
    } catch {}
    setAuth((prev) => ({ ...prev, authenticated: false, user: null }));
  }

  const user = auth.user;
  const isAdmin = user?.role === "admin";

  return (
    <div className="staff">
      <header className="header">
        <div className="wrap nav">
          <a className="brand" href={BASE}>
            <img className="brand-logo" src={`${BASE}assets/nxtstep-logo.webp`} alt="NxtStep Tutoring" />
          </a>
          <div className="staff-nav">
            {auth.authenticated ? (
              <>
                <a href={`${BASE}session-report`}>Report session</a>
                {isAdmin && (
                  <>
                    <a href={`${BASE}session-admin`}>Admin reports</a>
                    <a href={`${BASE}enquiry-admin`}>Enquiries</a>
                    <a href={`${BASE}classrooms`}>Classrooms</a>
                  </>
                )}
              </>
            ) : null}
            <a href={BASE}>Website</a>
            {auth.authenticated && user ? (
              <div className="staff-user">
                {user.picture ? <img src={user.picture} alt="" width="28" height="28" referrerPolicy="no-referrer" /> : null}
                <span>
                  {user.email} <em className="role-badge">{isAdmin ? "Admin" : "Tutor"}</em>
                </span>
                <button className="btn-link" type="button" onClick={logout}>
                  Sign out
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>
      <main className="wrap staff-main">
        {!isKnownRoute ? (
          <>
            <h1>Page not found</h1>
            <a href={BASE}>Return home</a>
          </>
        ) : auth.loading ? (
          <div className="login-wrap">
            <div className="staff-card login-card">
              <p>Checking sign-in status…</p>
            </div>
          </div>
        ) : !auth.authenticated ? (
          <LoginScreen path={path} googleEnabled={auth.googleEnabled} authError={authError} />
        ) : isAdminRoute && !isAdmin ? (
          <AdminRequired user={user} onLogout={logout} />
        ) : path === "/session-report" ? (
          <SessionReport user={user} />
        ) : path === "/session-admin" ? (
          <Admin />
        ) : path === "/classrooms" ? (
          <ClassroomConnect request={request} />
        ) : (
          <Admin enquiries />
        )}
      </main>
    </div>
  );
}
