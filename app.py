import asyncio
import serial
import serial.tools.list_ports
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from fastapi.responses import HTMLResponse
import threading
import json
import logging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI()

# Mount static files (HTML, CSS, JS) from the frontend folder
app.mount("/static", StaticFiles(directory="frontend"), name="static")

# Global serial connection
ser = None
serial_lock = threading.Lock()

# WebSocket connection manager
class ConnectionManager:
    def __init__(self):
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, message: str):
        for connection in self.active_connections:
            try:
                await connection.send_text(message)
            except:
                pass

manager = ConnectionManager()

# Background task to read from serial and broadcast
async def read_serial():
    global ser
    while True:
        if ser and ser.is_open:
            try:
                line = ser.readline().decode('utf-8', errors='ignore').strip()
                if line:
                    logger.info(f"RX: {line}")
                    await manager.broadcast(line)
            except Exception as e:
                logger.error(f"Serial read error: {e}")
                await asyncio.sleep(0.1)
        else:
            await asyncio.sleep(0.5)

@app.on_event("startup")
async def startup_event():
    asyncio.create_task(read_serial())

@app.get("/")
async def get():
    with open("frontend/index.html", "r") as f:
        return HTMLResponse(f.read())

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            # Expect commands as plain text: "F", "B", etc.
            if ser and ser.is_open:
                try:
                    ser.write((data + "\n").encode())
                    logger.info(f"TX: {data}")
                except Exception as e:
                    logger.error(f"Serial write error: {e}")
                    await websocket.send_text("error:Serial write failed")
            else:
                await websocket.send_text("error:Serial not connected")
    except WebSocketDisconnect:
        manager.disconnect(websocket)

@app.post("/connect")
async def connect_serial(port: str, baud: int = 115200):
    global ser
    with serial_lock:
        if ser and ser.is_open:
            ser.close()
        try:
            ser = serial.Serial(port, baud, timeout=1)
            return {"status": "connected", "port": port, "baud": baud}
        except Exception as e:
            return {"status": "error", "message": str(e)}

@app.post("/disconnect")
async def disconnect_serial():
    global ser
    with serial_lock:
        if ser and ser.is_open:
            ser.close()
            ser = None
            return {"status": "disconnected"}
        return {"status": "already disconnected"}

@app.get("/ports")
async def list_ports():
    ports = [{"port": p.device, "description": p.description} for p in serial.tools.list_ports.comports()]
    return ports
    