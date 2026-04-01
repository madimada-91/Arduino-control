// WebSocket connection
let ws = null;
let wsConnected = false;

// Serial connection state (through backend)
let serialConnected = false;

// DOM elements
const connectProBtn = document.getElementById('connectProBtn');
const baudProSelect = document.getElementById('baudProSelect');
const connLabelSpan = document.getElementById('connLabel');
const proLogConsole = document.getElementById('proLogConsole');
const teleDistance = document.getElementById('teleDistance');
const teleVoltage = document.getElementById('teleVoltage');
const teleSpeed = document.getElementById('teleSpeed');
const pwmFill = document.getElementById('pwmFill');
const distFill = document.getElementById('distFill');
const voltFill = document.getElementById('voltFill');
const lastCommandDisplay = document.getElementById('lastCommandDisplay');
const packetCounterSpan = document.getElementById('packetCounter');
const arduinoHealthSpan = document.getElementById('arduinoHealth');
const lastHeartbeatSpan = document.getElementById('lastHeartbeat');
const runtimeEstimateSpan = document.getElementById('runtimeEstimate');

// Logging helper
function addProLog(msg, isError = false) {
    const logDiv = document.createElement('div');
    logDiv.className = 'log-entry';
    logDiv.style.color = isError ? '#FFA48E' : '#BFD9FF';
    logDiv.innerHTML = `⏱️ ${new Date().toLocaleTimeString()} · ${msg}`;
    proLogConsole.appendChild(logDiv);
    proLogConsole.scrollTop = proLogConsole.scrollHeight;
    while(proLogConsole.children.length > 28) proLogConsole.removeChild(proLogConsole.firstChild);
}

// Send command over WebSocket
function sendCommand(cmd) {
    if (!wsConnected || ws.readyState !== WebSocket.OPEN) {
        addProLog(`⚠️ Not connected - command "${cmd}" ignored`, true);
        return false;
    }
    ws.send(cmd);
    addProLog(`📤 TX → ${cmd}`);
    lastCommandDisplay.innerText = cmd;
    if (cmd === 'F') updateThrottleUI(68);
    else if (cmd === 'B') updateThrottleUI(62);
    else if (cmd === 'S') updateThrottleUI(0);
    else if (cmd === 'L' || cmd === 'R') updateThrottleUI(42);
    return true;
}

// Update throttle gauge
function updateThrottleUI(percent) {
    let val = Math.min(100, Math.max(0, percent));
    teleSpeed.innerText = val;
    pwmFill.style.width = val + '%';
}

// Parse incoming telemetry (same as before)
function parseAdvancedTelemetry(line) {
    try {
        let updated = false;
        if (line.includes('DIST:')) {
            let match = line.match(/DIST:(\d+)/);
            if (match) {
                let distVal = parseInt(match[1]);
                teleDistance.innerText = distVal + ' cm';
                let percentDist = Math.min(100, (distVal / 200) * 100);
                distFill.style.width = percentDist + '%';
                updated = true;
            }
        }
        if (line.includes('BAT:')) {
            let match = line.match(/BAT:([\d\.]+)/);
            if (match) {
                let volt = parseFloat(match[1]);
                teleVoltage.innerText = volt.toFixed(1) + ' V';
                let voltPercent = Math.min(100, (volt / 8.4) * 100);
                voltFill.style.width = voltPercent + '%';
                if (volt > 7.0) runtimeEstimateSpan.innerText = '>35 min';
                else if (volt > 6.0) runtimeEstimateSpan.innerText = '~22 min';
                else runtimeEstimateSpan.innerText = '<12 min';
                updated = true;
            }
        }
        if (line.includes('SPD:')) {
            let match = line.match(/SPD:(\d+)/);
            if (match) {
                let pwmVal = parseInt(match[1]);
                let percentSpd = Math.floor((pwmVal / 255) * 100);
                updateThrottleUI(percentSpd);
                updated = true;
            }
        }
        if (line.toLowerCase().includes('heartbeat') || line.includes('OK')) {
            arduinoHealthSpan.innerHTML = '✅ ONLINE & RESPONSIVE';
            lastHeartbeatSpan.innerText = new Date().toLocaleTimeString();
            updated = true;
        }
        if (line.includes("ECHO") || line.includes("READY")) {
            arduinoHealthSpan.innerHTML = '🟢 ARDUINO READY';
            updated = true;
        }
        if (!updated && line.length > 2) {
            if (line.includes("cm")) teleDistance.innerText = line.split('cm')[0].trim() + ' cm';
        }
    } catch(e) { /* silent */ }
}

// Handle WebSocket messages
function onWebSocketMessage(event) {
    const line = event.data.trim();
    if (line === '') return;
    packetCount++;
    packetCounterSpan.innerText = packetCount;
    addProLog(`📥 RX ← ${line.substring(0, 70)}`);
    parseAdvancedTelemetry(line);
}

// Connect to WebSocket and then to serial via backend
async function connectWebSocketAndSerial() {
    if (wsConnected) {
        disconnect();
        return;
    }

    // First, connect WebSocket
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    ws = new WebSocket(wsUrl);
    ws.onopen = () => {
        wsConnected = true;
        addProLog("🔌 WebSocket connected");
        // Now ask user for serial port and baud rate
        getSerialPortsAndConnect();
    };
    ws.onmessage = onWebSocketMessage;
    ws.onclose = () => {
        wsConnected = false;
        connLabelSpan.innerHTML = '⚫ DISCONNECTED';
        connectProBtn.innerText = '🔌 CONNECT';
        arduinoHealthSpan.innerHTML = '● No connection';
        addProLog("❌ WebSocket disconnected");
    };
    ws.onerror = (err) => {
        addProLog(`WebSocket error: ${err}`, true);
    };
}

async function getSerialPortsAndConnect() {
    try {
        const response = await fetch('/ports');
        const ports = await response.json();
        if (ports.length === 0) {
            addProLog("No serial ports found. Plug in your Arduino and refresh.", true);
            return;
        }
        // Show a simple prompt to choose port
        let portList = ports.map(p => `${p.port} - ${p.description}`).join('\n');
        let selectedPort = prompt("Available ports:\n" + portList + "\n\nEnter the port (e.g., COM3 or /dev/ttyUSB0):");
        if (!selectedPort) return;
        const baud = parseInt(baudProSelect.value);
        const connectResp = await fetch('/connect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ port: selectedPort, baud: baud })
        });
        const result = await connectResp.json();
        if (result.status === 'connected') {
            serialConnected = true;
            connLabelSpan.innerHTML = '🟢 CONNECTED (Serial)';
            connectProBtn.innerText = '🔌 DISCONNECT';
            addProLog(`✅ Serial connected to ${result.port} @ ${result.baud} baud`);
            setTimeout(() => sendCommand('STATUS'), 500);
        } else {
            addProLog(`Serial connection failed: ${result.message}`, true);
            ws.close(); // also close WebSocket
        }
    } catch (err) {
        addProLog(`Error listing ports: ${err}`, true);
    }
}

async function disconnect() {
    if (wsConnected) {
        await fetch('/disconnect', { method: 'POST' });
        ws.close();
    }
    wsConnected = false;
    serialConnected = false;
    connLabelSpan.innerHTML = '⚫ DISCONNECTED';
    connectProBtn.innerText = '🔌 CONNECT';
    arduinoHealthSpan.innerHTML = '● No connection';
    addProLog("🔌 Disconnected.");
}

// Attach button handlers
function attachControlButtons() {
    document.getElementById('proForward').onclick = () => sendCommand('F');
    document.getElementById('proBack').onclick = () => sendCommand('B');
    document.getElementById('proLeft').onclick = () => sendCommand('L');
    document.getElementById('proRight').onclick = () => sendCommand('R');
    document.getElementById('proStop').onclick = () => sendCommand('S');
    document.getElementById('proLight').onclick = () => sendCommand('LIGHT');
    document.getElementById('proHorn').onclick = () => sendCommand('HORN');
    document.getElementById('proPark').onclick = () => sendCommand('PARK');
    document.getElementById('proBoost').onclick = () => sendCommand('TURBO');
    document.getElementById('requestStatusBtn').onclick = () => sendCommand('STATUS');
}

// Keyboard shortcuts
function bindKeyboard() {
    window.addEventListener('keydown', (e) => {
        if (!wsConnected) return;
        const key = e.key.toLowerCase();
        if (key === 'arrowup') { e.preventDefault(); sendCommand('F'); }
        else if (key === 'arrowdown') { e.preventDefault(); sendCommand('B'); }
        else if (key === 'arrowleft') { e.preventDefault(); sendCommand('L'); }
        else if (key === 'arrowright') { e.preventDefault(); sendCommand('R'); }
        else if (key === ' ' || key === 's') { e.preventDefault(); sendCommand('S'); }
        else if (key === 'l') sendCommand('LIGHT');
        else if (key === 'h') sendCommand('HORN');
        else if (key === 'p') sendCommand('PARK');
        else if (key === 't') sendCommand('TURBO');
    });
}

// Demo telemetry when not connected
let demoInterval;
function startDemoTelemetry() {
    demoInterval = setInterval(() => {
        if (!wsConnected) {
            const fakeDist = Math.floor(Math.random() * 120) + 10;
            teleDistance.innerText = fakeDist + ' cm';
            distFill.style.width = Math.min(100, (fakeDist / 200) * 100) + '%';
            const fakeVolt = (6.8 + Math.random() * 1.5).toFixed(1);
            teleVoltage.innerText = fakeVolt + ' V';
            voltFill.style.width = Math.min(100, (parseFloat(fakeVolt) / 8.4) * 100) + '%';
            const fakeSpeed = Math.floor(Math.random() * 65);
            teleSpeed.innerText = fakeSpeed;
            pwmFill.style.width = fakeSpeed + '%';
            if (Math.random() > 0.85) arduinoHealthSpan.innerHTML = '⏳ DEMO MODE (waiting connect)';
            runtimeEstimateSpan.innerText = 'demo';
        } else {
            if (arduinoHealthSpan.innerHTML.includes('DEMO')) arduinoHealthSpan.innerHTML = '🟢 LIVE';
        }
    }, 1900);
}

// Fullscreen toggle (keep from your original)
const fullscreenBtn = document.getElementById('fullscreenModeBtn');
fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen();
        fullscreenBtn.textContent = 'Exit Fullscreen';
    } else {
        document.exitFullscreen();
        fullscreenBtn.textContent = 'Fullscreen';
    }
});
document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) {
        document.body.classList.add('fullscreen-active');
    } else {
        document.body.classList.remove('fullscreen-active');
        fullscreenBtn.textContent = 'Fullscreen';
    }
});

// Initialization
function init() {
    attachControlButtons();
    bindKeyboard();
    connectProBtn.addEventListener('click', connectWebSocketAndSerial);
    startDemoTelemetry();
    updateThrottleUI(0);
    addProLog("🏎️ Python backend version ready. Click CONNECT to select serial port.");
    addProLog("⚙️ Expected format: 'DIST:xx,BAT:x.x,SPD:xxx' or simple commands");
}
init();