import React, { useState, useEffect, useRef } from "react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from "chart.js";
import { Line } from "react-chartjs-2";
import {
  Heart,
  Activity,
  Thermometer,
  Brain,
  AlertTriangle,
  LogOut,
  Users,
  Sliders,
  Download,
  ShieldAlert,
  ChevronRight,
  Stethoscope,
  Pause,
  Play,
  FileText,
  UserCheck,
  UserX,
  Printer,
} from "lucide-react";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend, Filler);

const API_BASE = (import.meta.env.VITE_API_URL || "https://vitalguard-ai-backend-skl9.onrender.com").replace(/\/+$/, "");

const smoothStep = (current, target, maxStep, minVal, maxVal, decimals = 0) => {
  const diff = target - current;
  const move = Math.max(-maxStep, Math.min(maxStep, diff * 0.35));
  const noise = (Math.random() - 0.5) * maxStep;
  const next = Math.max(minVal, Math.min(maxVal, current + move + noise));
  return decimals ? Number(next.toFixed(decimals)) : Math.round(next);
};

export default function App() {
  const [role, setRole] = useState(null);
  const [patients, setPatients] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [selectedId, setSelectedId] = useState("P-1042");
  const [showModal, setShowModal] = useState(false);
  const [reportData, setReportData] = useState(null);
  const [apiError, setApiError] = useState(false);

  const [simMode, setSimMode] = useState("stable");
  const [isPaused, setIsPaused] = useState(false);

  const [vitals, setVitals] = useState({
    heartRate: 72,
    spo2: 98,
    temp: 36.7,
    stress: 25,
    ews: 0,
    status: "Normal",
    confidence: 99.0,
    conditions: [],
  });

  const vitalsRef = useRef(vitals);
  vitalsRef.current = vitals;

  const [history, setHistory] = useState({
    labels: [],
    heartRate: [],
    spo2: [],
    temp: [],
    stress: [],
  });

  const [alerts, setAlerts] = useState([]);
  const [draftThresholds, setDraftThresholds] = useState({
    maxHr: 105,
    minSpo2: 94,
    maxTemp: 37.8,
    maxStress: 75,
  });

  const activePatient = patients.find((p) => p.id === selectedId) || patients[0];

  const fetchPatientsAndDoctors = async () => {
    try {
      const [pRes, dRes] = await Promise.all([
        fetch(`${API_BASE}/patients`),
        fetch(`${API_BASE}/doctors`),
      ]);
      if (!pRes.ok || !dRes.ok) throw new Error("API error");
      setPatients(await pRes.json());
      setDoctors(await dRes.json());
      setApiError(false);
    } catch {
      setApiError(true);
    }
  };

  const fetchDashboard = async (patientId) => {
    try {
      const res = await fetch(`${API_BASE}/patients/${patientId}/dashboard`);
      if (!res.ok) throw new Error("Dashboard error");
      const data = await res.json();
      setVitals(data.latest);
      setHistory(data.history);
      setAlerts(data.alerts);
      setApiError(false);
    } catch {
      setApiError(true);
    }
  };

  useEffect(() => {
    fetchPatientsAndDoctors();
  }, []);

  useEffect(() => {
    if (!activePatient) return;
    setDraftThresholds(activePatient.thresholds);
    setSimMode("stable");
    fetchDashboard(activePatient.id);
  }, [selectedId, patients.length]);

  // Keep refreshing dashboard from DB every 3s even when browser simulator is paused (for Kaggle CSV streamer)
  useEffect(() => {
    if (!role || !activePatient || !isPaused) return;
    const poll = setInterval(() => fetchDashboard(activePatient.id), 3000);
    return () => clearInterval(poll);
  }, [role, activePatient, isPaused]);

  // Stream live vitals to FastAPI -> Random Forest Model -> SQLite DB every 3s
  useEffect(() => {
    if (!role || !activePatient || isPaused) return;

    const sendReading = async () => {
      const b = activePatient.baseline;
      const t = activePatient.thresholds;
      const prev = vitalsRef.current;

      const targetHr = simMode === "critical" ? t.maxHr + 15 : b.hr;
      const targetSpo2 = simMode === "critical" ? t.minSpo2 - 4 : b.spo2;
      const targetTemp = simMode === "critical" ? t.maxTemp + 0.8 : b.temp;
      const targetStress = simMode === "critical" ? t.maxStress + 14 : b.stress;

      const nextHr = smoothStep(prev.heartRate, targetHr, simMode === "critical" ? 6 : 2, 50, 145);
      const nextSpo2 = smoothStep(prev.spo2, targetSpo2, 1, 85, 100);
      const nextTemp = smoothStep(prev.temp, targetTemp, 0.2, 35.8, 40.2, 1);
      const nextStress = smoothStep(prev.stress, targetStress, simMode === "critical" ? 6 : 2, 10, 98);

      try {
        await fetch(`${API_BASE}/vitals`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            patient_id: activePatient.id,
            heart_rate: nextHr,
            spo2: nextSpo2,
            temp: nextTemp,
            stress: nextStress,
          }),
        });
        await fetchDashboard(activePatient.id);
      } catch {
        setApiError(true);
      }
    };

    const interval = setInterval(sendReading, 3000);
    return () => clearInterval(interval);
  }, [role, activePatient, simMode, isPaused]);

  const handleSaveThresholds = async (e) => {
    e.preventDefault();
    try {
      await fetch(`${API_BASE}/patients/${activePatient.id}/thresholds`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          maxHr: Number(draftThresholds.maxHr),
          minSpo2: Number(draftThresholds.minSpo2),
          maxTemp: Number(draftThresholds.maxTemp),
          maxStress: Number(draftThresholds.maxStress),
        }),
      });
      await fetchPatientsAndDoctors();
      setShowModal(false);
    } catch {
      alert("Could not save thresholds. Check that FastAPI is running.");
    }
  };

  const handleToggleDoctorAvailability = async (doctor) => {
    try {
      await fetch(`${API_BASE}/doctors/${doctor.id}/availability`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isAvailable: !doctor.isAvailable }),
      });
      await fetchPatientsAndDoctors();
    } catch {
      alert("Could not update doctor availability.");
    }
  };

  const handleOpenReport = async () => {
    try {
      const res = await fetch(`${API_BASE}/patients/${activePatient.id}/report`);
      if (!res.ok) throw new Error("Report error");
      setReportData(await res.json());
    } catch {
      alert("Could not load personalized report.");
    }
  };

  const handleDownloadCSV = () => {
    const docName = activePatient.primaryDoctor?.name || "Unassigned";
    const rows = [
      [`VitalGuard AI Clinical Export - ${activePatient.name} (${activePatient.id}) - Consulted Doctor: ${docName}`],
      ["Timestamp", "Heart Rate (bpm)", "SpO2 (%)", "Temperature (C)", "Stress Index"],
    ];
    history.labels.forEach((time, i) => {
      rows.push([time, history.heartRate[i], history.spo2[i], history.temp[i], history.stress[i]]);
    });
    const csvContent = "data:text/csv;charset=utf-8," + rows.map((r) => r.join(",")).join("\n");
    const link = document.createElement("a");
    link.href = encodeURI(csvContent);
    link.download = `${activePatient.id}_${role.toLowerCase()}_vitals.csv`;
    link.click();
  };

  if (!role) {
    return (
      <div className="login-wrapper">
        <div className="login-card">
          <div className="login-logo">
            <Stethoscope size={28} />
          </div>
          <h1 className="login-title">VitalGuard AI</h1>
          <p className="login-sub">Continuous Patient Health Monitoring & Smart Doctor Escalation</p>

          {apiError && (
            <p style={{ color: "#ef4444", fontSize: 13, marginBottom: 14 }}>
              Backend offline — start FastAPI on port 8000.
            </p>
          )}

          {patients.length > 0 && (
            <div style={{ marginBottom: 16, textAlign: "left" }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: "#64748b", display: "block", marginBottom: 6 }}>
                Select Patient Profile (for Patient / Caregiver Login)
              </label>
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                style={{
                  width: "100%",
                  padding: "10px 12px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 14,
                  backgroundColor: "#fff",
                }}
              >
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.id}) — {p.primaryDoctor?.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {["Doctor", "Caregiver", "Patient"].map((r) => (
            <button key={r} className="role-btn" onClick={() => setRole(r)}>
              <span>Continue as {r}</span>
              <ChevronRight size={18} />
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (!activePatient) {
    return <div style={{ padding: 40, fontFamily: "sans-serif" }}>Loading patient records from database...</div>;
  }

  const primaryDoc = activePatient.primaryDoctor;
  const backupDoc = activePatient.backupDoctor;

  const chartData = {
    labels: history.labels,
    datasets: [
      {
        label: "Heart Rate (bpm)",
        data: history.heartRate,
        borderColor: "#ef4444",
        backgroundColor: "rgba(239, 68, 68, 0.08)",
        fill: true,
        tension: 0.35,
      },
      {
        label: "SpO2 (%)",
        data: history.spo2,
        borderColor: "#2563eb",
        backgroundColor: "rgba(37, 99, 235, 0.06)",
        fill: true,
        tension: 0.35,
      },
    ],
  };

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    scales: {
      y: { min: 40, max: 140, ticks: { stepSize: 20 } },
    },
    plugins: { legend: { position: "top" } },
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div>
          <div className="brand">
            <Stethoscope size={22} color="#3b82f6" />
            <span>VitalGuard AI</span>
          </div>

          <div className="nav-section-title">Role</div>
          <div className="nav-btn active">
            <Users size={16} />
            <span>{role} Portal</span>
          </div>

          {(role === "Doctor" || role === "Caregiver") && (
            <>
              <div className="nav-section-title">Monitored Patients</div>
              {patients.map((p) => (
                <button
                  key={p.id}
                  className={`patient-item ${p.id === selectedId ? "selected" : ""}`}
                  onClick={() => setSelectedId(p.id)}
                >
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: "#94a3b8" }}>
                    {p.id} • {p.primaryDoctor?.name}
                  </div>
                </button>
              ))}
            </>
          )}

          {role === "Doctor" && doctors.length > 0 && (
            <>
              <div className="nav-section-title" style={{ marginTop: 18 }}>
                Doctor On-Call Status
              </div>
              {doctors.map((doc) => (
                <div
                  key={doc.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 10px",
                    marginBottom: 6,
                    borderRadius: 8,
                    background: "rgba(255,255,255,0.05)",
                    fontSize: 12,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, color: "#f8fafc" }}>{doc.name}</div>
                    <div style={{ fontSize: 11, color: doc.isAvailable ? "#4ade80" : "#f87171" }}>
                      {doc.isAvailable ? "● Available" : "● Unavailable"}
                    </div>
                  </div>
                  <button
                    onClick={() => handleToggleDoctorAvailability(doc)}
                    title="Toggle Availability"
                    style={{
                      background: doc.isAvailable ? "#166534" : "#991b1b",
                      color: "#fff",
                      border: "none",
                      borderRadius: 6,
                      padding: "4px 8px",
                      cursor: "pointer",
                      fontSize: 11,
                    }}
                  >
                    {doc.isAvailable ? <UserCheck size={13} /> : <UserX size={13} />}
                  </button>
                </div>
              ))}
            </>
          )}
        </div>

        <button className="logout-btn" onClick={() => setRole(null)}>
          <LogOut size={16} />
          <span>Sign Out</span>
        </button>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 700 }}>{activePatient.name}</h1>
            <p style={{ fontSize: 13, color: "#64748b" }}>
              ID: {activePatient.id} • {activePatient.ageGender} • Consulted:{" "}
              <strong>{primaryDoc?.name}</strong>{" "}
              <span style={{ color: primaryDoc?.isAvailable ? "#16a34a" : "#dc2626", fontWeight: 600 }}>
                ({primaryDoc?.isAvailable ? "Available" : `Unavailable → Backup: ${backupDoc?.name}`})
              </span>
            </p>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div className="live-pill">
              <span className="pulse-dot" style={{ animationPlayState: isPaused ? "paused" : "running" }} />
              {isPaused ? "Paused" : "Live AI Stream"}
            </div>

            {role !== "Patient" && (
              <div className="mode-group">
                <button
                  className={`mode-btn ${simMode === "stable" ? "active" : ""}`}
                  onClick={() => setSimMode("stable")}
                >
                  Stable
                </button>
                <button
                  className={`mode-btn danger ${simMode === "critical" ? "active" : ""}`}
                  onClick={() => setSimMode("critical")}
                >
                  Simulate Alert
                </button>
              </div>
            )}

            <button className="btn-outline" onClick={() => setIsPaused((p) => !p)}>
              {isPaused ? <Play size={15} /> : <Pause size={15} />}
              {isPaused ? "Resume" : "Pause"}
            </button>

            <button className="btn-outline" onClick={handleOpenReport}>
              <FileText size={15} /> Patient Report
            </button>

            {role === "Doctor" && (
              <button className="btn-outline" onClick={() => setShowModal(true)}>
                <Sliders size={15} /> Thresholds
              </button>
            )}

            <button className="btn-primary" onClick={handleDownloadCSV}>
              <Download size={15} /> Export CSV
            </button>
          </div>
        </header>

        <div className={`status-banner ${vitals.status}`}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <ShieldAlert size={24} />
            <div>
              <div style={{ fontSize: 16, fontWeight: 700 }}>
                AI Classification: {vitals.status.toUpperCase()} ({vitals.confidence}% Confidence)
              </div>
              <div style={{ fontSize: 13, opacity: 0.9 }}>
                {vitals.conditions.length > 0
                  ? "Detected flags: " + vitals.conditions.join(" • ")
                  : "All multi-parameter vitals within personalized baseline."}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {vitals.conditions.map((c) => (
              <span key={c} className="condition-tag">
                {c}
              </span>
            ))}
            <div style={{ fontSize: 15, fontWeight: 700, marginLeft: 8 }}>
              EWS: {vitals.ews} / 10
            </div>
          </div>
        </div>

        <section className="vitals-grid">
          <VitalCard
            title="Heart Rate"
            value={`${vitals.heartRate} bpm`}
            baseline={`Baseline: ${activePatient.baseline.hr} bpm | Max: ${activePatient.thresholds.maxHr}`}
            icon={<Heart size={20} color="#ef4444" />}
            bg="#fef2f2"
          />
          <VitalCard
            title="SpO2"
            value={`${vitals.spo2} %`}
            baseline={`Baseline: ${activePatient.baseline.spo2}% | Min: ${activePatient.thresholds.minSpo2}%`}
            icon={<Activity size={20} color="#2563eb" />}
            bg="#eff6ff"
          />
          <VitalCard
            title="Body Temperature"
            value={`${Number(vitals.temp).toFixed(1)} °C`}
            baseline={`Baseline: ${activePatient.baseline.temp}°C | Max: ${activePatient.thresholds.maxTemp}°C`}
            icon={<Thermometer size={20} color="#d97706" />}
            bg="#fffbeb"
          />
          <VitalCard
            title="Stress Index (EDA)"
            value={`${vitals.stress} / 100`}
            baseline={`Baseline: ${activePatient.baseline.stress} | Max: ${activePatient.thresholds.maxStress}`}
            icon={<Brain size={20} color="#7c3aed" />}
            bg="#f5f3ff"
          />
        </section>

        <section className="split-grid">
          <div className="card">
            <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>
              Real-Time Vitals Trend (Database Stream)
            </h3>
            <div className="chart-container">
              <Line data={chartData} options={chartOptions} />
            </div>
          </div>

          <div className="card">
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
              <AlertTriangle size={18} color="#f59e0b" />
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Alert & Escalation Log</h3>
            </div>
            <div style={{ height: 310, overflowY: "auto" }}>
              {alerts.length === 0 ? (
                <p style={{ fontSize: 13, color: "#64748b" }}>No alerts recorded yet for this patient.</p>
              ) : (
                alerts.map((a) => (
                  <div key={a.id} className={`alert-row ${a.severity}`}>
                    <div style={{ fontSize: 11, color: "#64748b", marginBottom: 3, display: "flex", justifyContent: "space-between" }}>
                      <span>
                        {a.time} • <strong>{a.severity}</strong>
                      </span>
                      {a.escalated && (
                        <span style={{ color: "#dc2626", fontWeight: 700 }}>ESCALATED</span>
                      )}
                    </div>
                    <div style={{ fontWeight: 500, color: "#0f172a" }}>{a.message}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Personalized Clinical Report Modal */}
      {reportData && (
        <div className="modal-backdrop">
          <div className="modal-box" style={{ maxWidth: 540 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h3 style={{ fontSize: 18, fontWeight: 700 }}>Personalized Clinical Report</h3>
              <span style={{ fontSize: 12, color: "#64748b" }}>{reportData.generatedAt}</span>
            </div>

            <div style={{ background: "#f8fafc", padding: 14, borderRadius: 10, marginBottom: 14, fontSize: 13 }}>
              <div><strong>Patient:</strong> {reportData.patient.name} ({reportData.patient.id}) — {reportData.patient.ageGender}</div>
              <div style={{ marginTop: 4 }}>
                <strong>Consulted Doctor:</strong> {reportData.consultedDoctor.name} ({reportData.consultedDoctor.specialty})
              </div>
              <div style={{ marginTop: 4 }}>
                <strong>Backup On-Call Doctor:</strong> {reportData.backupDoctor.name} ({reportData.backupDoctor.specialty})
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 14, fontSize: 13 }}>
              <div style={{ padding: 10, border: "1px solid #e2e8f0", borderRadius: 8 }}>
                <div style={{ color: "#64748b" }}>Avg / Peak Heart Rate</div>
                <strong>{reportData.summary.avgHr} / {reportData.summary.maxHr} bpm</strong>
              </div>
              <div style={{ padding: 10, border: "1px solid #e2e8f0", borderRadius: 8 }}>
                <div style={{ color: "#64748b" }}>Avg / Min SpO2</div>
                <strong>{reportData.summary.avgSpo2}% / {reportData.summary.minSpo2}%</strong>
              </div>
              <div style={{ padding: 10, border: "1px solid #e2e8f0", borderRadius: 8 }}>
                <div style={{ color: "#64748b" }}>Avg Temp / Stress</div>
                <strong>{reportData.summary.avgTemp}°C / {reportData.summary.avgStress}</strong>
              </div>
              <div style={{ padding: 10, border: "1px solid #e2e8f0", borderRadius: 8 }}>
                <div style={{ color: "#64748b" }}>Alerts (Crit / Warn / Escalated)</div>
                <strong>{reportData.summary.criticalAlerts} / {reportData.summary.warningAlerts} / {reportData.summary.escalatedAlerts}</strong>
              </div>
            </div>

            <div style={{ background: "#eff6ff", borderLeft: "4px solid #2563eb", padding: 12, borderRadius: 6, fontSize: 13, marginBottom: 18 }}>
              <strong>Clinical AI Recommendation:</strong> {reportData.recommendation}
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button className="btn-outline" onClick={() => window.print()}>
                <Printer size={15} /> Print / Save PDF
              </button>
              <button className="btn-primary" onClick={() => setReportData(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Thresholds Modal */}
      {showModal && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>
              Set Thresholds — {activePatient.name}
            </h3>
            <p style={{ fontSize: 13, color: "#64748b", marginBottom: 18 }}>
              Saved directly to the database for this patient's profile.
            </p>
            <form onSubmit={handleSaveThresholds}>
              <div className="input-group">
                <label>Max Heart Rate (bpm)</label>
                <input
                  type="number"
                  value={draftThresholds.maxHr}
                  onChange={(e) => setDraftThresholds({ ...draftThresholds, maxHr: e.target.value })}
                />
              </div>
              <div className="input-group">
                <label>Min SpO2 (%)</label>
                <input
                  type="number"
                  value={draftThresholds.minSpo2}
                  onChange={(e) => setDraftThresholds({ ...draftThresholds, minSpo2: e.target.value })}
                />
              </div>
              <div className="input-group">
                <label>Max Temperature (°C)</label>
                <input
                  type="number"
                  step="0.1"
                  value={draftThresholds.maxTemp}
                  onChange={(e) => setDraftThresholds({ ...draftThresholds, maxTemp: e.target.value })}
                />
              </div>
              <div className="input-group">
                <label>Max Stress Index</label>
                <input
                  type="number"
                  value={draftThresholds.maxStress}
                  onChange={(e) => setDraftThresholds({ ...draftThresholds, maxStress: e.target.value })}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 20 }}>
                <button type="button" className="btn-outline" onClick={() => setShowModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Save to Database
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function VitalCard({ title, value, baseline, icon, bg }) {
  return (
    <div className="card">
      <div className="vital-header">
        <span style={{ fontSize: 13, fontWeight: 600, color: "#64748b" }}>{title}</span>
        <div className="vital-icon-box" style={{ backgroundColor: bg }}>
          {icon}
        </div>
      </div>
      <div className="vital-value">{value}</div>
      <div className="vital-baseline">{baseline}</div>
    </div>
  );
}