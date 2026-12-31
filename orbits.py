"""All dynamical states in km, seconds and geocentric ICRF-aligned axes."""
import json
from datetime import datetime, timezone
from functools import lru_cache
from math import asin, atan2, degrees, pi, radians, sin, cos, sqrt
from pathlib import Path

import numpy as np
import skyfield_data
from scipy.integrate import solve_ivp
from scipy.interpolate import CubicSpline
from skyfield.api import EarthSatellite, Loader, load_file, wgs84
from skyfield.data import iers
from skyfield.framelib import itrs, ecliptic_J2000_frame
from skyfield.positionlib import Geocentric
from skyfield.constants import AU_KM

from tracker import CACHE, TLE, EOP, STATUS, valid

DATA = Path(skyfield_data.__file__).parent / "data"
EPH = load_file(str(Path(__file__).with_name("de440s.bsp")))
# Planet centers where available, system barycenters for Mars through Neptune.
BODIES = [10, 199, 299, 399, 4, 5, 6, 7, 8]
ECL = ecliptic_J2000_frame.rotation_at(None)
DAY = 86400
EARTH = 6378.137
NORM = np.linalg.norm


@lru_cache(maxsize=2)
def timescale(path, version):
    ts = Loader(str(path.parent)).timescale(builtin=False)
    with path.open('rb') as f:
        table = iers.parse_x_y_dut1_from_finals_all(f)
    iers.install_polar_motion_table(ts, table)
    return ts


def clock():
    path = EOP if EOP.exists() else DATA / 'finals2000A.all'
    return timescale(path, path.stat().st_mtime_ns)


@lru_cache(maxsize=4)
def catalog(ts, tle_version, omm_version):
    result = {}
    for file in (TLE, CACHE):
        if not file.exists():
            continue
        for key, row in json.loads(file.read_text()).items():
            try:
                if 'omm' in row:
                    sat = EarthSatellite.from_omm(ts, row['omm'])
                else:
                    if not valid(row['a']) or not valid(row['b']):
                        continue
                    sat = EarthSatellite(row['a'], row['b'], row['name'], ts)
                if sat.model.satnum != int(key) or sat.model.error:
                    continue
                if key not in result or sat.epoch.tt >= result[key][0].epoch.tt:
                    result[key] = sat, row
            except (KeyError, ValueError, TypeError):
                continue
    return result


def fleet(ts):
    return catalog(ts, *(p.stat().st_mtime_ns if p.exists() else 0 for p in (TLE, CACHE)))


def normed(x):
    return x / NORM(x, axis=0)


def shadow(r, sun):
    # Angular overlap of Earth and Sun seen from the satellite.
    ray = sun - r
    earth_angle = asin(min(1., EARTH / NORM(r)))
    sun_angle = asin(695700 / NORM(ray))
    separation = atan2(NORM(np.cross(-r, ray)), -r @ ray)
    if separation < earth_angle - sun_angle:
        return '本影'
    return '半影' if separation < earth_angle + sun_angle else '日照'


def footprint(lat, lon, height, fov):
    # Circular nadir cone on a mean-radius sphere, clipped to the limb.
    radius = 6371.
    ratio = 1 + height / radius
    half = min(radians(fov / 2), asin(1 / ratio))
    angle = asin(min(1., ratio * sin(half))) - half
    center = np.array([cos(lat)*cos(lon), cos(lat)*sin(lon), sin(lat)])
    east = np.array([-sin(lon), cos(lon), 0])
    north = np.cross(center, east)
    az = np.linspace(0, 2*pi, 97)
    ring = center[:, None]*cos(angle) + sin(angle)*(
        east[:, None]*np.cos(az) + north[:, None]*np.sin(az))
    return 2*radius*angle, ring.T.tolist()


def station_view(xyz, lat, lon, height):
    site = wgs84.latlon(lat, lon, elevation_m=height)
    delta = xyz - site.itrs_xyz.km
    east = np.array([-sin(radians(lon)), cos(radians(lon)), 0])
    up = np.array([cos(radians(lat))*cos(radians(lon)),
                   cos(radians(lat))*sin(radians(lon)), sin(radians(lat))])
    north = np.cross(up, east)
    return (degrees(atan2(delta @ east, delta @ north)) % 360,
            degrees(asin(np.clip(delta @ up / NORM(delta), -1., 1.))), float(NORM(delta)))


@lru_cache(maxsize=4)
def integrate(sat, direction, days):
    """DOP853 from the element epoch. No fitted drag or manoeuvres."""
    initial = sat.at(sat.epoch)
    duration = days*DAY
    seconds = np.arange(0, duration + 1, 900) * direction
    times = sat.epoch + seconds / DAY
    earth = EPH[399].at(times).xyz.km
    vectors = [(EPH[k].at(times).xyz.km - earth) for k in (10, 301)]
    vectors.append(itrs.rotation_at(times)[2])
    # Interpolate Sun, Moon and pole on a 15-minute grid in TT.
    fields = CubicSpline(seconds[::direction], np.array(vectors).transpose(2, 0, 1)[::direction])

    def derivative(dt, state):
        r = state[:3]
        length = NORM(r)
        sun, moon, pole = fields(dt)
        z = r @ pole
        mu = 398600.4418
        accel = -mu*r/length**3
        accel += 1.5*1.08262668e-3*mu*EARTH**2/length**5 * (
            (5*(z/length)**2-1)*r - 2*z*pole)
        for body, gm in ((sun, 132712440018.), (moon, 4902.8001)):
            dr = body - r
            accel += gm*(dr/NORM(dr)**3 - body/NORM(body)**3)
        return np.r_[state[3:], accel]

    solution = solve_ivp(derivative, (0, seconds[-1]),
                         np.r_[initial.xyz.km, initial.velocity.km_per_s],
                         method='DOP853', rtol=1e-11, atol=1e-12,
                         dense_output=True, max_step=120)
    if not solution.success:
        raise ValueError('数値積分が収束しませんでした')
    return solution.sol


def positions(sat, times, numeric):
    if not numeric:
        return sat.at(times)
    dt = np.atleast_1d((times - sat.epoch)*DAY)
    state = np.empty((6, dt.size))
    for direction in (1, -1):
        mask = dt >= 0 if direction == 1 else dt < 0
        if np.any(mask):
            days = max(1, int(np.ceil(np.max(np.abs(dt[mask])) / DAY)))
            if days > 4:
                raise ValueError('数値積分の範囲外です')
            state[:, mask] = integrate(sat, direction, days)(dt[mask])
    if not times.shape:
        state = state[:, 0]
    return Geocentric(state[:3]/AU_KM, state[3:]*DAY/AU_KM, t=times, center=399)


@lru_cache(maxsize=24)
def track(sat, minute, numeric):
    start = sat.epoch.ts.from_datetime(datetime.fromtimestamp(minute*60, timezone.utc))
    period = 2*pi/sat.model.no_kozai*60
    times = start + np.linspace(0, period, 241)/DAY
    states = positions(sat, times, numeric)
    if not np.isfinite(states.xyz.km).all():
        return None
    # Ground trace uses Earth's orientation at EACH point, not just at start.
    geo = wgs84.subpoint_of(states)
    return dict(orbit=(ECL @ states.xyz.km).T.tolist(),
                ground=normed(geo.itrs_xyz.km).T.tolist())


def snapshot(ms, target, lat, lon, height, mask, fov, numeric):
    ts = clock()
    t = ts.from_datetime(datetime.fromtimestamp(ms/1000, timezone.utc))
    limits = ts.polar_motion_table[0]
    rotation = itrs.rotation_at(t)
    sun = EPH[10].at(t).xyz.km
    earth = EPH[399].at(t).xyz.km
    moon = EPH[301].at(t).xyz.km - earth
    result = dict(ms=ms, ephemeris='JPL DE440s', dut1=float(t.dut1), tt=t.tt_strftime('%Y-%m-%d %H:%M:%S'),
                  ut1=t.ut1_strftime('%Y-%m-%d %H:%M:%S'),
                  eop=bool(limits[0] <= t.tt <= limits[-1]),
                  eopEnd=ts.tt_jd(limits[-1]).utc_strftime('%Y-%m-%d'),
                  planets=[(ECL @ (EPH[k].at(t).xyz.km - sun)).tolist() for k in BODIES],
                  moon=(ECL @ moon).tolist(), orientation=(ECL @ rotation.T).tolist(),
                  satellites={}, detail=None)
    records = fleet(ts)
    if target not in records:
        target = next(iter(records), None)
    result['target'] = target
    for key, (sat, row) in records.items():
        age = float(t - sat.epoch)
        active = target == key
        use_solver = numeric and active and abs(age) <= 3
        item = result['satellites'][key] = dict(name='ASNARO-1' if key == '40298' else sat.name,
            epoch=sat.epoch.utc_iso(), age=age, source='OMM' if 'omm' in row else 'TLE',
            fetched=row['fetched'], numeric=use_solver,
            provider=row.get('provider', 'CelesTrak'),
            update=STATUS.get(key, {'mode': 'cached'}).copy())
        if abs(age) > 14:
            continue
        state = positions(sat, t, use_solver)
        r = state.xyz.km
        if not np.isfinite(r).all() or NORM(r) <= EARTH:
            continue
        item['xyz'] = (ECL @ r).tolist()
        item['velocity'] = (ECL @ state.velocity.km_per_s).tolist()
        geo = wgs84.geographic_position_of(state)
        item.update(lat=geo.latitude.degrees, lon=geo.longitude.degrees,
                    alt=geo.elevation.km, speed=NORM(state.velocity.km_per_s),
                    light=shadow(r, sun-earth))
        if not active:
            continue
        az, el, distance = station_view(rotation @ r, lat, lon, height)
        width, ring = footprint(geo.latitude.radians, geo.longitude.radians, geo.elevation.km, fov)
        result['detail'] = dict(lat=item['lat'], lon=item['lon'],
            alt=item['alt'], speed=item['speed'], light=item['light'],
            az=az, el=el, distance=distance, visible=el >= mask, width=width, ring=ring,
            path=track(sat, ms//60000, use_solver))
    return result
