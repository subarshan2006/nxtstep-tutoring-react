import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createClassroomManager } from "./classroom.mjs";

const SESSION_COOKIE = "nxtstep_session";
const OAUTH_COOKIE = "nxtstep_oauth";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OAUTH_TTL_MS = 10 * 60 * 1000;
const STAFF_PATHS = new Set(["/session-report", "/session-admin", "/enquiry-admin", "/classrooms"]);

const digest = (s) => createHash("sha256").update(s).digest();
function equal(a, b) {
  return timingSafeEqual(digest(String(a)), digest(String(b)));
}

function send(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(data));
}

function redirect(res, location) {
  res.writeHead(302, {
    Location: location,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end();
}

async function body(req) {
  if (!req.headers["content-type"]?.startsWith("application/json")) {
    throw Object.assign(new Error("JSON required"), { status: 415 });
  }
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 16000) {
      throw Object.assign(new Error("Request too large"), { status: 413 });
    }
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("Invalid JSON"), { status: 400 });
  }
}

function clean(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function validDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T00:00:00Z");
  return !isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
}

function parseEmails(value) {
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^\S+@\S+\.\S+$/.test(e));
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function appendCookie(res, cookieStr) {
  const prev = res.getHeader("Set-Cookie");
  if (!prev) res.setHeader("Set-Cookie", cookieStr);
  else if (Array.isArray(prev)) res.setHeader("Set-Cookie", [...prev, cookieStr]);
  else res.setHeader("Set-Cookie", [prev, cookieStr]);
}

function setCookie(res, name, value, { maxAge, secure = false } = {}) {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (typeof maxAge === "number") attrs.push(`Max-Age=${maxAge}`);
  if (secure) attrs.push("Secure");
  appendCookie(res, attrs.join("; "));
}

function signToken(payload, secret) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyToken(token, secret) {
  if (typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(data).digest("base64url");
  if (!equal(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (!parsed || typeof parsed.exp !== "number" || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function requestOrigin(req, env) {
  if (env.PUBLIC_ORIGIN) return env.PUBLIC_ORIGIN.replace(/\/$/, "");
  const protoHeader = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const proto =
    protoHeader === "https" || protoHeader === "http"
      ? protoHeader
      : req.socket?.encrypted
        ? "https"
        : "http";
  const host = String(req.headers.host || "localhost:3000");
  return `${proto}://${host}`;
}

function isHttps(req, env) {
  return requestOrigin(req, env).startsWith("https://");
}

function safeStaffNext(raw) {
  if (typeof raw !== "string") return "/session-report";
  const trimmed = raw.split("?")[0].replace(/\/$/, "");
  return STAFF_PATHS.has(trimmed) ? trimmed : "/session-report";
}

function checkOrigin(req) {
  if (!req.headers.origin) return true;
  try {
    return new URL(req.headers.origin).host === req.headers.host;
  } catch {
    return false;
  }
}

async function notify(env, id, subject, fields, replyTo) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) return "not_configured";
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.RESEND_API_KEY,
        "Content-Type": "application/json",
        "Idempotency-Key": id,
      },
      body: JSON.stringify({
        from: env.RESEND_FROM_EMAIL,
        to: ["kavitha.nextsteptutoring@gmail.com"],
        subject,
        text: Object.entries(fields)
          .map(([k, v]) => `${k}: ${v}`)
          .join("\n"),
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
      signal: AbortSignal.timeout(10000),
    });
    return r.ok ? "accepted" : "failed";
  } catch {
    return "failed";
  }
}

export function createApi(env = process.env) {
  const path = resolve(env.DATA_PATH || "./data/nxtstep.sqlite");
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, kind TEXT NOT NULL, date TEXT NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS records_kind_date ON records(kind,date);"
  );

  let tutorAccounts = [];
  try {
    const parsed = JSON.parse(env.TUTOR_ACCOUNTS_JSON || "[]");
    if (Array.isArray(parsed)) tutorAccounts = parsed.filter((t) => typeof t?.email === "string");
  } catch {}

  const adminEmails = new Set([
    ...parseEmails(env.ADMIN_EMAIL),
    ...parseEmails(env.ADMIN_EMAILS),
  ]);
  const tutorEmails = new Set([
    ...parseEmails(env.TUTOR_EMAILS),
    ...tutorAccounts.map((t) => t.email.trim().toLowerCase()).filter((e) => /^\S+@\S+\.\S+$/.test(e)),
  ]);

  const basicUsers = [
    ...(env.ADMIN_PASSWORD?.length >= 12 && env.ADMIN_EMAIL
      ? parseEmails(env.ADMIN_EMAIL).map((email) => ({ email, password: env.ADMIN_PASSWORD, role: "admin" }))
      : []),
    ...tutorAccounts
      .filter((t) => typeof t.password === "string" && t.password.length >= 12)
      .map((t) => ({ email: t.email.trim().toLowerCase(), password: t.password, role: "tutor" })),
  ];

  const googleClientId = clean(env.GOOGLE_CLIENT_ID, 300);
  const googleClientSecret = clean(env.GOOGLE_CLIENT_SECRET, 300);
  const googleEnabled = Boolean(googleClientId && googleClientSecret);

  const signingSecret =
    clean(env.SESSION_SECRET, 500) ||
    (googleClientSecret ? createHash("sha256").update(`session:${googleClientSecret}`).digest("hex") : "") ||
    (env.ADMIN_PASSWORD ? createHash("sha256").update(`session:${env.ADMIN_PASSWORD}`).digest("hex") : "") ||
    randomBytes(32).toString("hex");

  const attempts = new Map();
  function limited(req, kind, max) {
    const key = kind + ":" + req.socket.remoteAddress;
    const now = Date.now();
    if (attempts.size > 10000) attempts.clear();
    let a = attempts.get(key);
    if (!a || a.until < now) a = { count: 0, until: now + 60000 };
    a.count++;
    attempts.set(key, a);
    return a.count > max;
  }

  function resolveRole(email) {
    const norm = String(email || "").trim().toLowerCase();
    if (!norm) return null;
    if (adminEmails.has(norm)) return "admin";
    if (tutorEmails.has(norm)) return "tutor";
    return null;
  }

  function identity(req) {
    const cookies = parseCookies(req);
    if (cookies[SESSION_COOKIE]) {
      const payload = verifyToken(cookies[SESSION_COOKIE], signingSecret);
      if (payload?.email) {
        const role = resolveRole(payload.email);
        if (role) {
          return {
            sub: payload.sub || "",
            email: payload.email,
            name: payload.name || payload.email,
            picture: payload.picture || "",
            role,
          };
        }
      }
    }

    const h = req.headers.authorization;
    if (!h?.startsWith("Basic ")) return null;
    let decoded;
    try {
      decoded = Buffer.from(h.slice(6), "base64").toString("utf8");
    } catch {
      return null;
    }
    const i = decoded.indexOf(":");
    if (i < 0) return null;
    const email = decoded.slice(0, i).toLowerCase();
    const password = decoded.slice(i + 1);
    const match = basicUsers.find((u) => equal(u.email, email) && equal(u.password, password));
    return match ? { email: match.email, name: match.email, picture: "", role: match.role } : null;
  }

  function redirectUriFor(req) {
    return clean(env.GOOGLE_REDIRECT_URI, 500) || `${requestOrigin(req, env)}/api/auth/google/callback`;
  }

  function insert(kind, data) {
    db.prepare("INSERT INTO records(id,kind,date,data) VALUES (?,?,?,?)").run(
      data.id,
      kind,
      data.date || data.submittedAt,
      JSON.stringify(data)
    );
  }

  function update(data) {
    db.prepare("UPDATE records SET data=? WHERE id=?").run(JSON.stringify(data), data.id);
  }

  const handleClassroom = createClassroomManager({
    db,
    env,
    signingSecret,
    googleClientId,
    googleClientSecret,
    send,
    redirect,
    body,
    parseCookies,
    setCookie,
    signToken,
    verifyToken,
    equal,
    requestOrigin,
    isHttps,
    checkOrigin,
    limited,
  });

  return async function handle(req, res, next) {
    const url = new URL(req.url, "http://localhost");
    const pathname = url.pathname.replace(/\/$/, "") || "/";

    if (STAFF_PATHS.has(pathname)) {
      res.setHeader("Cache-Control", "no-store");
      return next();
    }

    if (pathname === "/api/auth/me" && req.method === "GET") {
      const user = identity(req);
      return send(res, 200, {
        authenticated: Boolean(user),
        user,
        googleEnabled,
      });
    }

    if (pathname === "/api/auth/google" && req.method === "GET") {
      const nextPath = safeStaffNext(url.searchParams.get("next"));
      if (!googleEnabled) {
        return redirect(res, `${nextPath}?auth_error=not_configured`);
      }
      const state = randomBytes(24).toString("hex");
      const token = signToken({ state, next: nextPath, exp: Date.now() + OAUTH_TTL_MS }, signingSecret);
      setCookie(res, OAUTH_COOKIE, token, { maxAge: 600, secure: isHttps(req, env) });

      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", googleClientId);
      authUrl.searchParams.set("redirect_uri", redirectUriFor(req));
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid email profile");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("prompt", "select_account");
      return redirect(res, authUrl.toString());
    }

    if (pathname === "/api/auth/google/callback" && req.method === "GET") {
      const cookies = parseCookies(req);
      const oauthState = verifyToken(cookies[OAUTH_COOKIE], signingSecret);
      const nextPath = safeStaffNext(oauthState?.next);
      setCookie(res, OAUTH_COOKIE, "", { maxAge: 0, secure: isHttps(req, env) });

      if (!googleEnabled) {
        return redirect(res, `${nextPath}?auth_error=not_configured`);
      }
      if (limited(req, "auth", 30)) {
        return redirect(res, `${nextPath}?auth_error=rate_limited`);
      }
      if (url.searchParams.get("error")) {
        return redirect(res, `${nextPath}?auth_error=cancelled`);
      }

      const code = url.searchParams.get("code") || "";
      const state = url.searchParams.get("state") || "";
      if (!oauthState || !code || !state || !equal(state, oauthState.state)) {
        return redirect(res, `${nextPath}?auth_error=invalid_state`);
      }

      try {
        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            client_id: googleClientId,
            client_secret: googleClientSecret,
            redirect_uri: redirectUriFor(req),
            grant_type: "authorization_code",
          }),
          signal: AbortSignal.timeout(10000),
        });
        const tokenJson = await tokenRes.json();
        if (!tokenRes.ok || !tokenJson.access_token) {
          return redirect(res, `${nextPath}?auth_error=oauth_failed`);
        }

        const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` },
          signal: AbortSignal.timeout(10000),
        });
        const profile = await profileRes.json();
        if (!profileRes.ok || !profile?.email || !profile.email_verified) {
          return redirect(res, `${nextPath}?auth_error=unverified_email`);
        }

        const email = String(profile.email).trim().toLowerCase();
        const role = resolveRole(email);
        if (!role) {
          return redirect(res, `${nextPath}?auth_error=unauthorized`);
        }

        const sessionToken = signToken(
          {
            sub: clean(profile.sub, 120),
            email,
            name: clean(profile.name, 120) || email,
            picture: clean(profile.picture, 500),
            role,
            exp: Date.now() + SESSION_TTL_MS,
          },
          signingSecret
        );
        setCookie(res, SESSION_COOKIE, sessionToken, {
          maxAge: Math.floor(SESSION_TTL_MS / 1000),
          secure: isHttps(req, env),
        });
        return redirect(res, nextPath);
      } catch {
        return redirect(res, `${nextPath}?auth_error=oauth_failed`);
      }
    }

    if (pathname === "/api/auth/logout" && req.method === "POST") {
      if (!checkOrigin(req)) return send(res, 403, { error: "Invalid origin" });
      setCookie(res, SESSION_COOKIE, "", { maxAge: 0, secure: isHttps(req, env) });
      return send(res, 200, { ok: true });
    }

    if (await handleClassroom(req, res, url, pathname, identity(req))) return;

    const isSession = pathname === "/api/sessions";
    const isEnquiry = pathname === "/api/enquiries";
    if (!isSession && !isEnquiry) return next();

    const user = identity(req);
    const adminOnly = req.method === "GET" && (isSession || isEnquiry);
    if (isSession || adminOnly) {
      if (!user) return send(res, 401, { error: "Please sign in with Google to continue." });
      if (adminOnly && user.role !== "admin") {
        return send(res, 403, { error: "Administrator access required." });
      }
    }

    try {
      if (req.method === "GET") {
        let data;
        if (isSession) {
          const month = url.searchParams.get("month") || "";
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
            return send(res, 400, { error: "Select a valid month." });
          }
          data = db
            .prepare("SELECT data FROM records WHERE kind='session' AND date LIKE ? ORDER BY date DESC")
            .all(month + "-%");
        } else {
          data = db
            .prepare("SELECT data FROM records WHERE kind='enquiry' ORDER BY date DESC LIMIT 500")
            .all();
        }
        return send(res, 200, { rows: data.map((r) => JSON.parse(r.data)) });
      }

      if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
      if (!checkOrigin(req)) return send(res, 403, { error: "Invalid origin" });
      if (limited(req, isSession ? "session" : "enquiry", isSession ? 30 : 10)) {
        return send(res, 429, { error: "Too many submissions. Please try later." });
      }

      const v = await body(req);
      if (!v || typeof v !== "object" || Array.isArray(v)) {
        return send(res, 400, { error: "Invalid submission." });
      }

      const id = randomUUID();
      const submittedAt = new Date().toISOString();

      if (isEnquiry) {
        const name = clean(v.name, 120);
        const email = clean(v.email, 254);
        const level = clean(v.level, 50);
        const curriculum = clean(v.curriculum, 50);
        const message = clean(v.message, 2000);
        if (
          v.website ||
          !name ||
          !/^\S+@\S+\.\S+$/.test(email) ||
          !["Elementary math", "Middle school math", "High school math", "Other"].includes(level) ||
          !["US", "Canadian", "Other"].includes(curriculum)
        ) {
          return send(res, 400, { error: "Please enter valid enquiry details." });
        }
        const data = {
          id,
          name,
          email,
          level,
          curriculum,
          message,
          submittedAt,
          notificationStatus: "pending",
        };
        insert("enquiry", data);
        data.notificationStatus = await notify(
          env,
          id,
          "NxtStep Tutoring — New student enquiry",
          { name, email, level, curriculum, message },
          email
        );
        update(data);
        return send(res, 201, { ok: true, notification: data.notificationStatus });
      }

      const date = clean(v.date, 10);
      const studentName = clean(v.studentName, 120);
      const subject = clean(v.subject, 100);
      const tutorName = clean(v.tutorName, 120);
      const sessionNo = Number(v.sessionNo);
      const sessionType = clean(v.sessionType, 20);
      const studentUnderstanding = Number(v.studentUnderstanding);
      const studentParticipation = Number(v.studentParticipation);
      const previousHomeworkStatus = clean(v.previousHomeworkStatus, 30);
      const tutorRemarks = clean(v.tutorRemarks, 2000);

      if (
        !validDate(date) ||
        !studentName ||
        !subject ||
        !tutorName ||
        !Number.isInteger(sessionNo) ||
        sessionNo < 1 ||
        sessionNo > 100000 ||
        !["Regular", "Demo"].includes(sessionType) ||
        ![1, 2, 3, 4, 5].includes(studentUnderstanding) ||
        ![1, 2, 3, 4, 5].includes(studentParticipation) ||
        !["", "Completed", "Partial", "Not completed"].includes(previousHomeworkStatus)
      ) {
        return send(res, 400, { error: "Please complete all required session details." });
      }

      const data = {
        id,
        date,
        studentName,
        subject,
        tutorName,
        sessionNo,
        sessionType,
        studentUnderstanding,
        studentParticipation,
        previousHomeworkStatus,
        tutorRemarks,
        submittedAt,
        submitterEmail: user.email,
        notificationStatus: "pending",
      };
      insert("session", data);
      data.notificationStatus = await notify(
        env,
        id,
        "NxtStep Tutoring — New tutor session report",
        data
      );
      update(data);
      return send(res, 201, { ok: true, notification: data.notificationStatus });
    } catch (err) {
      return send(res, err.status || 500, {
        error: err.status ? err.message : "Unable to complete request. Please try again.",
      });
    }
  };
}
