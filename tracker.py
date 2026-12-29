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


def refresh():
    from sgp4.api import Satrec
    from sgp4 import omm

    records = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    for number in IDS:
        key = str(number)
        old = records.get(key)
        if old and time.time() - datetime.fromisoformat(old["fetched"]).timestamp() < 14400:
            continue
        try:
            url = f"https://celestrak.org/NORAD/elements/gp.php?CATNR={number}&FORMAT=JSON"
            with urlopen(url, timeout=15) as response:
                row, = json.load(response)
            model = Satrec()
            omm.initialize(model, row)
            if model.satnum != number or model.error:
                raise ValueError("Invalid OMM")
            records[key] = dict(name=row["OBJECT_NAME"], omm=row,
                                fetched=datetime.now(timezone.utc).isoformat())
        except Exception as error:
            print(number, error, flush=True)
    if records:
        replace(CACHE, json.dumps(records, indent=2).encode())
    return len(records)


def synchronize():
    from skyfield.data import iers
    from io import BytesIO
    while True:
        try:
            if not EOP.exists() or time.time() - EOP.stat().st_mtime > 86400:
                with urlopen("https://maia.usno.navy.mil/ser7/finals2000A.all", timeout=30) as f:
                    data = f.read()
                days = iers.parse_x_y_dut1_from_finals_all(BytesIO(data))["utc_mjd"]
                if len(days) > 18000 and days[-1] > time.time() / 86400 + 40587:
                    replace(EOP, data)
        except Exception as error:
            print("IERS", error, flush=True)
        try:
            refresh()
        except Exception as error:
            print("GP", error, flush=True)
        time.sleep(14400)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8001)
