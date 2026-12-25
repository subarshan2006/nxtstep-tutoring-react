import { useCallback, useEffect, useState } from "react";

const CLASSROOM_ERRORS = {
  not_configured: "Google OAuth client credentials are not configured on the server.",
  cancelled: "Google Classroom authorization was cancelled.",
  rate_limited: "Too many Classroom authorization attempts. Please wait a minute.",
  invalid_state: "Classroom authorization session expired. Please try again.",
  oauth_failed: "Could not complete Google Classroom authorization. Please try again.",
};

function formatTime(iso) {
  if (!iso) return "Never";
  const d = new Date(iso);
  return isNaN(d.valueOf()) ? "—" : d.toLocaleString();
}

export default function ClassroomConnect({ request }) {
  const [conn, setConn] = useState(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [classroomsData, setClassroomsData] = useState({
    summary: {
      totalClassrooms: 0,
      activeClassrooms: 0,
      mappedStudents: 0,
      totalMaterials: 0,
      totalAssessments: 0,
      lastSyncedAt: null,
    },
    pagination: { page: 1, pageSize: 12, total: 0, totalPages: 1 },
    rows: [],
  });
  const [loadingRows, setLoadingRows] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState({ type: "", text: "" });
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState(null);
  const [editing, setEditing] = useState(null);
  const [savingMap, setSavingMap] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const data = await request("/api/classroom/status");
      setConn(data);
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setLoadingStatus(false);
    }
  }, [request]);

  const loadClassrooms = useCallback(async () => {
    setLoadingRows(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: "10",
        state: stateFilter,
      });
      if (search.trim()) params.set("search", search.trim());
      const data = await request(`/api/classrooms?${params.toString()}`);
      setClassroomsData(data);
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setLoadingRows(false);
    }
  }, [request, page, stateFilter, search]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errCode = params.get("classroom_error");
    const statusParam = params.get("classroom_status");
    if (errCode) {
      setNotice({ type: "error", text: CLASSROOM_ERRORS[errCode] || CLASSROOM_ERRORS.oauth_failed });
      params.delete("classroom_error");
    } else if (statusParam === "connected") {
      setNotice({
        type: "success",
        text: "Google Classroom account connected. Click 'Sync Classrooms' to fetch your courses and students.",
      });
      params.delete("classroom_status");
    }
    if (errCode || statusParam) {
      const cleanUrl = window.location.pathname + (params.toString() ? "?" + params.toString() : "");
      window.history.replaceState({}, "", cleanUrl);
    }
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    loadClassrooms();
  }, [loadClassrooms]);

  async function syncNow() {
    setSyncing(true);
    setNotice({ type: "", text: "" });
    try {
      const res = await request("/api/classroom/sync", { method: "POST" });
      const warnText = res.warnings?.length ? ` (${res.warnings.length} partial warning: ${res.warnings[0]})` : "";
      setNotice({
        type: "success",
        text: `Synchronized ${res.syncedCourses} Google Classroom${res.syncedCourses === 1 ? "" : "s"}${warnText}.`,
      });
      setPage(1);
      await Promise.all([loadStatus(), loadClassrooms()]);
    } catch (err) {
      setNotice({ type: "error", text: err.message });
      await loadStatus();
    } finally {
      setSyncing(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect the Google Classroom account? Synced classroom history will stay in the database.")) {
      return;
    }
    setNotice({ type: "", text: "" });
    try {
      const res = await request("/api/classroom/disconnect", { method: "POST" });
      setConn(res.status);
      setNotice({ type: "success", text: "Google Classroom account disconnected." });
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    }
  }

  async function saveMapping(e) {
    e.preventDefault();
    if (!editing) return;
    setSavingMap(true);
    try {
      await request("/api/classrooms/mapping", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing),
      });
      setEditing(null);
      setNotice({ type: "success", text: "Classroom student mapping updated." });
      await loadClassrooms();
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setSavingMap(false);
    }
  }

  const { summary, pagination, rows } = classroomsData;
  const isConnected = Boolean(conn?.connected);
  const needsReconnect = conn?.status === "expired" || conn?.status === "error";

  return (
    <>
      <div className="staff-head">
        <span className="eyebrow">GOOGLE WORKSPACE</span>
        <h1>Google Classroom Connect</h1>
        <p>
          Connect the Google account managing your tutoring Classrooms to synchronize courses, student emails,
          materials, and coursework mappings.
        </p>
      </div>

      {notice.text ? (
        <div className={`staff-status ${notice.type || "success"} classroom-notice`} role="status">
          {notice.text}
        </div>
      ) : null}

      <section className="staff-card classroom-connect-card">
        {loadingStatus ? (
          <p>Checking Google Classroom connection…</p>
        ) : (
          <div className="classroom-connect-row">
            <div className="classroom-account-info">
              {conn?.picture ? (
                <img src={conn.picture} alt="" width="44" height="44" referrerPolicy="no-referrer" />
              ) : (
                <div className="classroom-account-icon">GC</div>
              )}
              <div>
                <div className="classroom-status-line">
                  <strong>{isConnected ? conn.name || conn.email : "Google Classroom not connected"}</strong>
                  <span className={`status-pill ${conn?.status || "disconnected"}`}>
                    {isConnected ? "Connected" : needsReconnect ? "Reconnect required" : "Not connected"}
                  </span>
                </div>
                <small>
                  {conn?.email ? `${conn.email} · ` : ""}
                  Last synchronized: {formatTime(conn?.lastSyncedAt)}
                </small>
                {conn?.lastError ? <p className="classroom-err-note">{conn.lastError}</p> : null}
              </div>
            </div>

            <div className="classroom-actions">
              {isConnected ? (
                <>
                  <button className="btn" type="button" onClick={syncNow} disabled={syncing}>
                    {syncing ? "Syncing…" : "Sync Classrooms"}
                  </button>
                  <a className="btn outline" href="/api/classroom/connect">
                    Reconnect / Switch
                  </a>
                  <button className="btn outline" type="button" onClick={disconnect}>
                    Disconnect
                  </button>
                </>
              ) : (
                <a className="btn" href="/api/classroom/connect">
                  {needsReconnect ? "Reconnect Google Classroom" : "Connect Google Classroom"}
                </a>
              )}
            </div>
          </div>
        )}
      </section>

      <div className="stats classroom-stats">
        <div>
          <span>Total Classrooms</span>
          <strong>{summary.totalClassrooms}</strong>
        </div>
        <div>
          <span>Active Classrooms</span>
          <strong>{summary.activeClassrooms}</strong>
        </div>
        <div>
          <span>Mapped Students</span>
          <strong>{summary.mappedStudents}</strong>
        </div>
        <div>
          <span>Materials / Assessments</span>
          <strong>
            {summary.totalMaterials} / {summary.totalAssessments}
          </strong>
        </div>
      </div>

      <div className="classroom-filters">
        <label>
          Search classrooms or students
          <input
            type="search"
            placeholder="Search by classroom name, ID, subject, student name or email…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label>
          Classroom status
          <select
            value={stateFilter}
            onChange={(e) => {
              setStateFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="ALL">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="ARCHIVED">Archived</option>
          </select>
        </label>
      </div>

      <div className="staff-card">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Classroom</th>
                <th>Subject</th>
                <th>Status</th>
                <th>Mapped Student(s)</th>
                <th>Materials</th>
                <th>Assessments</th>
                <th>Last Synced</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const isExpanded = expandedId === c.courseId;
                return (
                  <tr key={c.courseId}>
                    <td>
                      <div className="classroom-cell-title">
                        <strong>{c.name}</strong>
                        <small>ID: {c.courseId}</small>
                        {c.alternateLink ? (
                          <a
                            className="classroom-ext-link"
                            href={c.alternateLink}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Open in Classroom ↗
                          </a>
                        ) : null}
                      </div>
                    </td>
                    <td>{c.subject || c.section || "—"}</td>
                    <td>
                      <span className={`status-pill ${c.courseState === "ACTIVE" ? "connected" : "archived"}`}>
                        {c.courseState}
                      </span>
                    </td>
                    <td>
                      {c.students.length ? (
                        <div className="classroom-students-list">
                          {c.students.map((s) => (
                            <div className="classroom-student-item" key={s.googleStudentId}>
                              <strong>{s.localStudentLabel || s.studentName}</strong>
                              {s.localStudentLabel && s.localStudentLabel !== s.studentName ? (
                                <small>Google name: {s.studentName}</small>
                              ) : null}
                              <small>{s.studentEmail || "Email unavailable (check profile.emails scope)"}</small>
                              <small>Student ID: {s.googleStudentId}</small>
                              <button
                                className="btn-link"
                                type="button"
                                onClick={() =>
                                  setEditing({
                                    courseId: c.courseId,
                                    courseName: c.name,
                                    googleStudentId: s.googleStudentId,
                                    googleStudentName: s.studentName,
                                    localStudentLabel: s.localStudentLabel || s.studentName,
                                    subject: c.subject || "",
                                  })
                                }
                              >
                                Edit mapping
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="muted-text">No enrolled students</span>
                      )}
                    </td>
                    <td>{c.materials.length}</td>
                    <td>{c.assessments.length}</td>
                    <td>{formatTime(c.lastSyncedAt)}</td>
                    <td>
                      <button
                        className="btn-link"
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : c.courseId)}
                      >
                        {isExpanded ? "Hide details" : "View details"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {loadingRows ? <div className="empty">Loading classrooms…</div> : null}
        {!loadingRows && !rows.length ? (
          <div className="empty">
            {isConnected
              ? "No classrooms found matching your filter. Click 'Sync Classrooms' to refresh from Google Classroom."
              : "Connect your Google Classroom account above to synchronize and view your tutoring classrooms."}
          </div>
        ) : null}

        {pagination.totalPages > 1 ? (
          <div className="classroom-pagination">
            <button
              className="btn outline"
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span>
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
            </span>
            <button
              className="btn outline"
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        ) : null}
      </div>

      {expandedId ? (() => {
        const selected = rows.find((r) => r.courseId === expandedId);
        if (!selected) return null;
        return (
          <section className="staff-card classroom-detail-panel">
            <div className="classroom-detail-head">
              <div>
                <span className="eyebrow">CLASSROOM DETAILS</span>
                <h3>{selected.name}</h3>
                <p>
                  Course ID: <code>{selected.courseId}</code> · Subject: {selected.subject || "—"}
                </p>
              </div>
              <button className="btn outline" type="button" onClick={() => setExpandedId(null)}>
                Close
              </button>
            </div>
            <div className="classroom-detail-grid">
              <div>
                <h4>Recent Materials ({selected.materials.length})</h4>
                {selected.materials.length ? (
                  <ul className="classroom-item-list">
                    {selected.materials.map((m) => (
                      <li key={m.id}>
                        <strong>{m.title}</strong>
                        <small>
                          {m.state} · Updated {formatTime(m.updateTime)}
                        </small>
                        {m.alternateLink ? (
                          <a href={m.alternateLink} target="_blank" rel="noopener noreferrer">
                            View material ↗
                          </a>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted-text">No materials synced yet.</p>
                )}
              </div>
              <div>
                <h4>Recent Assessments / Coursework ({selected.assessments.length})</h4>
                {selected.assessments.length ? (
                  <ul className="classroom-item-list">
                    {selected.assessments.map((a) => (
                      <li key={a.id}>
                        <strong>{a.title}</strong>
                        <small>
                          {a.workType}
                          {a.maxPoints !== null ? ` · ${a.maxPoints} pts` : ""}
                          {a.dueDate ? ` · Due ${a.dueDate}` : ""}
                        </small>
                        {a.alternateLink ? (
                          <a href={a.alternateLink} target="_blank" rel="noopener noreferrer">
                            View coursework ↗
                          </a>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted-text">No assessments synced yet.</p>
                )}
              </div>
            </div>
          </section>
        );
      })() : null}

      {editing ? (
        <div className="classroom-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="editMapTitle">
          <form className="staff-card classroom-modal" onSubmit={saveMapping}>
            <h3 id="editMapTitle">Edit Student &amp; Subject Mapping</h3>
            <p>
              Classroom: <strong>{editing.courseName}</strong>
              <br />
              Google Student: {editing.googleStudentName} ({editing.googleStudentId})
            </p>
            <label>
              NxtStep Student Name (local mapping)
              <input
                value={editing.localStudentLabel}
                maxLength={120}
                onChange={(e) => setEditing((prev) => ({ ...prev, localStudentLabel: e.target.value }))}
                required
              />
            </label>
            <label>
              Subject
              <input
                value={editing.subject}
                maxLength={120}
                onChange={(e) => setEditing((prev) => ({ ...prev, subject: e.target.value }))}
              />
            </label>
            <div className="classroom-actions">
              <button className="btn" type="submit" disabled={savingMap}>
                {savingMap ? "Saving…" : "Save mapping"}
              </button>
              <button className="btn outline" type="button" onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
