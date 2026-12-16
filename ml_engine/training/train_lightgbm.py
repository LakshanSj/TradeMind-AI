"""LightGBM 15m direction baseline with purged chronological splits and probability calibration.

Follows ml-model-development skill:
- Uses shared FEATURE_COLUMNS and calculate_features() from technical_features.py.
- Strictly chronological [train | val (calibration) | test] split with `horizon_bars` purge gaps.
- Compares against a majority-class baseline and calibrates probabilities on the val fold.
- Saves artifacts atomically (temp write + os.replace) with full metadata.
"""
from __future__ import annotations

import logging
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier
from sklearn.calibration import CalibratedClassifierCV
from sklearn.dummy import DummyClassifier
from sklearn.metrics import brier_score_loss, classification_report, log_loss

from ml_engine.features.technical_features import FEATURE_COLUMNS, calculate_features

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger("train-lightgbm")

CLASSES = [0, 1, 2]  # 0=DOWN, 1=NEUTRAL, 2=UP


@dataclass(frozen=True)
class PurgedSplits:
    train: pd.DataFrame
    val: pd.DataFrame
    test: pd.DataFrame


def create_horizon_targets(
    df: pd.DataFrame,
    horizon_bars: int = 15,
    threshold: float = 0.001,
) -> pd.DataFrame:
    """Create 3-class direction targets (2=UP, 1=NEUTRAL, 0=DOWN) and drop tail rows lacking labels."""
    if horizon_bars < 1 or len(df) <= horizon_bars:
        raise ValueError("Insufficient rows for target horizon")

    work = df.copy()
    future_return = (work["close"].shift(-horizon_bars) / work["close"]) - 1.0
    work["future_return"] = future_return
    work["target"] = np.select(
        [future_return > threshold, future_return < -threshold],
        [2, 0],
        default=1,
    )
    return work.iloc[:-horizon_bars].copy()


def chronological_purged_split(
    df: pd.DataFrame,
    horizon_bars: int = 15,
    train_frac: float = 0.65,
    val_frac: float = 0.15,
) -> PurgedSplits:
    """Split DataFrame chronologically into train, val, test with `horizon_bars` purge gaps."""
    n = len(df)
    train_end = int(n * train_frac)
    val_start = train_end + horizon_bars
    val_end = val_start + int(n * val_frac)
    test_start = val_end + horizon_bars

    if test_start >= n or val_start >= val_end or train_end < 10:
        raise ValueError(f"Insufficient rows ({n}) for purged split with horizon={horizon_bars}")

    return PurgedSplits(
        train=df.iloc[:train_end].copy(),
        val=df.iloc[val_start:val_end].copy(),
        test=df.iloc[test_start:].copy(),
    )


def _multiclass_brier(y_true: np.ndarray, probs: np.ndarray) -> float:
    scores = [
        brier_score_loss((y_true == cls).astype(int), probs[:, idx])
        for idx, cls in enumerate(CLASSES)
    ]
    return float(np.mean(scores))


def train_from_dataframe(
    raw_df: pd.DataFrame,
    symbol: str = "BTCUSDT",
    horizon_bars: int = 15,
    threshold: float = 0.001,
    model_dir: str | Path = "models",
) -> dict[str, Any]:
    """Run full feature -> target -> purged split -> LightGBM -> calibration -> atomic save."""
    featured = calculate_features(raw_df)
    labeled = create_horizon_targets(featured, horizon_bars=horizon_bars, threshold=threshold)
    clean = labeled.dropna(subset=FEATURE_COLUMNS + ["target"]).reset_index(drop=True)

    splits = chronological_purged_split(clean, horizon_bars=horizon_bars)
    X_train, y_train = splits.train[FEATURE_COLUMNS], splits.train["target"].astype(int)
    X_val, y_val = splits.val[FEATURE_COLUMNS], splits.val["target"].astype(int)
    X_test, y_test = splits.test[FEATURE_COLUMNS], splits.test["target"].astype(int)

    baseline = DummyClassifier(strategy="most_frequent")
    baseline.fit(X_train, y_train)
    baseline_probs = baseline.predict_proba(X_test)
    # Align columns if a class was absent in training slice
    if baseline_probs.shape[1] != len(CLASSES):
        full = np.zeros((len(X_test), len(CLASSES)))
        for idx, cls in enumerate(baseline.classes_):
            full[:, int(cls)] = baseline_probs[:, idx]
        baseline_probs = full

    base_model = LGBMClassifier(
        objective="multiclass",
        num_class=3,
        n_estimators=300,
        learning_rate=0.03,
        max_depth=5,
        num_leaves=15,
        subsample=0.8,
        colsample_bytree=0.8,
        min_child_samples=20,
        random_state=42,
        verbosity=-1,
    )
    base_model.fit(
        X_train,
        y_train,
        eval_set=[(X_val, y_val)],
    )

    # Calibrate on held-out chronological validation fold
    calibrator = CalibratedClassifierCV(base_model, method="sigmoid", cv="prefit")
    calibrator.fit(X_val, y_val)

    cal_probs = calibrator.predict_proba(X_test)
    preds = np.argmax(cal_probs, axis=1)

    metrics = {
        "baseline_log_loss": float(log_loss(y_test, baseline_probs, labels=CLASSES)),
        "model_log_loss": float(log_loss(y_test, cal_probs, labels=CLASSES)),
        "model_brier_score": _multiclass_brier(y_test.to_numpy(), cal_probs),
        "train_rows": len(X_train),
        "val_rows": len(X_val),
        "test_rows": len(X_test),
    }

    logger.info("Classification Report (%s %dm):\n%s", symbol, horizon_bars, classification_report(y_test, preds, zero_division=0))
    logger.info("Metrics: %s", metrics)

    out_dir = Path(model_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    artifact_path = out_dir / f"{symbol.lower()}_{horizon_bars}m_lightgbm.joblib"
    payload = {
        "model": calibrator,
        "base_model": base_model,
        "features": FEATURE_COLUMNS,
        "classes": CLASSES,
        "horizon_bars": horizon_bars,
        "threshold": threshold,
        "metrics": metrics,
    }

    # Atomic write so readers never see a partial joblib file
    fd, tmp_name = tempfile.mkstemp(dir=out_dir, prefix=".tmp_model_", suffix=".joblib")
    os.close(fd)
    try:
        joblib.dump(payload, tmp_name)
        os.replace(tmp_name, artifact_path)
    except Exception:
        if os.path.exists(tmp_name):
            os.remove(tmp_name)
        raise

    return {"artifact_path": str(artifact_path), "metrics": metrics}


def main() -> None:
    symbol = os.getenv("TRAIN_SYMBOL", "BTCUSDT").upper()
    dataset_path = Path(os.getenv("DATASET_PATH", f"ml_engine/datasets/{symbol}_1m.parquet"))
    if not dataset_path.exists():
        raise FileNotFoundError(f"Dataset not found: {dataset_path}. Run export_parquet.py first.")
    raw_df = pd.read_parquet(dataset_path)
    train_from_dataframe(raw_df, symbol=symbol, horizon_bars=15)


if __name__ == "__main__":
    main()
