import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "data_pipeline" / "collectors"))

from kline import InvalidKline, parse_kline_message  # noqa: E402


def msg(closed: bool = True, **overrides):
    k = {"t": 1797469200000, "T": 1797469259999, "s": "BTCUSDT", "i": "1m",
         "o": "100.0", "h": "101.0", "l": "99.0", "c": "100.5", "v": "12.5",
         "q": "1250.0", "n": 42, "x": closed}
    k.update(overrides)
    return {"stream": "btcusdt@kline_1m", "data": {"e": "kline", "E": 1797469230000, "k": k}}


def test_closed_flag_is_respected():
    assert parse_kline_message(msg(closed=True)).is_closed is True
    assert parse_kline_message(msg(closed=False)).is_closed is False


def test_timestamps_are_utc():
    k = parse_kline_message(msg())
    assert k.open_time.tzinfo is not None and k.open_time.utcoffset().total_seconds() == 0


def test_non_kline_event_ignored():
    assert parse_kline_message({"data": {"e": "trade"}}) is None


@pytest.mark.parametrize("override", [{"h": "98.0"}, {"l": "100.9"}, {"v": "-1"}, {"o": "abc"}, {"T": 1797469200000}])
def test_invalid_candles_rejected(override):
    with pytest.raises(InvalidKline):
        parse_kline_message(msg(**override))


def test_event_is_json_serialisable():
    json.dumps(parse_kline_message(msg()).to_event())
