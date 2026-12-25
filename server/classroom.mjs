import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";

const CLASSROOM_OAUTH_COOKIE = "nxtstep_classroom_oauth";
const OAUTH_TTL_MS = 10 * 60 * 1000;
const CLASSROOM_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.rosters.readonly",
  "https://www.googleapis.com/auth/classroom.profile.emails",
  "https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly",
  "https://www.googleapis.com/auth/classroom.coursework.students.readonly",
];

function deriveKey(secret) {
  return createHash("sha256").update(`classroom-enc:${secret}`).digest();
}

function encryptText(plain, secret) {
  if (!plain) return "";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(secret), iv);
  const enc = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

function decryptText(payload, secret) {
  if (!payload || typeof payload !== "string") return "";
  const parts = payload.split(".");
  if (parts.length !== 3) return "";
  try {
    const [ivB64, tagB64, encB64] = parts;
    const decipher = createDecipheriv(
      "aes-256-gcm",
      deriveKey(secret),
      Buffer.from(ivB64, "base64url")
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(encB64, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return "";
  }
}

function clean(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function formatDueDate(dueDate) {
  if (!dueDate?.year || !dueDate?.month || !dueDate?.day) return null;
  return `${dueDate.year}-${String(dueDate.month).padStart(2, "0")}-${String(dueDate.day).padStart(2, "0")}`;
}

function summarizeMaterials(items = []) {
  return items.map((m) => ({
    id: m.id,
    title: m.title || "Untitled material",
    state: m.state || "PUBLISHED",
    alternateLink: m.alternateLink || "",
    updateTime: m.updateTime || m.creationTime || "",
    files: (m.materials || [])
      .map((att) => {
        if (att.driveFile?.driveFile) {
          return {
            type: "drive",
            id: att.driveFile.driveFile.id,
            title: att.driveFile.driveFile.title || "Drive file",
            link: att.driveFile.driveFile.alternateLink || "",
          };
        }
        if (att.link) {
          return { type: "link", title: att.link.title || att.link.url, link: att.link.url };
        }
        if (att.youtubeVideo) {
          return { type: "video", title: att.youtubeVideo.title || "Video", link: att.youtubeVideo.alternateLink || "" };
        }
        return null;
      })
      .filter(Boolean),
  }));
}

function summarizeAssessments(items = []) {
  return items.map((w) => ({
    id: w.id,
    title: w.title || "Untitled assignment",
    workType: w.workType || "ASSIGNMENT",
    state: w.state || "PUBLISHED",
    maxPoints: typeof w.maxPoints === "number" ? w.maxPoints : null,
    dueDate: formatDueDate(w.dueDate),
    alternateLink: w.alternateLink || "",
    updateTime: w.updateTime || w.creationTime || "",
  }));
}

function formatGoogleApiError(status, json, fallback) {
  const msg = json?.error?.message || json?.error_description || fallback;
  if (status === 403 && /has not been used|is disabled|not configured/i.test(msg)) {
    return "Google Classroom API is not enabled in your Google Cloud project. Enable 'Google Classroom API' in Google Cloud Console and try again.";
  }
  if (status === 403 && /insufficient|permission|scope/i.test(msg)) {
    return "Missing Google Classroom permissions. Click Reconnect Google Classroom and grant all requested Classroom checkboxes.";
  }
  return msg || fallback;
}

export function createClassroomManager({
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
}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS oauth_connections (
      provider TEXT PRIMARY KEY,
      google_sub TEXT,
      email TEXT NOT NULL,
      name TEXT,
      picture TEXT,
      scope TEXT NOT NULL,
      access_token_enc TEXT,
      refresh_token_enc TEXT,
      expires_at INTEGER,
      status TEXT NOT NULL DEFAULT 'connected',
      last_error TEXT,
      connected_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_synced_at TEXT
    );
    CREATE TABLE IF NOT EXISTS classrooms (
      course_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      section TEXT,
      subject TEXT,
      description_heading TEXT,
      course_state TEXT NOT NULL,
      alternate_link TEXT,
      teacher_email TEXT,
      materials_json TEXT NOT NULL DEFAULT '[]',
      assessments_json TEXT NOT NULL DEFAULT '[]',
      last_synced_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS classrooms_state_idx ON classrooms(course_state, name);
    CREATE TABLE IF NOT EXISTS classroom_students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id TEXT NOT NULL REFERENCES classrooms(course_id) ON DELETE CASCADE,
      google_student_id TEXT NOT NULL,
      student_name TEXT NOT NULL,
      student_email TEXT,
      local_student_label TEXT,
      last_synced_at TEXT NOT NULL,
      UNIQUE(course_id, google_student_id)
    );
    CREATE INDEX IF NOT EXISTS classroom_students_course_idx ON classroom_students(course_id);
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT,
      details_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at DESC);
  `);

  const googleEnabled = Boolean(googleClientId && googleClientSecret);

  function audit(actorEmail, action, target = null, details = null) {
    try {
      db.prepare(
        "INSERT INTO audit_logs(id, actor_email, action, target, details_json, created_at) VALUES (?,?,?,?,?,?)"
      ).run(
        randomUUID(),
        actorEmail || "system",
        action,
        target,
        details ? JSON.stringify(details) : null,
        new Date().toISOString()
      );
    } catch {}
  }

  function classroomRedirectUri(req) {
    return (
      clean(env.GOOGLE_CLASSROOM_REDIRECT_URI, 500) ||
      `${requestOrigin(req, env)}/api/classroom/callback`
    );
  }

  function getConnection() {
    return db
      .prepare("SELECT * FROM oauth_connections WHERE provider = 'google_classroom'")
      .get();
  }

  function publicStatus() {
    const conn = getConnection();
    if (!conn) {
      return {
        googleEnabled,
        connected: false,
        status: "disconnected",
        email: null,
        name: null,
        picture: null,
        scopes: [],
        lastSyncedAt: null,
        lastError: null,
      };
    }
    return {
      googleEnabled,
      connected: conn.status === "connected" && Boolean(conn.refresh_token_enc || conn.access_token_enc),
      status: conn.status,
      email: conn.email,
      name: conn.name,
      picture: conn.picture,
      scopes: conn.scope ? conn.scope.split(/\s+/).filter(Boolean) : [],
      connectedAt: conn.connected_at,
      lastSyncedAt: conn.last_synced_at,
      lastError: conn.last_error || null,
    };
  }

  async function getValidAccessToken() {
    const conn = getConnection();
    if (!conn || conn.status === "disconnected") {
      throw Object.assign(new Error("Google Classroom is not connected."), {
        status: 400,
        code: "NOT_CONNECTED",
      });
    }

    const currentAccess = decryptText(conn.access_token_enc, signingSecret);
    if (currentAccess && conn.expires_at && conn.expires_at > Date.now() + 60_000) {
      return { accessToken: currentAccess, conn };
    }

    const refreshToken = decryptText(conn.refresh_token_enc, signingSecret);
    if (!refreshToken) {
      db.prepare(
        "UPDATE oauth_connections SET status='expired', last_error=?, updated_at=? WHERE provider='google_classroom'"
      ).run("Authorization expired. Please reconnect Google Classroom.", new Date().toISOString());
      throw Object.assign(new Error("Google Classroom authorization expired. Please reconnect."), {
        status: 401,
        code: "RECONNECT_REQUIRED",
      });
    }

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: googleClientId,
        client_secret: googleClientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(10000),
    });
    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson.access_token) {
      const expired = tokenJson.error === "invalid_grant" || tokenRes.status === 400 || tokenRes.status === 401;
      const errMsg = expired
        ? "Google Classroom authorization was revoked or expired. Please reconnect."
        : formatGoogleApiError(tokenRes.status, tokenJson, "Failed to refresh Google access token.");
      db.prepare(
        "UPDATE oauth_connections SET status=?, last_error=?, updated_at=? WHERE provider='google_classroom'"
      ).run(expired ? "expired" : "error", errMsg, new Date().toISOString());
      throw Object.assign(new Error(errMsg), {
        status: expired ? 401 : 502,
        code: expired ? "RECONNECT_REQUIRED" : "TOKEN_REFRESH_FAILED",
      });
    }

    const expiresAt = Date.now() + (Number(tokenJson.expires_in) || 3600) * 1000;
    const nextScope = tokenJson.scope || conn.scope;
    db.prepare(
      "UPDATE oauth_connections SET access_token_enc=?, expires_at=?, scope=?, status='connected', last_error=NULL, updated_at=? WHERE provider='google_classroom'"
    ).run(encryptText(tokenJson.access_token, signingSecret), expiresAt, nextScope, new Date().toISOString());

    return { accessToken: tokenJson.access_token, conn: getConnection() };
  }

  async function classroomFetch(accessToken, url) {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) {
        db.prepare(
          "UPDATE oauth_connections SET status='expired', last_error=?, updated_at=? WHERE provider='google_classroom'"
        ).run("Google Classroom session expired. Please reconnect.", new Date().toISOString());
      }
      throw Object.assign(new Error(formatGoogleApiError(res.status, json, "Google Classroom API request failed.")), {
        status: res.status === 401 ? 401 : res.status >= 400 && res.status < 500 ? res.status : 502,
      });
    }
    return json;
  }

  async function fetchAllPages(accessToken, baseUrl, itemsKey) {
    const items = [];
    let pageToken = "";
    for (let guard = 0; guard < 25; guard++) {
      const url = new URL(baseUrl);
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const data = await classroomFetch(accessToken, url.toString());
      if (Array.isArray(data[itemsKey])) items.push(...data[itemsKey]);
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    return items;
  }

  async function syncClassrooms(actorEmail) {
    const { accessToken, conn } = await getValidAccessToken();
    const courses = await fetchAllPages(
      accessToken,
      "https://classroom.googleapis.com/v1/courses?teacherId=me&pageSize=50",
      "courses"
    );

    const now = new Date().toISOString();
    const warnings = [];
    const syncedCourses = [];

    for (let i = 0; i < courses.length; i += 4) {
      const batch = courses.slice(i, i + 4);
      const results = await Promise.all(
        batch.map(async (course) => {
          const cid = encodeURIComponent(course.id);
          const [studentsRes, materialsRes, workRes] = await Promise.allSettled([
            fetchAllPages(
              accessToken,
              `https://classroom.googleapis.com/v1/courses/${cid}/students?pageSize=50`,
              "students"
            ),
            classroomFetch(
              accessToken,
              `https://classroom.googleapis.com/v1/courses/${cid}/courseWorkMaterials?pageSize=10&orderBy=updateTime%20desc`
            ),
            classroomFetch(
              accessToken,
              `https://classroom.googleapis.com/v1/courses/${cid}/courseWork?pageSize=10&orderBy=updateTime%20desc`
            ),
          ]);

          const students = studentsRes.status === "fulfilled" ? studentsRes.value : [];
          if (studentsRes.status === "rejected") {
            warnings.push(`${course.name}: could not read students (${studentsRes.reason.message})`);
          }

          const materials =
            materialsRes.status === "fulfilled"
              ? summarizeMaterials(materialsRes.value.courseWorkMaterial || [])
              : [];
          if (materialsRes.status === "rejected") {
            warnings.push(`${course.name}: could not read materials (${materialsRes.reason.message})`);
          }

          const assessments =
            workRes.status === "fulfilled"
              ? summarizeAssessments(workRes.value.courseWork || [])
              : [];
          if (workRes.status === "rejected") {
            warnings.push(`${course.name}: could not read coursework (${workRes.reason.message})`);
          }

          return { course, students, materials, assessments };
        })
      );
      syncedCourses.push(...results);
    }

    const existingLabels = new Map();
    for (const row of db
      .prepare("SELECT course_id, google_student_id, local_student_label FROM classroom_students")
      .all()) {
      if (row.local_student_label) {
        existingLabels.set(`${row.course_id}:${row.google_student_id}`, row.local_student_label);
      }
    }
    const existingSubjects = new Map();
    for (const row of db.prepare("SELECT course_id, subject FROM classrooms").all()) {
      if (row.subject) existingSubjects.set(row.course_id, row.subject);
    }

    const upsertCourse = db.prepare(`
      INSERT INTO classrooms(
        course_id, name, section, subject, description_heading, course_state,
        alternate_link, teacher_email, materials_json, assessments_json, last_synced_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(course_id) DO UPDATE SET
        name=excluded.name,
        section=excluded.section,
        subject=COALESCE(NULLIF(classrooms.subject, ''), excluded.subject),
        description_heading=excluded.description_heading,
        course_state=excluded.course_state,
        alternate_link=excluded.alternate_link,
        teacher_email=excluded.teacher_email,
        materials_json=excluded.materials_json,
        assessments_json=excluded.assessments_json,
        last_synced_at=excluded.last_synced_at
    `);
    const deleteCourseStudents = db.prepare("DELETE FROM classroom_students WHERE course_id = ?");
    const insertStudent = db.prepare(`
      INSERT INTO classroom_students(
        course_id, google_student_id, student_name, student_email, local_student_label, last_synced_at
      ) VALUES (?,?,?,?,?,?)
    `);

    db.exec("BEGIN");
    try {
      const seenIds = [];
      for (const { course, students, materials, assessments } of syncedCourses) {
        seenIds.push(course.id);
        const derivedSubject =
          existingSubjects.get(course.id) ||
          clean(course.section, 120) ||
          clean(course.descriptionHeading, 120) ||
          "Mathematics";

        upsertCourse.run(
          course.id,
          clean(course.name, 200) || "Untitled Classroom",
          clean(course.section, 120) || null,
          derivedSubject,
          clean(course.descriptionHeading, 200) || null,
          clean(course.courseState, 30) || "ACTIVE",
          clean(course.alternateLink, 500) || null,
          conn.email,
          JSON.stringify(materials),
          JSON.stringify(assessments),
          now
        );

        deleteCourseStudents.run(course.id);
        for (const s of students) {
          const gid = String(s.userId || s.profile?.id || "");
          if (!gid) continue;
          const sName = clean(s.profile?.name?.fullName, 160) || clean(s.profile?.emailAddress, 254) || gid;
          const sEmail = clean(s.profile?.emailAddress, 254).toLowerCase() || null;
          const label = existingLabels.get(`${course.id}:${gid}`) || null;
          insertStudent.run(course.id, gid, sName, sEmail, label, now);
        }
      }

      if (seenIds.length) {
        const placeholders = seenIds.map(() => "?").join(",");
        db.prepare(`DELETE FROM classrooms WHERE course_id NOT IN (${placeholders})`).run(...seenIds);
      } else {
        db.exec("DELETE FROM classrooms");
      }

      db.prepare(
        "UPDATE oauth_connections SET last_synced_at=?, last_error=?, status='connected', updated_at=? WHERE provider='google_classroom'"
      ).run(now, warnings.length ? warnings[0] : null, now);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    audit(actorEmail, "classroom_synced", "google_classroom", {
      courses: syncedCourses.length,
      warnings: warnings.length,
    });

    return {
      ok: true,
      syncedCourses: syncedCourses.length,
      lastSyncedAt: now,
      warnings,
    };
  }

  function listClassrooms(url) {
    const search = clean(url.searchParams.get("search"), 120).toLowerCase();
    const stateFilter = clean(url.searchParams.get("state"), 20).toUpperCase() || "ALL";
    const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(url.searchParams.get("pageSize")) || 12));

    const allCourses = db
      .prepare("SELECT * FROM classrooms ORDER BY CASE WHEN course_state='ACTIVE' THEN 0 ELSE 1 END, name COLLATE NOCASE ASC")
      .all();
    const allStudents = db
      .prepare("SELECT * FROM classroom_students ORDER BY student_name COLLATE NOCASE ASC")
      .all();

    const studentsByCourse = new Map();
    for (const s of allStudents) {
      if (!studentsByCourse.has(s.course_id)) studentsByCourse.set(s.course_id, []);
      studentsByCourse.get(s.course_id).push({
        googleStudentId: s.google_student_id,
        studentName: s.student_name,
        studentEmail: s.student_email,
        localStudentLabel: s.local_student_label,
      });
    }

    let totalMaterials = 0;
    let totalAssessments = 0;
    let activeClassrooms = 0;
    const enriched = allCourses.map((c) => {
      const students = studentsByCourse.get(c.course_id) || [];
      let materials = [];
      let assessments = [];
      try {
        materials = JSON.parse(c.materials_json || "[]");
      } catch {}
      try {
        assessments = JSON.parse(c.assessments_json || "[]");
      } catch {}
      if (c.course_state === "ACTIVE") activeClassrooms++;
      totalMaterials += materials.length;
      totalAssessments += assessments.length;
      return {
        courseId: c.course_id,
        name: c.name,
        section: c.section,
        subject: c.subject,
        descriptionHeading: c.description_heading,
        courseState: c.course_state,
        alternateLink: c.alternate_link,
        teacherEmail: c.teacher_email,
        lastSyncedAt: c.last_synced_at,
        students,
        materials,
        assessments,
      };
    });

    const filtered = enriched.filter((c) => {
      if (stateFilter !== "ALL" && c.courseState !== stateFilter) return false;
      if (!search) return true;
      const haystack = [
        c.name,
        c.courseId,
        c.subject,
        c.section,
        ...c.students.flatMap((s) => [s.studentName, s.studentEmail, s.localStudentLabel, s.googleStudentId]),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(search);
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const rows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
    const conn = getConnection();

    return {
      summary: {
        totalClassrooms: enriched.length,
        activeClassrooms,
        mappedStudents: allStudents.length,
        totalMaterials,
        totalAssessments,
        lastSyncedAt: conn?.last_synced_at || null,
      },
      pagination: { page: safePage, pageSize, total, totalPages },
      rows,
    };
  }

  return async function handleClassroom(req, res, url, pathname, user) {
    if (!pathname.startsWith("/api/classroom")) return false;

    if (!user) {
      send(res, 401, { error: "Please sign in with Google to continue." });
      return true;
    }
    if (user.role !== "admin") {
      send(res, 403, { error: "Administrator access required." });
      return true;
    }

    if (pathname === "/api/classroom/status" && req.method === "GET") {
      send(res, 200, publicStatus());
      return true;
    }

    if (pathname === "/api/classroom/connect" && req.method === "GET") {
      if (!googleEnabled) {
        redirect(res, "/classrooms?classroom_error=not_configured");
        return true;
      }
      const state = randomBytes(24).toString("hex");
      const token = signToken(
        { state, actor: user.email, exp: Date.now() + OAUTH_TTL_MS },
        signingSecret
      );
      setCookie(res, CLASSROOM_OAUTH_COOKIE, token, {
        maxAge: 600,
        secure: isHttps(req, env),
      });

      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", googleClientId);
      authUrl.searchParams.set("redirect_uri", classroomRedirectUri(req));
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", CLASSROOM_SCOPES.join(" "));
      authUrl.searchParams.set("access_type", "offline");
      authUrl.searchParams.set("include_granted_scopes", "true");
      authUrl.searchParams.set("prompt", "consent select_account");
      authUrl.searchParams.set("state", state);
      redirect(res, authUrl.toString());
      return true;
    }

    if (pathname === "/api/classroom/callback" && req.method === "GET") {
      const cookies = parseCookies(req);
      const oauthState = verifyToken(cookies[CLASSROOM_OAUTH_COOKIE], signingSecret);
      setCookie(res, CLASSROOM_OAUTH_COOKIE, "", {
        maxAge: 0,
        secure: isHttps(req, env),
      });

      if (!googleEnabled) {
        redirect(res, "/classrooms?classroom_error=not_configured");
        return true;
      }
      if (limited(req, "classroom_auth", 30)) {
        redirect(res, "/classrooms?classroom_error=rate_limited");
        return true;
      }
      if (url.searchParams.get("error")) {
        redirect(res, "/classrooms?classroom_error=cancelled");
        return true;
      }

      const code = url.searchParams.get("code") || "";
      const state = url.searchParams.get("state") || "";
      if (!oauthState || !code || !state || !equal(state, oauthState.state)) {
        redirect(res, "/classrooms?classroom_error=invalid_state");
        return true;
      }

      try {
        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            client_id: googleClientId,
            client_secret: googleClientSecret,
            redirect_uri: classroomRedirectUri(req),
            grant_type: "authorization_code",
          }),
          signal: AbortSignal.timeout(10000),
        });
        const tokenJson = await tokenRes.json().catch(() => ({}));
        if (!tokenRes.ok || !tokenJson.access_token) {
          redirect(res, "/classrooms?classroom_error=oauth_failed");
          return true;
        }

        const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` },
          signal: AbortSignal.timeout(10000),
        });
        const profile = await profileRes.json().catch(() => ({}));
        if (!profileRes.ok || !profile?.email) {
          redirect(res, "/classrooms?classroom_error=oauth_failed");
          return true;
        }

        const existing = getConnection();
        const refreshEnc = tokenJson.refresh_token
          ? encryptText(tokenJson.refresh_token, signingSecret)
          : existing?.refresh_token_enc || "";
        const accessEnc = encryptText(tokenJson.access_token, signingSecret);
        const expiresAt = Date.now() + (Number(tokenJson.expires_in) || 3600) * 1000;
        const now = new Date().toISOString();

        db.prepare(`
          INSERT INTO oauth_connections(
            provider, google_sub, email, name, picture, scope, access_token_enc,
            refresh_token_enc, expires_at, status, last_error, connected_at, updated_at, last_synced_at
          ) VALUES ('google_classroom', ?, ?, ?, ?, ?, ?, ?, ?, 'connected', NULL, ?, ?, ?)
          ON CONFLICT(provider) DO UPDATE SET
            google_sub=excluded.google_sub,
            email=excluded.email,
            name=excluded.name,
            picture=excluded.picture,
            scope=excluded.scope,
            access_token_enc=excluded.access_token_enc,
            refresh_token_enc=COALESCE(NULLIF(excluded.refresh_token_enc, ''), oauth_connections.refresh_token_enc),
            expires_at=excluded.expires_at,
            status='connected',
            last_error=NULL,
            updated_at=excluded.updated_at
        `).run(
          clean(profile.sub, 120) || null,
          clean(profile.email, 254).toLowerCase(),
          clean(profile.name, 120) || null,
          clean(profile.picture, 500) || null,
          clean(tokenJson.scope, 2000) || CLASSROOM_SCOPES.join(" "),
          accessEnc,
          refreshEnc,
          expiresAt,
          now,
          now,
          existing?.last_synced_at || null
        );

        audit(user.email, "classroom_connected", profile.email, {
          scope: tokenJson.scope || "",
        });
        redirect(res, "/classrooms?classroom_status=connected");
        return true;
      } catch {
        redirect(res, "/classrooms?classroom_error=oauth_failed");
        return true;
      }
    }

    if (pathname === "/api/classroom/disconnect" && req.method === "POST") {
      if (!checkOrigin(req)) {
        send(res, 403, { error: "Invalid origin" });
        return true;
      }
      const conn = getConnection();
      const tokenToRevoke =
        decryptText(conn?.refresh_token_enc, signingSecret) ||
        decryptText(conn?.access_token_enc, signingSecret);
      if (tokenToRevoke) {
        try {
          await fetch("https://oauth2.googleapis.com/revoke", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token: tokenToRevoke }),
            signal: AbortSignal.timeout(5000),
          });
        } catch {}
      }
      db.prepare(
        "UPDATE oauth_connections SET access_token_enc='', refresh_token_enc='', expires_at=0, status='disconnected', last_error=NULL, updated_at=? WHERE provider='google_classroom'"
      ).run(new Date().toISOString());
      audit(user.email, "classroom_disconnected", conn?.email || null);
      send(res, 200, { ok: true, status: publicStatus() });
      return true;
    }

    if (pathname === "/api/classroom/sync" && req.method === "POST") {
      if (!checkOrigin(req)) {
        send(res, 403, { error: "Invalid origin" });
        return true;
      }
      if (limited(req, "classroom_sync", 15)) {
        send(res, 429, { error: "Too many sync requests. Please wait a minute." });
        return true;
      }
      try {
        const result = await syncClassrooms(user.email);
        send(res, 200, result);
      } catch (err) {
        send(res, err.status || 500, {
          error: err.message || "Failed to synchronize Google Classrooms.",
          code: err.code || null,
        });
      }
      return true;
    }

    if (pathname === "/api/classrooms" && req.method === "GET") {
      send(res, 200, listClassrooms(url));
      return true;
    }

    if (pathname === "/api/classrooms/mapping" && req.method === "PATCH") {
      if (!checkOrigin(req)) {
        send(res, 403, { error: "Invalid origin" });
        return true;
      }
      const v = await body(req);
      const courseId = clean(v?.courseId, 120);
      const googleStudentId = clean(v?.googleStudentId, 120);
      const localStudentLabel = clean(v?.localStudentLabel, 120);
      const subject = clean(v?.subject, 120);
      if (!courseId) {
        send(res, 400, { error: "courseId is required." });
        return true;
      }
      if (subject) {
        db.prepare("UPDATE classrooms SET subject=? WHERE course_id=?").run(subject, courseId);
      }
      if (googleStudentId) {
        db.prepare(
          "UPDATE classroom_students SET local_student_label=? WHERE course_id=? AND google_student_id=?"
        ).run(localStudentLabel || null, courseId, googleStudentId);
      }
      audit(user.email, "classroom_mapping_updated", courseId, {
        googleStudentId,
        localStudentLabel,
        subject,
      });
      send(res, 200, { ok: true });
      return true;
    }

    send(res, 404, { error: "Classroom endpoint not found." });
    return true;
  };
}
