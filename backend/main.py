import os
from datetime import datetime
from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sklearn.ensemble import RandomForestClassifier
import joblib
import numpy as np

from database import SessionLocal, init_db, Doctor, Patient, VitalReading, Prediction, Alert

app = FastAPI(title="VitalGuard AI Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize tables & seed doctors/patients
init_db()

LABEL_MAP = {0: "Normal", 1: "Warning", 2: "Critical"}


def load_or_train_model():
    if os.path.exists("model.pkl"):
        try:
            return joblib.load("model.pkl")
        except Exception:
            pass

    rng = np.random.default_rng(42)
    # Normal (0)
    normal = np.column_stack([
        rng.normal(74, 8, 400), rng.normal(98, 1, 400),
        rng.normal(36.7, 0.3, 400), rng.normal(28, 10, 400),
    ])
    # Warning (1)
    warning = np.column_stack([
        rng.normal(104, 8, 400), rng.normal(93.5, 1.2, 400),
        rng.normal(37.9, 0.3, 400), rng.normal(72, 8, 400),
    ])
    # Critical (2)
    critical = np.column_stack([
        rng.normal(125, 10, 400), rng.normal(88.5, 2.0, 400),
        rng.normal(38.9, 0.5, 400), rng.normal(88, 6, 400),
    ])

    X = np.vstack([normal, warning, critical])
    y = np.array([0] * 400 + [1] * 400 + [2] * 400)
    clf = RandomForestClassifier(n_estimators=50, random_state=42)
    clf.fit(X, y)
    joblib.dump(clf, "model.pkl")
    return clf


# Load trained Random Forest model (or auto-train on startup if missing)
model = load_or_train_model()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


class VitalInput(BaseModel):
    patient_id: str
    heart_rate: float
    spo2: float
    temp: float
    stress: float


class ThresholdUpdate(BaseModel):
    maxHr: float
    minSpo2: float
    maxTemp: float
    maxStress: float


class AvailabilityUpdate(BaseModel):
    isAvailable: bool


@app.get("/")
def root():
    return {"message": "VitalGuard AI Backend is running!"}


# 1. Get all doctors & their availability
@app.get("/doctors")
def get_doctors(db: Session = Depends(get_db)):
    doctors = db.query(Doctor).all()
    return [
        {
            "id": d.id,
            "name": d.name,
            "specialty": d.specialty,
            "isAvailable": d.is_available,
        }
        for d in doctors
    ]


# 2. Toggle a doctor's availability (triggers automatic failover to backup doctor)
@app.put("/doctors/{doctor_id}/availability")
def update_doctor_availability(doctor_id: str, data: AvailabilityUpdate, db: Session = Depends(get_db)):
    doc = db.query(Doctor).filter(Doctor.id == doctor_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Doctor not found")
    doc.is_available = data.isAvailable
    db.commit()
    return {"id": doc.id, "name": doc.name, "isAvailable": doc.is_available}


# 3. Get all patients with their consulted & backup doctors
@app.get("/patients")
def get_patients(db: Session = Depends(get_db)):
    patients = db.query(Patient).all()
    doctors = {d.id: d for d in db.query(Doctor).all()}

    result = []
    for p in patients:
        primary = doctors.get(p.primary_doctor_id)
        backup = doctors.get(p.backup_doctor_id)
        result.append({
            "id": p.id,
            "name": p.name,
            "ageGender": p.age_gender,
            "primaryDoctor": {
                "id": primary.id,
                "name": primary.name,
                "specialty": primary.specialty,
                "isAvailable": primary.is_available,
            } if primary else None,
            "backupDoctor": {
                "id": backup.id,
                "name": backup.name,
                "specialty": backup.specialty,
                "isAvailable": backup.is_available,
            } if backup else None,
            "baseline": {
                "hr": p.baseline_hr,
                "spo2": p.baseline_spo2,
                "temp": p.baseline_temp,
                "stress": p.baseline_stress,
            },
            "thresholds": {
                "maxHr": p.max_hr,
                "minSpo2": p.min_spo2,
                "maxTemp": p.max_temp,
                "maxStress": p.max_stress,
            },
        })
    return result


# 4. Update custom thresholds
@app.put("/patients/{patient_id}/thresholds")
def update_thresholds(patient_id: str, data: ThresholdUpdate, db: Session = Depends(get_db)):
    patient = db.query(Patient).filter(Patient.id == patient_id).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    patient.max_hr = data.maxHr
    patient.min_spo2 = data.minSpo2
    patient.max_temp = data.maxTemp
    patient.max_stress = data.maxStress
    db.commit()
    return {"status": "updated", "patient_id": patient_id}


# 5. Ingest vitals -> ML Prediction -> Smart Doctor Escalation Alert
@app.post("/vitals")
def ingest_vitals(data: VitalInput, db: Session = Depends(get_db)):
    patient = db.query(Patient).filter(Patient.id == data.patient_id).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    reading = VitalReading(
        patient_id=data.patient_id,
        heart_rate=data.heart_rate,
        spo2=data.spo2,
        temp=data.temp,
        stress=data.stress,
    )
    db.add(reading)

    # Random Forest classification
    features = np.array([[data.heart_rate, data.spo2, data.temp, data.stress]])
    pred_class = int(model.predict(features)[0])
    confidence = float(np.max(model.predict_proba(features)[0])) * 100
    ml_status = LABEL_MAP[pred_class]

    # Personalized EWS & condition checks
    ews = 0
    conditions = []
    if data.heart_rate > patient.max_hr:
        ews += 3
        conditions.append("Tachycardia")
    elif data.heart_rate < 55:
        ews += 3
        conditions.append("Bradycardia")
    if data.spo2 < patient.min_spo2:
        ews += 3
        conditions.append("Hypoxemia")
    if data.temp > patient.max_temp:
        ews += 2
        conditions.append("Fever")
    if data.stress > patient.max_stress:
        ews += 2
        conditions.append("High Stress")

    final_status = "Critical" if (ml_status == "Critical" or ews >= 6) else (
        "Warning" if (ml_status == "Warning" or ews >= 3) else "Normal"
    )

    prediction = Prediction(
        patient_id=data.patient_id,
        ews=ews,
        status=final_status,
        confidence=round(confidence, 1),
        conditions=", ".join(conditions),
    )
    db.add(prediction)

    # Smart Alert Routing: Check if Primary Doctor is available; if not, escalate to Backup Doctor
    notified_doc_name = None
    escalated = False
    if final_status != "Normal":
        primary_doc = db.query(Doctor).filter(Doctor.id == patient.primary_doctor_id).first()
        backup_doc = db.query(Doctor).filter(Doctor.id == patient.backup_doctor_id).first()
        cond_text = ", ".join(conditions) if conditions else "ML Anomaly Detected"

        if primary_doc and primary_doc.is_available:
            notified_doc_name = primary_doc.name
            routing_note = f"Notified {primary_doc.name}"
        elif backup_doc:
            notified_doc_name = backup_doc.name
            escalated = True
            primary_name = primary_doc.name if primary_doc else "Primary Doctor"
            routing_note = f"ESCALATED: {primary_name} unavailable → Alerted {backup_doc.name} ({backup_doc.specialty})"
        else:
            notified_doc_name = "On-Call Emergency Team"
            escalated = True
            routing_note = "ESCALATED: Alerted On-Call Emergency Team"

        alert = Alert(
            patient_id=data.patient_id,
            severity=final_status,
            notified_doctor=notified_doc_name,
            escalated=escalated,
            message=f"{patient.name} — {cond_text} (EWS: {ews}) | {routing_note}",
        )
        db.add(alert)

    db.commit()

    return {
        "patient_id": data.patient_id,
        "status": final_status,
        "ews": ews,
        "confidence": round(confidence, 1),
        "conditions": conditions,
        "notified_doctor": notified_doc_name,
        "escalated": escalated,
    }


# 6. Fetch live dashboard data
@app.get("/patients/{patient_id}/dashboard")
def get_dashboard(patient_id: str, db: Session = Depends(get_db)):
    readings = (
        db.query(VitalReading)
        .filter(VitalReading.patient_id == patient_id)
        .order_by(VitalReading.id.desc())
        .limit(15)
        .all()
    )
    readings.reverse()

    latest_pred = (
        db.query(Prediction)
        .filter(Prediction.patient_id == patient_id)
        .order_by(Prediction.id.desc())
        .first()
    )

    alerts = (
        db.query(Alert)
        .filter(Alert.patient_id == patient_id)
        .order_by(Alert.id.desc())
        .limit(12)
        .all()
    )

    latest_reading = readings[-1] if readings else None

    return {
        "latest": {
            "heartRate": round(latest_reading.heart_rate) if latest_reading else 72,
            "spo2": round(latest_reading.spo2) if latest_reading else 98,
            "temp": round(latest_reading.temp, 1) if latest_reading else 36.7,
            "stress": round(latest_reading.stress) if latest_reading else 25,
            "ews": latest_pred.ews if latest_pred else 0,
            "status": latest_pred.status if latest_pred else "Normal",
            "confidence": latest_pred.confidence if latest_pred else 99.0,
            "conditions": latest_pred.conditions.split(", ") if (latest_pred and latest_pred.conditions) else [],
        },
        "history": {
            "labels": [r.timestamp.strftime("%H:%M:%S") for r in readings],
            "heartRate": [round(r.heart_rate) for r in readings],
            "spo2": [round(r.spo2) for r in readings],
            "temp": [round(r.temp, 1) for r in readings],
            "stress": [round(r.stress) for r in readings],
        },
        "alerts": [
            {
                "id": a.id,
                "time": a.timestamp.strftime("%H:%M:%S"),
                "severity": a.severity,
                "notifiedDoctor": a.notified_doctor,
                "escalated": a.escalated,
                "message": a.message,
            }
            for a in alerts
        ],
    }


# 7. Generate Personalized Clinical Report under the Consulted Doctor
@app.get("/patients/{patient_id}/report")
def get_patient_report(patient_id: str, db: Session = Depends(get_db)):
    patient = db.query(Patient).filter(Patient.id == patient_id).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    primary_doc = db.query(Doctor).filter(Doctor.id == patient.primary_doctor_id).first()
    backup_doc = db.query(Doctor).filter(Doctor.id == patient.backup_doctor_id).first()
    readings = db.query(VitalReading).filter(VitalReading.patient_id == patient_id).all()
    alerts = db.query(Alert).filter(Alert.patient_id == patient_id).all()
    latest_pred = (
        db.query(Prediction)
        .filter(Prediction.patient_id == patient_id)
        .order_by(Prediction.id.desc())
        .first()
    )

    total_readings = len(readings)
    avg_hr = round(sum(r.heart_rate for r in readings) / total_readings, 1) if total_readings else patient.baseline_hr
    max_hr = round(max(r.heart_rate for r in readings), 1) if total_readings else patient.baseline_hr
    avg_spo2 = round(sum(r.spo2 for r in readings) / total_readings, 1) if total_readings else patient.baseline_spo2
    min_spo2 = round(min(r.spo2 for r in readings), 1) if total_readings else patient.baseline_spo2
    avg_temp = round(sum(r.temp for r in readings) / total_readings, 1) if total_readings else patient.baseline_temp
    avg_stress = round(sum(r.stress for r in readings) / total_readings, 1) if total_readings else patient.baseline_stress

    critical_count = sum(1 for a in alerts if a.severity == "Critical")
    warning_count = sum(1 for a in alerts if a.severity == "Warning")
    escalated_count = sum(1 for a in alerts if a.escalated)

    if critical_count > 0:
        recommendation = "Immediate physician review recommended due to recorded Critical deterioration episodes."
    elif warning_count > 0:
        recommendation = "Continue close observation; mild multi-parameter drift detected above personalized baseline."
    else:
        recommendation = "Patient vitals remain stable within personalized baseline limits. Routine monitoring advised."

    return {
        "generatedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "patient": {
            "id": patient.id,
            "name": patient.name,
            "ageGender": patient.age_gender,
        },
        "consultedDoctor": {
            "name": primary_doc.name if primary_doc else "Unassigned",
            "specialty": primary_doc.specialty if primary_doc else "",
            "isAvailable": primary_doc.is_available if primary_doc else False,
        },
        "backupDoctor": {
            "name": backup_doc.name if backup_doc else "On-Call Team",
            "specialty": backup_doc.specialty if backup_doc else "",
        },
        "summary": {
            "totalReadings": total_readings,
            "avgHr": avg_hr,
            "maxHr": max_hr,
            "avgSpo2": avg_spo2,
            "minSpo2": min_spo2,
            "avgTemp": avg_temp,
            "avgStress": avg_stress,
            "criticalAlerts": critical_count,
            "warningAlerts": warning_count,
            "escalatedAlerts": escalated_count,
            "latestStatus": latest_pred.status if latest_pred else "Normal",
            "latestConfidence": latest_pred.confidence if latest_pred else 99.0,
        },
        "recommendation": recommendation,
    }