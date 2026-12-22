from datetime import datetime
from sqlalchemy import create_engine, Column, Integer, String, Float, Boolean, DateTime, ForeignKey
from sqlalchemy.orm import sessionmaker, declarative_base

DATABASE_URL = "sqlite:///./vitalguard.db"

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


# 1. DOCTOR Table (with live availability status)
class Doctor(Base):
    __tablename__ = "doctors"
    id = Column(String, primary_key=True, index=True)
    name = Column(String, nullable=False)
    specialty = Column(String, nullable=False)
    is_available = Column(Boolean, default=True)


# 2. PATIENT Table (linked to Primary & Backup Doctors)
class Patient(Base):
    __tablename__ = "patients"
    id = Column(String, primary_key=True, index=True)
    name = Column(String, nullable=False)
    age_gender = Column(String, nullable=False)
    primary_doctor_id = Column(String, ForeignKey("doctors.id"))
    backup_doctor_id = Column(String, ForeignKey("doctors.id"))
    baseline_hr = Column(Float, default=72.0)
    baseline_spo2 = Column(Float, default=98.0)
    baseline_temp = Column(Float, default=36.7)
    baseline_stress = Column(Float, default=25.0)
    max_hr = Column(Float, default=105.0)
    min_spo2 = Column(Float, default=94.0)
    max_temp = Column(Float, default=37.8)
    max_stress = Column(Float, default=75.0)


# 3. VITAL_READING Table
class VitalReading(Base):
    __tablename__ = "vital_readings"
    id = Column(Integer, primary_key=True, index=True)
    patient_id = Column(String, ForeignKey("patients.id"), index=True)
    heart_rate = Column(Float, nullable=False)
    spo2 = Column(Float, nullable=False)
    temp = Column(Float, nullable=False)
    stress = Column(Float, nullable=False)
    timestamp = Column(DateTime, default=datetime.now)


# 4. PREDICTION Table
class Prediction(Base):
    __tablename__ = "predictions"
    id = Column(Integer, primary_key=True, index=True)
    patient_id = Column(String, ForeignKey("patients.id"), index=True)
    ews = Column(Integer, nullable=False)
    status = Column(String, nullable=False)
    confidence = Column(Float, nullable=False)
    conditions = Column(String, default="")
    timestamp = Column(DateTime, default=datetime.now)


# 5. ALERT Table (records which doctor was notified)
class Alert(Base):
    __tablename__ = "alerts"
    id = Column(Integer, primary_key=True, index=True)
    patient_id = Column(String, ForeignKey("patients.id"), index=True)
    severity = Column(String, nullable=False)
    notified_doctor = Column(String, nullable=False)
    escalated = Column(Boolean, default=False)
    message = Column(String, nullable=False)
    timestamp = Column(DateTime, default=datetime.now)


def init_db():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        if db.query(Doctor).count() == 0:
            seed_doctors = [
                Doctor(id="D-01", name="Dr. Kavya Rao", specialty="Cardiology", is_available=True),
                Doctor(id="D-02", name="Dr. Arjun Mehta", specialty="Internal Medicine", is_available=True),
                Doctor(id="D-03", name="Dr. Priya Menon", specialty="Critical Care (On-Call)", is_available=True),
            ]
            db.add_all(seed_doctors)
            db.commit()

        if db.query(Patient).count() == 0:
            seed_patients = [
                Patient(
                    id="P-1042", name="Aarav Sharma", age_gender="64M • Post-Op Ward",
                    primary_doctor_id="D-01", backup_doctor_id="D-03",
                    baseline_hr=72, baseline_spo2=98, baseline_temp=36.7, baseline_stress=25,
                    max_hr=105, min_spo2=94, max_temp=37.8, max_stress=75,
                ),
                Patient(
                    id="P-1088", name="Meera Nair", age_gender="58F • Cardiac Care",
                    primary_doctor_id="D-01", backup_doctor_id="D-02",
                    baseline_hr=68, baseline_spo2=97, baseline_temp=36.6, baseline_stress=30,
                    max_hr=100, min_spo2=95, max_temp=37.6, max_stress=70,
                ),
                Patient(
                    id="P-1105", name="Rohan Deshmukh", age_gender="71M • Home Care",
                    primary_doctor_id="D-02", backup_doctor_id="D-03",
                    baseline_hr=76, baseline_spo2=96, baseline_temp=36.8, baseline_stress=28,
                    max_hr=110, min_spo2=93, max_temp=38.0, max_stress=75,
                ),
            ]
            db.add_all(seed_patients)
            db.commit()
    finally:
        db.close()