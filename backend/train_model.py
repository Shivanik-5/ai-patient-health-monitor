import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import train_test_split
from sklearn.metrics import accuracy_score
import joblib

np.random.seed(42)

def generate_clinical_data(n_samples=3000):
    data = []
    # 0 = Normal, 1 = Warning, 2 = Critical
    for _ in range(n_samples // 3):
        # Normal vitals
        data.append([
            np.random.normal(74, 8),       # Heart Rate
            np.random.uniform(96, 100),    # SpO2
            np.random.normal(36.7, 0.3),   # Temp
            np.random.uniform(15, 45),     # Stress
            0
        ])
        # Warning vitals (mild multi-parameter drift)
        data.append([
            np.random.normal(102, 10),
            np.random.uniform(92, 95.5),
            np.random.normal(37.8, 0.4),
            np.random.uniform(55, 80),
            1
        ])
        # Critical vitals (severe deterioration)
        data.append([
            np.random.normal(125, 14),
            np.random.uniform(84, 92),
            np.random.normal(38.9, 0.6),
            np.random.uniform(75, 98),
            2
        ])

    df = pd.DataFrame(data, columns=["heart_rate", "spo2", "temp", "stress", "label"])
    return df

if __name__ == "__main__":
    print("Generating multi-parameter clinical dataset...")
    df = generate_clinical_data(3000)

    X = df[["heart_rate", "spo2", "temp", "stress"]]
    y = df["label"]

    X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42)

    print("Training Random Forest Classifier...")
    model = RandomForestClassifier(n_estimators=100, random_state=42)
    model.fit(X_train, y_train)

    preds = model.predict(X_test)
    acc = accuracy_score(y_test, preds)
    print(f"Model trained successfully! Test Accuracy: {acc * 100:.2f}%")

    joblib.dump(model, "model.pkl")
    print("Saved trained model to backend/model.pkl")