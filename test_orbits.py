import unittest
from datetime import datetime, timezone
import numpy as np
from skyfield.api import EarthSatellite
from orbits import (clock, fleet, snapshot, footprint, positions, shadow, station_view, EARTH, EPH,
                    ECL, itrs, wgs84, NORM)


class Dynamics(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = clock()
        cls.sat = fleet(cls.ts)['40298'][0]

    def test_overhead(self):
        xyz = np.array([EARTH + 500, 0., 0.])
        _, el, distance = station_view(xyz, 0, 0, 0)
        self.assertAlmostEqual(el, 90)
        self.assertAlmostEqual(distance, 500)
        self.assertAlmostEqual(station_view(xyz, 0, 180, 0)[1], -90)

    def test_shadow(self):
        sun = np.array([149600000., 0., 0.])
        self.assertEqual(shadow(np.array([7000.,0.,0.]), sun), '日照')
        self.assertEqual(shadow(np.array([-7000.,0.,0.]), sun), '本影')
        self.assertEqual(shadow(np.array([-7000.,EARTH,0.]), sun), '半影')

    def test_cone(self):
        diameter, ring = footprint(0,0,500,20)
        ray = np.array(ring[0])*6371 - [6871,0,0]
        self.assertAlmostEqual(np.degrees(np.arccos(-ray[0]/NORM(ray))),10)
        self.assertTrue(176 < diameter < 178)
        np.testing.assert_allclose(ring[0],ring[-1],atol=1e-12)

    def test_epoch_and_reverse(self):
        t = self.sat.epoch
        states = positions(self.sat,t + np.array([-60,0,60])/86400,True)
        np.testing.assert_allclose(states.xyz.km[:,1],self.sat.at(t).xyz.km,atol=1e-7)
        self.assertLess(NORM(states.xyz.km[:,2]-self.sat.at(t+60/86400).xyz.km),.01)
        self.assertLess(NORM(states.xyz.km[:,0]-self.sat.at(t-60/86400).xyz.km),.01)

    def test_ground_and_station(self):
        t = self.sat.epoch
        ms = int(t.utc_datetime().timestamp()//60)*60000
        data = snapshot(ms,'40298',35,139,0,10,20,False)
        d = data['detail']
        instant = self.ts.from_datetime(t.utc_datetime().replace(second=0,microsecond=0))
        alt,az,dist = (self.sat-wgs84.latlon(35,139)).at(instant).altaz()
        np.testing.assert_allclose([d['az'],d['el'],d['distance']],
                                   [az.degrees,alt.degrees,dist.km],atol=1e-6)
        xyz = data['satellites']['40298']['xyz']
        np.testing.assert_allclose(d['path']['orbit'][0],xyz,atol=1e-6)
        # Earth spins during the satellite's revolution.
        ground = np.array(d['path']['ground'])
        self.assertGreater(NORM(ground[0]-ground[-1]),0.1)
        terrestrial = np.array(data['orientation']).T @ xyz
        np.testing.assert_allclose(terrestrial,itrs.rotation_at(instant) @ self.sat.at(instant).xyz.km,atol=1e-6)
        self.assertTrue(350000 < NORM(data['moon']) < 410000)
        self.assertTrue(1.46e8 < NORM(data['planets'][3]) < 1.53e8)

    def test_tle_reference(self):
        sat = EarthSatellite(
            '1 40298U 14070A   26352.27458315  .00001965  00000+0  95258-4 0  9991',
            '2 40298  97.3284  63.2373 0003089 213.3117 146.7924 15.19653495671960',
            'ASNARO',self.ts)
        r = sat.at(sat.epoch+600/86400).xyz.km
        self.assertAlmostEqual(NORM(r),6884.48068,places=3)

    def test_common_epoch(self):
        # A non-minute boundary catches mixing the path cache time with marker time.
        ms = int(self.sat.epoch.utc_datetime().timestamp()*1000) + 12345
        t = self.ts.from_datetime(datetime.fromtimestamp(ms/1000, timezone.utc))
        data = snapshot(ms,'43152',35,139,0,10,20,False)
        self.assertEqual(data['ms'], ms)
        for xyz, key in zip(data['planets'], [10,199,299,399,4,5,6,7,8], strict=True):
            expected = EPH[key].at(t).xyz.km - EPH[10].at(t).xyz.km
            np.testing.assert_allclose(ECL.T @ xyz, expected, atol=1e-5, rtol=0)
        row = data['satellites']['40298']
        state = self.sat.at(t)
        np.testing.assert_allclose(ECL.T @ row['xyz'], state.xyz.km, atol=1e-6, rtol=0)
        self.assertAlmostEqual(row['alt'], wgs84.height_of(state).km)
        self.assertAlmostEqual(row['speed'], NORM(state.velocity.km_per_s))

    def test_ephemeris_covers_date_picker(self):
        for ms in (946684800000, 4102444799999):
            data = snapshot(ms,'40298',35,139,0,10,20,False)
            self.assertEqual(np.shape(data['planets']), (9,3))
            self.assertTrue(np.isfinite(data['planets']).all())
            self.assertTrue(1.46e8 < NORM(data['planets'][3]) < 1.53e8)
