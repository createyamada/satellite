import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

import tracker as tr


class Update(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.row = json.loads(tr.CACHE.read_text())["40298"]
        self.row["fetched"] = tr.now()
        self.row["omm"]["EPOCH"] = tr.now().split("+")[0]
        self.path = Path(tmp.name) / "omm.json"
        self.path.write_text(json.dumps({"40298": self.row}))
        p = patch.multiple(tr, CACHE=self.path, IDS=[40298], STATUS={}, NEXT_DIRECT={})
        p.start()
        self.addCleanup(p.stop)

    def test_timeout(self):
        response = Mock()
        response.read.return_value = b"[]"
        from contextlib import nullcontext
        with patch.object(tr, "urlopen", side_effect=[TimeoutError(), nullcontext(response)]), patch("time.sleep"):
            self.assertEqual(tr.read_json("example"), [])

    def test_backup(self):
        tle = {"tle0": "0 ASNARO",
               "tle1": "1 40298U 14070A   26365.24735957  .00004156  00000-0  19901-3 0  9998",
               "tle2": "2 40298  97.3266  75.8288 0004706 178.0571 182.0684 15.19474001673931"}
        self.path.unlink()
        with patch.object(tr, "read_json", side_effect=[TimeoutError(), [tle]]), patch("time.time",return_value=1798718415), patch.object(tr, "now",return_value="2026-12-31T12:00:00+00:00"):
            tr.refresh(force=True)
        self.assertEqual(json.loads(self.path.read_text())["40298"]["provider"],"SatNOGS")

    def test_older_or_invalid(self):
        old = dict(self.row, omm=dict(self.row["omm"], EPOCH="2020-01-01T00:00:00.000000"))
        for candidate in [old,dict(self.row,omm=dict(self.row["omm"],NORAD_CAT_ID=43152))]:
            with patch.object(tr, "read_json",return_value={"40298":candidate}):
                tr.refresh(mirror=True)
            self.assertEqual(json.loads(self.path.read_text())["40298"], self.row)

    def test_github(self):
        self.path.unlink()
        with patch.object(tr, "read_json",return_value={"40298":self.row}), patch.object(tr,"direct") as direct:
            tr.refresh(mirror=True)
            direct.assert_not_called()
        self.assertEqual(tr.STATUS["40298"]["mode"], "github")

    def test_failure_keeps_previous(self):
        with patch.object(tr, "direct",side_effect=TimeoutError()):
            tr.refresh(force=True)
        self.assertEqual(tr.STATUS["40298"]["mode"], "fallback")
        self.assertEqual(json.loads(self.path.read_text())["40298"], self.row)
