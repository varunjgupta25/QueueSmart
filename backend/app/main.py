from fastapi import FastAPI

from app.routers import health, websocket

app = FastAPI(title="QueueSmart Backend")
app.include_router(health.router)
app.include_router(websocket.router)