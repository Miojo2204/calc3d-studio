"""
Calc3D Studio — Servidor Local & API REST com Sistema de Contas (Python 3 Puro)

- Suporta múltiplas contas com senha protegida por hash PBKDF2-SHA256
- Cada conta tem seu arquivo isolado em data/accounts/<usuario>.json
- Mantém data/params.json como conta padrão / compatibilidade total
"""

import base64
import hashlib
import json
import mimetypes
import os
import re
import secrets
import shutil
import socket
import subprocess
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

PORT = int(os.environ.get("PORT", "3030"))
PRIVATE_GH_REPO = "Miojo2204/calc3d-dados-privados"
GH_EXE = shutil.which("gh") or r"C:\Program Files\GitHub CLI\gh.exe"
BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
DATA_DIR = BASE_DIR / "data"
DATA_FILE = DATA_DIR / "params.json"
ACCOUNTS_DIR = DATA_DIR / "accounts"
USERS_FILE = DATA_DIR / "users.json"
SESSIONS_FILE = DATA_DIR / "sessions.json"


def load_sessions() -> dict:
    if not SESSIONS_FILE.exists():
        return {}
    try:
        return json.loads(SESSIONS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_sessions(sessions: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = SESSIONS_FILE.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(sessions, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(SESSIONS_FILE)


SESSIONS = load_sessions()  # token -> username

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("image/svg+xml", ".svg")


def sanitize_username(u: str) -> str:
    return re.sub(r"[^a-z0-9_-]", "", (u or "").strip().lower())[:32]


def hash_password(password: str, salt: str) -> str:
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return dk.hex()


def read_users() -> dict:
    if not USERS_FILE.exists():
        return {}
    try:
        return json.loads(USERS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def write_users(users: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = USERS_FILE.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(users, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(USERS_FILE)


def get_data_file(username: str | None) -> Path:
    if username:
        ACCOUNTS_DIR.mkdir(parents=True, exist_ok=True)
        return ACCOUNTS_DIR / f"{username}.json"
    return DATA_FILE


def read_data(username: str | None = None) -> dict:
    target = get_data_file(username)
    if not target.exists():
        if DATA_FILE.exists():
            return json.loads(DATA_FILE.read_text(encoding="utf-8"))
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        empty = {"theme": "dark", "settings": {}, "printers": [], "inventory": [], "channels": [], "history": []}
        target.write_text(json.dumps(empty, indent=2, ensure_ascii=False), encoding="utf-8")
        return empty
    return json.loads(target.read_text(encoding="utf-8"))


def _sync_file_to_private_repo_bg(rel_path: str, data: dict, msg: str) -> None:
    """Envia backup/sync para o repositório PRIVADO usando o gh CLI já autenticado."""
    if not Path(GH_EXE).exists():
        return
    try:
        # 1. Verifica SHA atual (se já existir)
        sha = None
        res_get = subprocess.run(
            [GH_EXE, "api", f"repos/{PRIVATE_GH_REPO}/contents/{rel_path}"],
            capture_output=True, text=True, timeout=15
        )
        if res_get.returncode == 0:
            sha = json.loads(res_get.stdout).get("sha")
        # 2. Envia atualização em Base64
        b64 = base64.b64encode(json.dumps(data, indent=2, ensure_ascii=False).encode("utf-8")).decode("ascii")
        cmd = [
            GH_EXE, "api", "-X", "PUT", f"repos/{PRIVATE_GH_REPO}/contents/{rel_path}",
            "-f", f"message={msg}",
            "-f", f"content={b64}",
        ]
        if sha:
            cmd += ["-f", f"sha={sha}"]
        subprocess.run(cmd, capture_output=True, text=True, timeout=20)
    except Exception as exc:
        print(f"[GH Private Sync] Aviso: {exc}")


def sync_private_repo_async(rel_path: str, data: dict, msg: str) -> None:
    threading.Thread(target=_sync_file_to_private_repo_bg, args=(rel_path, data, msg), daemon=True).start()


def write_data(data: dict, username: str | None = None) -> None:
    target = get_data_file(username)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(target)
    # Sincroniza automaticamente no repositório PRIVADO via gh CLI (sem precisar de token no navegador!)
    rel_path = f"data/accounts/{username}.json" if username else "data/accounts/miojo2204.json"
    sync_private_repo_async(rel_path, data, f"Sync desktop ({username or 'miojo2204'})")


def calculate_via_api(inp: dict, state: dict) -> dict:
    printers = state.get("printers") or []
    printer = next((p for p in printers if p.get("id") == inp.get("printerId")), None)
    if not printer:
        printer = printers[0] if printers else {"watts": 150, "price": 3000, "lifespanHours": 4000, "maintPerHour": 0.5, "failureRate": 5}

    settings = state.get("settings") or {}
    inventory = state.get("inventory") or []
    default_price_kg = inventory[0]["pricePerKg"] if inventory else 120

    qty = max(1, int(inp.get("qty", 1)))
    print_hours = max(0.0, float(inp.get("printHours", 0)))
    weight_grams = max(0.0, float(inp.get("weightGrams", 0)))
    price_per_kg = max(0.0, float(inp.get("pricePerKg", default_price_kg)))
    kwh = max(0.0, float(inp.get("kwh", settings.get("defaultKwh", 0.92))))
    labor_hours = max(0.0, float(inp.get("laborMinutes", 0))) / 60.0
    labor_rate = max(0.0, float(inp.get("laborRate", settings.get("defaultLaborRate", 35))))
    extras_cost = max(0.0, float(inp.get("extrasCost", 0)))
    failure_rate = max(0.0, float(inp.get("failureRate", printer.get("failureRate", 5))))
    profit_pct = max(0.0, float(inp.get("profitPct", 100)))
    mode = "margin" if inp.get("pricingMode") == "margin" else "markup"

    material_cost = (weight_grams / 1000.0) * price_per_kg
    energy_cost = (float(printer.get("watts", 150)) / 1000.0) * print_hours * kwh
    depr_per_h = float(printer.get("price", 0)) / max(1.0, float(printer.get("lifespanHours", 4000)))
    machine_cost = (depr_per_h + float(printer.get("maintPerHour", 0))) * print_hours
    labor_cost = labor_hours * labor_rate
    failure_cost = (material_cost + energy_cost + machine_cost) * (failure_rate / 100.0)
    total_cost = material_cost + energy_cost + machine_cost + labor_cost + extras_cost + failure_cost

    if mode == "margin":
        direct_price = total_cost / (1.0 - min(95.0, profit_pct) / 100.0)
    else:
        direct_price = total_cost * (1.0 + profit_pct / 100.0)

    net_profit = direct_price - total_cost

    marketplaces = []
    for ch in state.get("channels") or []:
        pct = (float(ch.get("feePct", 0)) + float(ch.get("taxPct", 0))) / 100.0
        fixed = float(ch.get("fixedFee", 0))
        ship = float(ch.get("extraShipping", 0))
        price = None if pct >= 0.99 else (direct_price + fixed + ship) / (1.0 - pct)
        marketplaces.append({
            "id": ch.get("id"),
            "name": ch.get("name"),
            "price": round(price, 2) if price is not None else None,
            "unitPrice": round(price / qty, 2) if price is not None else None,
            "netProfit": round(net_profit, 2),
        })

    return {
        "totalCost": round(total_cost, 2),
        "directPrice": round(direct_price, 2),
        "unitPrice": round(direct_price / qty, 2),
        "netProfit": round(net_profit, 2),
        "breakdown": {
            "materialCost": round(material_cost, 2),
            "energyCost": round(energy_cost, 2),
            "machineCost": round(machine_cost, 2),
            "laborCost": round(labor_cost, 2),
            "extrasCost": round(extras_cost, 2),
            "failureCost": round(failure_cost, 2),
        },
        "marketplaces": marketplaces,
    }


def get_local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


class Calc3DHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print(f"[{datetime.now().strftime('%H:%M:%S')}] {self.address_string()} - {fmt % args}")

    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _send_json(self, code: int, payload):
        body = json.dumps(payload, indent=2, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._send_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length == 0:
            return {}
        if length > 10 * 1024 * 1024:
            raise ValueError("Payload muito grande")
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw)

    def _current_user(self) -> str | None:
        auth = self.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            tok = auth[7:].strip()
            return SESSIONS.get(tok)
        return None

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            return self._handle_api("GET", parsed.path)
        return self._serve_static(parsed.path)

    def do_POST(self):
        return self._handle_api("POST", urlparse(self.path).path)

    def do_PUT(self):
        return self._handle_api("PUT", urlparse(self.path).path)

    def do_PATCH(self):
        return self._handle_api("PATCH", urlparse(self.path).path)

    def do_DELETE(self):
        return self._handle_api("DELETE", urlparse(self.path).path)

    def _handle_api(self, method: str, path: str):
        parts = [p for p in path.split("/") if p]
        resource = parts[1] if len(parts) > 1 else ""
        item_id = parts[2] if len(parts) > 2 else None

        try:
            # --- AUTENTICAÇÃO / CONTAS ---
            if resource == "auth":
                if item_id == "register" and method == "POST":
                    body = self._read_json()
                    username = sanitize_username(body.get("username", ""))
                    password = str(body.get("password", ""))
                    display_name = str(body.get("displayName", "")).strip() or username
                    if len(username) < 3 or len(password) < 4:
                        return self._send_json(400, {"error": "Usuário (mín. 3 letras) e senha (mín. 4 caracteres) são obrigatórios."})
                    users = read_users()
                    if username in users:
                        return self._send_json(409, {"error": "Este usuário já existe."})
                    salt = secrets.token_hex(16)
                    users[username] = {
                        "username": username,
                        "displayName": display_name,
                        "salt": salt,
                        "hash": hash_password(password, salt),
                        "createdAt": datetime.now(timezone.utc).isoformat(),
                    }
                    write_users(users)
                    # Inicializa dados da conta a partir de params.json
                    initial_state = read_data(None)
                    initial_state.setdefault("settings", {})["brand"] = display_name
                    write_data(initial_state, username)
                    token = secrets.token_urlsafe(32)
                    SESSIONS[token] = username
                    save_sessions(SESSIONS)
                    return self._send_json(201, {"token": token, "user": {"username": username, "displayName": display_name}})

                if item_id == "login" and method == "POST":
                    body = self._read_json()
                    username = sanitize_username(body.get("username", ""))
                    password = str(body.get("password", ""))
                    users = read_users()
                    u = users.get(username)
                    if not u or hash_password(password, u["salt"]) != u["hash"]:
                        return self._send_json(401, {"error": "Usuário ou senha incorretos."})
                    token = secrets.token_urlsafe(32)
                    SESSIONS[token] = username
                    save_sessions(SESSIONS)
                    return self._send_json(200, {"token": token, "user": {"username": username, "displayName": u.get("displayName", username)}})

                if item_id == "me" and method == "GET":
                    username = self._current_user()
                    if not username:
                        return self._send_json(200, {"authenticated": False, "user": None})
                    u = read_users().get(username, {})
                    return self._send_json(200, {"authenticated": True, "user": {"username": username, "displayName": u.get("displayName", username)}})

                if item_id == "logout" and method == "POST":
                    auth = self.headers.get("Authorization", "")
                    if auth.startswith("Bearer "):
                        SESSIONS.pop(auth[7:].strip(), None)
                        save_sessions(SESSIONS)
                    return self._send_json(200, {"ok": True})

            username = self._current_user()
            state = read_data(username)

            if resource == "health" and method == "GET":
                return self._send_json(200, {"ok": True, "user": username, "time": datetime.now(timezone.utc).isoformat(), "file": str(get_data_file(username))})

            if resource == "state":
                if method == "GET":
                    return self._send_json(200, state)
                if method == "PUT":
                    body = self._read_json()
                    if not isinstance(body, dict):
                        return self._send_json(400, {"error": "Estado inválido"})
                    write_data(body, username)
                    return self._send_json(200, {"ok": True, "user": username, "savedAt": datetime.now(timezone.utc).isoformat()})

            if resource == "params" and method == "GET":
                return self._send_json(200, {
                    "settings": state.get("settings", {}),
                    "printers": state.get("printers", []),
                    "inventory": state.get("inventory", []),
                    "channels": state.get("channels", []),
                })

            if resource == "settings":
                if method == "GET":
                    return self._send_json(200, state.get("settings", {}))
                if method in ("PATCH", "PUT"):
                    patch = self._read_json()
                    state["settings"] = {**state.get("settings", {}), **patch}
                    write_data(state, username)
                    return self._send_json(200, state["settings"])

            if resource == "calculate" and method == "POST":
                inp = self._read_json()
                return self._send_json(200, calculate_via_api(inp, state))

            if resource in ("printers", "inventory", "channels", "history"):
                items = state.get(resource, [])
                if method == "GET":
                    if item_id:
                        found = next((x for x in items if x.get("id") == item_id), None)
                        return self._send_json(200, found) if found else self._send_json(404, {"error": "Item não encontrado"})
                    return self._send_json(200, items)
                if method == "POST":
                    item = self._read_json()
                    if not item.get("id"):
                        item["id"] = f"{resource[:2]}_{int(time.time() * 1000)}"
                    if resource == "history":
                        items.insert(0, item)
                    else:
                        items.append(item)
                    state[resource] = items
                    write_data(state, username)
                    return self._send_json(201, item)
                if method in ("PUT", "PATCH") and item_id:
                    patch = self._read_json()
                    for idx, x in enumerate(items):
                        if x.get("id") == item_id:
                            items[idx] = {**x, **patch, "id": item_id}
                            state[resource] = items
                            write_data(state, username)
                            return self._send_json(200, items[idx])
                    return self._send_json(404, {"error": "Item não encontrado"})
                if method == "DELETE" and item_id:
                    new_items = [x for x in items if x.get("id") != item_id]
                    if len(new_items) == len(items):
                        return self._send_json(404, {"error": "Item não encontrado"})
                    state[resource] = new_items
                    write_data(state, username)
                    return self._send_json(200, {"ok": True, "deletedId": item_id})

            return self._send_json(404, {"error": "Endpoint não encontrado"})
        except Exception as exc:
            return self._send_json(500, {"error": str(exc)})

    def _serve_static(self, req_path: str):
        rel = "index.html" if req_path in ("", "/") else req_path.lstrip("/")
        full_path = (PUBLIC_DIR / rel).resolve()
        if not str(full_path).startswith(str(PUBLIC_DIR.resolve())) or not full_path.is_file():
            self.send_response(404)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"Arquivo nao encontrado")
            return

        mime, _ = mimetypes.guess_type(str(full_path))
        if not mime:
            mime = "application/octet-stream"
        if mime.startswith("text/") or mime in ("application/javascript", "application/json"):
            mime += "; charset=utf-8"

        content = full_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-cache" if full_path.suffix in (".html", ".js", ".css") else "public, max-age=3600")
        self.end_headers()
        self.wfile.write(content)


def main():
    ip = get_local_ip()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Calc3DHandler)
    print("====================================================")
    print("  Calc3D Studio App + Contas + API REST (Python 3)")
    print("====================================================")
    print(f"  No PC:      http://localhost:{PORT}")
    print(f"  No Celular: http://{ip}:{PORT}")
    print(f"  API Params: http://localhost:{PORT}/api/params")
    print(f"  Dados JSON: {DATA_FILE}")
    print("====================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor encerrado.")
        server.server_close()


if __name__ == "__main__":
    main()
