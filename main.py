from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse
from starlette.middleware.gzip import GZipMiddleware

from contextlib import asynccontextmanager
from functools import lru_cache
from threading import BoundedSemaphore, Lock, Thread
from tracker import PUBLIC, synchronize
from orbits import snapshot


@asynccontextmanager
async def lifespan(app):
    Thread(target=synchronize, daemon=True).start()
    yield


app = FastAPI(lifespan=lifespan, openapi_url=None)
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=3)
slots = BoundedSemaphore(6)
compute = Lock()


@app.get("/healthz")
async def health():
    return {"status": "ok"}


@lru_cache(maxsize=16)
def live_snapshot(*args):
    return snapshot(*args)


@app.get("/api/state")
def state(ms: int = Query(ge=946684800000, lt=4102444800000),
          target: str = Query("40298", pattern=r"^\d{1,9}$"),
          lat: float = Query(35.6812, ge=-90, le=90),
          lon: float = Query(139.7671, ge=-180, le=180),
          height: float = Query(0, ge=-500, le=10000),
          mask: float = Query(10, ge=0, le=90),
          fov: float = Query(20, ge=0.1, le=170),
          numeric: bool = False, live: bool = False):
    # Bound queued CPU work and avoid simultaneous integrations of the same orbit.
    if not slots.acquire(blocking=False):
        raise HTTPException(429, "Busy", headers={"Retry-After": "2"})
    try:
        with compute:
            args = (target, lat, lon, height, mask, fov, numeric)
            data = live_snapshot(ms // 500 * 500, *args) if live else snapshot(ms, *args)
        return JSONResponse(data, headers={"Cache-Control": "no-store"})
    finally:
        slots.release()


app.mount("/", StaticFiles(directory=PUBLIC, html=True), name="static")
