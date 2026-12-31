"""Refresh CelesTrak GP records and IERS orientation data; serve the FastAPI app."""
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
CACHE = PUBLIC / "omm.json"
TLE = PUBLIC / "tle.json"
EOP = ROOT / "finals2000A.all"
IDS = [40298, 43152, 69979, 69980, 69981]


def valid(line):
    return len(line) == 69 and sum(int(c) if c.isdigit() else int(c == "-")
                                   for c in line[:68]) % 10 == int(line[-1])


def replace(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)


INTERVAL = 4 * 3600
FEED = "https://raw.githubusercontent.com/createyamada/satellite/orbit-data/omm.json"
STATUS = {}
NEXT_DIRECT = {}


def read_json(url, timeout=12):
    from urllib.error import HTTPError, URLError
    for attempt in range(2):
        try:
            with urlopen(url, timeout=timeout) as response:
                return json.loads(response.read(256 * 1024))
        except HTTPError:
            raise
        except (TimeoutError, URLError, ConnectionError):
            if attempt:
                raise
            time.sleep(3)


def now():
    return datetime.now(timezone.utc).isoformat()


def epoch(record):
    return datetime.fromisoformat(record["omm"]["EPOCH"]).replace(tzinfo=timezone.utc).timestamp()


def validate(number, record):
    from math import isfinite
    from sgp4.api import Satrec
    from sgp4 import omm

    model = Satrec()
    omm.initialize(model, record["omm"])
    error, r, v = model.sgp4(model.jdsatepoch, model.jdsatepochF)
    fetched = datetime.fromisoformat(record["fetched"])
    if (error or model.satnum != number or not all(map(isfinite, (*r, *v)))
            or not isinstance(record["name"], str) or fetched.tzinfo is None
            or fetched.timestamp() > time.time()+600 or epoch(record) > time.time()+86400):
        raise ValueError("Invalid orbital elements")


def direct(number, provider):
    if provider == "CelesTrak":
        row, = read_json(f"https://celestrak.org/NORAD/elements/gp.php?CATNR={number}&FORMAT=JSON")
    else:
        from sgp4.api import Satrec
        from sgp4.exporter import export_omm
        result, = read_json(f"https://db.satnogs.org/api/tle/?norad_cat_id={number}")
        a, b = result["tle1"], result["tle2"]
        if not (valid(a) and valid(b) and a.startswith(f"1 {number}") and b.startswith(f"2 {number}")):
            raise ValueError("Invalid TLE")
        row = export_omm(Satrec.twoline2rv(a, b), result["tle0"].removeprefix("0 ").strip())
    return dict(name=row["OBJECT_NAME"], omm=row, fetched=now(), provider=provider)


def refresh(*, mirror=False, force=False):
    records = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    remote = {}
    if mirror:
        try:
            remote = read_json(FEED, 6)
            if not isinstance(remote, dict):
                raise ValueError("Invalid feed")
        except Exception as exc:
            print("GitHub feed unavailable:", exc, flush=True)
            remote = {}
    for number in IDS:
        key = str(number)
        old = records.get(key)
        status = STATUS[key] = dict(mode="checking", checked=now())
        if key in remote:
            try:
                candidate = remote[key]
                validate(number, candidate)
                if not old or (epoch(candidate), candidate["fetched"]) >= (epoch(old), old["fetched"]):
                    if candidate != old:
                        records[key] = candidate
                        replace(CACHE, json.dumps(records, indent=2, allow_nan=False).encode())
                    old = candidate
                    status["mode"] = "github"
            except (KeyError, ValueError, TypeError, AttributeError, OverflowError) as exc:
                print(number, "Rejected feed:", exc, flush=True)
        if not force and old and time.time()-datetime.fromisoformat(old["fetched"]).timestamp() < INTERVAL+1800:
            if status["mode"] != "github":
                status["mode"] = "cached"
            continue
        if not force and time.time() < NEXT_DIRECT.get(key, 0):
            status["mode"] = "fallback" if old else "missing"
            continue
        NEXT_DIRECT[key] = time.time()+INTERVAL
        for provider in ("CelesTrak", "SatNOGS"):
            try:
                candidate = direct(number, provider)
                validate(number, candidate)
                if old and epoch(candidate) < epoch(old):
                    raise ValueError("Older epoch")
                if time.time()-epoch(candidate) > 3*86400:
                    raise ValueError("Stale epoch")
            except Exception as exc:
                print(number, provider, exc, flush=True)
                continue
            records[key] = candidate
            replace(CACHE, json.dumps(records, indent=2, allow_nan=False).encode())
            status.update(mode="direct", checked=now())
            break
        else:
            status.update(mode="fallback" if old else "missing", checked=now())
    return len(records)


def synchronize():
    from skyfield.data import iers
    from io import BytesIO
    next_eop = 0
    while True:
        try:
            refresh(mirror=True)
        except Exception as error:
            print("GP", error, flush=True)
        try:
            if time.time() >= next_eop and (not EOP.exists() or time.time() - EOP.stat().st_mtime > 86400):
                next_eop = time.time()+INTERVAL
                with urlopen("https://maia.usno.navy.mil/ser7/finals2000A.all", timeout=30) as f:
                    data = f.read()
                days = iers.parse_x_y_dut1_from_finals_all(BytesIO(data))["utc_mjd"]
                if len(days) > 18000 and days[-1] > time.time() / 86400 + 40587:
                    replace(EOP, data)
        except Exception as error:
            print("IERS", error, flush=True)
        time.sleep(1800)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8001)
