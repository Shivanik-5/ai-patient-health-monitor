import time
import json
import urllib.request
import pandas as pd

API_URL = "http://127.0.0.1:8000/vitals"
PATIENT_ID = "P-1042"  # Aarav Sharma
CSV_FILE = "kaggle_vitals.csv"
INTERVAL_SECONDS = 3

def stream_csv():
    df = pd.read_csv(CSV_FILE)
    print(f"Loaded {len(df)} rows from {CSV_FILE}")
    print(f"Streaming live vitals for Patient {PATIENT_ID} -> {API_URL}\n" + "-" * 65)

    for idx, row in df.iterrows():
        payload = {
            "patient_id": PATIENT_ID,
            "heart_rate": float(row["heart_rate"]),
            "spo2": float(row["spo2"]),
            "temp": float(row["temp"]),
            "stress": float(row["stress"]),
        }

        req = urllib.request.Request(
            API_URL,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )

        try:
            with urllib.request.urlopen(req) as res:
                result = json.loads(res.read().decode("utf-8"))
                print(
                    f"[Row {idx + 1:02d}] HR: {payload['heart_rate']:5.1f} | "
                    f"SpO2: {payload['spo2']:4.1f}% | Temp: {payload['temp']:4.1f}C | "
                    f"Stress: {payload['stress']:4.1f}  ==>  "
                    f"AI: {result['status'].upper():8s} (EWS: {result['ews']}, Conf: {result['confidence']}%)"
                )
        except Exception as e:
            print(f"[Row {idx + 1:02d}] Error sending to FastAPI: {e}")

        time.sleep(INTERVAL_SECONDS)

    print("-" * 65 + "\nStream finished.")

if __name__ == "__main__":
    stream_csv()