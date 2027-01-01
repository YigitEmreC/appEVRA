"""A stand-in for EvrAI's voice conversation, to test the app's side without Gemini.

    python appEVRA/tools/voice_test/server.py [--port 8766] [--max-seconds 600]

It answers like the Evra website's assistant (webEVRA functions/api/assistant.js and
assistant-live.js) as far as the app's voice conversation, personalities and chat need:

    GET  /health, POST /chat, /outcome, /reset     the chat (canned answers that show the personality)
    GET  /live                                      the voice WebSocket, same messages as the website's
    GET  /api/status, /api/me                       a signed-in test admin for the app's sign-in gate

Point the app at it in developer mode (Settings: assistant address http://localhost:8766,
accounts server http://localhost:8766/api) and sign in with the token "voice-test".

What the fake EvrAI does (no real speech recognition):
  * speech on the microphone followed by a short silence: it "hears" a voice message and answers
    with a made-up voice (a hum) and a transcript;
  * speaking while it talks interrupts it, like Gemini;
  * typed text: "ışık" / "lamba" / "led" with "aç" or "kapat" switches the first light (a change the
    app runs at once), "kumanda" presses the power key (or the first key) of the first remote saved in
    Kumandalar (also at once), "otomasyon" prepares a new automation (a card to approve), "sahne"
    starts a scene, anything else is echoed back.
Everything the app sends is printed (sizes and kinds, not the audio).
"""

import argparse
import asyncio
import base64
import json
import math
import struct
import sys
import time

from aiohttp import WSMsgType, web

TOKEN = "voice-test"
USER = {"id": "voice-test", "name": "Ses Testi", "username": "voice-test", "role": "admin", "features": {"ai": True}, "disabled": False}
RATE_OUT = 24000


def log(*parts):
    print(time.strftime("%H:%M:%S"), *parts, flush=True)


def cors(request, resp):
    origin = request.headers.get("Origin")
    if origin:
        resp.headers["Access-Control-Allow-Origin"] = origin
        resp.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
        resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        resp.headers["Vary"] = "Origin"
    return resp


def authed(request):
    return request.headers.get("Authorization", "") == f"Bearer {TOKEN}"


def hum(seconds, pitch=180.0):
    """A made-up voice: a soft hum that rises and falls like syllables, PCM16 at 24 kHz."""
    n = int(seconds * RATE_OUT)
    out = bytearray()
    for i in range(n):
        t = i / RATE_OUT
        env = (0.5 - 0.5 * math.cos(2 * math.pi * 4.2 * t)) * min(1.0, t * 8, (seconds - t) * 8)
        v = env * 0.22 * (math.sin(2 * math.pi * pitch * t) + 0.4 * math.sin(2 * math.pi * pitch * 2.01 * t))
        out += struct.pack("<h", int(max(-1, min(1, v)) * 32767))
    return bytes(out)


class Conversation:
    def __init__(self, ws, max_seconds):
        self.ws = ws
        self.max_seconds = max_seconds
        self.pieces = {}
        self.home = None
        self.ready = False
        self.speaking = None      # the task sending EvrAI's voice
        self.loud = 0             # loud microphone frames in a row
        self.heard_at = 0.0       # when speech was last heard
        self.speech_started = 0.0
        self.waiting = {}         # call id -> future with the app's result
        self.calls = 0
        self.used = 3
        self.persona = None

    async def send(self, msg):
        if not self.ws.closed:
            await self.ws.send_str(json.dumps(msg, ensure_ascii=False))

    # ---- EvrAI talking ----

    async def say(self, text, pitch=180.0):
        """Speaks `text`: transcript pieces and audio in real time, then the end of the turn."""
        words = text.split()
        seconds = max(1.0, 0.32 * len(words))
        audio = hum(seconds, pitch)
        chunk = RATE_OUT // 10 * 2  # 100 ms
        per_word = max(1, (len(audio) // chunk) // max(1, len(words)))
        sent_words = 0
        try:
            for k, i in enumerate(range(0, len(audio), chunk)):
                msg = {"serverContent": {"modelTurn": {"parts": [{"inlineData": {"mimeType": f"audio/pcm;rate={RATE_OUT}", "data": base64.b64encode(audio[i:i + chunk]).decode()}}]}}}
                if k % per_word == 0 and sent_words < len(words):
                    msg["serverContent"]["outputTranscription"] = {"text": ("" if sent_words == 0 else " ") + words[sent_words]}
                    sent_words += 1
                await self.send(msg)
                await asyncio.sleep(0.09)
            if sent_words < len(words):
                await self.send({"serverContent": {"outputTranscription": {"text": " " + " ".join(words[sent_words:])}}})
            await self.send({"serverContent": {"generationComplete": True}})
            await self.send({"serverContent": {"turnComplete": True}})
        except asyncio.CancelledError:
            raise

    def talk(self, text, pitch=180.0):
        if self.speaking and not self.speaking.done():
            self.speaking.cancel()
        self.speaking = asyncio.create_task(self.say(text, pitch))

    async def interrupt(self):
        if self.speaking and not self.speaking.done():
            self.speaking.cancel()
            log("interrupted by the person")
            await self.send({"serverContent": {"interrupted": True}})

    # ---- changes, like the website's propose_* tools ----

    def first(self, domain):
        for s in (self.home or {}).get("snapshot", {}).get("states", []):
            if s.get("entity_id", "").startswith(domain + "."):
                return s
        return None

    async def change(self, proposal):
        self.calls += 1
        call = f"call{self.calls}"
        fut = asyncio.get_running_loop().create_future()
        self.waiting[call] = fut
        await self.send({"type": "change", "call": call, "proposal": proposal})
        try:
            return await asyncio.wait_for(fut, 20)
        except asyncio.TimeoutError:
            return None
        finally:
            self.waiting.pop(call, None)

    async def on_text(self, text):
        low = text.lower()
        if any(w in low for w in ("ışık", "isik", "lamba", "led")) and any(w in low for w in ("aç", "kapat", "ac")):
            light = self.first("light")
            if not light:
                self.talk("Evde ışık bulamadım.")
                return
            on = "kapat" not in low
            name = light.get("attributes", {}).get("friendly_name", light["entity_id"])
            r = await self.change({
                "id": f"p{int(time.time() * 1000) % 100000000:08x}", "kind": "control",
                "title": f"{name} {'aç' if on else 'kapat'}", "details": [], "danger": False, "editable": False,
                "action": {"type": "control", "steps": [{"domain": "light", "service": "turn_on" if on else "turn_off", "entity_id": light["entity_id"]}]},
            })
            log("result for the light:", r)
            if r and r.get("status") == "done":
                self.talk(f"Tamamdır, {name} {'açıldı' if on else 'kapandı'}.")
            elif r and r.get("status") == "failed":
                self.talk(f"Olmadı: {r.get('detail', '')}")
            else:
                self.talk("Ekranda onayınızı bekliyor.")
        elif "kumanda" in low:
            # Like the Worker's propose_remote_key: a key of a remote saved in Kumandalar.
            remote = next(iter((self.home or {}).get("remotes") or []), None)
            keys = (remote or {}).get("keys") or []
            if not keys:
                self.talk("Kumandalar'da kayıtlı bir kumanda bulamadım.")
                return
            key = next((k for k in keys if k.get("k") == "power"), keys[0])
            r = await self.change({
                "id": f"p{int(time.time() * 1000) % 100000000:08x}", "kind": "press",
                "title": f"{remote['name']}: '{key['label']}' tuşuna bas", "details": [], "danger": False, "editable": False,
                "action": {"type": "remote_key", "remote": remote["id"], "key": key["k"], "times": 1},
            })
            log("result for the remote key:", r)
            if r and r.get("status") == "done":
                self.talk(f"Tamamdır, {remote['name']} için {key['label']} tuşuna bastım.")
            elif r and r.get("status") == "failed":
                self.talk(f"Olmadı: {r.get('detail', '')}")
            else:
                self.talk("Ekranda onayınızı bekliyor.")
        elif "otomasyon" in low:
            light = self.first("light")
            eid = light["entity_id"] if light else "light.demo"
            r = await self.change({
                "id": f"p{int(time.time() * 1000) % 100000000:08x}", "kind": "automation",
                "title": "Yeni otomasyon: her gece 23:30'da ışığı kapat", "details": ["Her gün 23:30", "Işık kapanır"], "danger": False, "editable": True,
                "action": {"type": "automation_save", "config": {
                    "alias": "Her gece ışığı kapat (ses testi)", "description": "Ses testi sunucusunun önerisi", "mode": "single",
                    "triggers": [{"trigger": "time", "at": "23:30:00"}], "conditions": [],
                    "actions": [{"action": "light.turn_off", "target": {"entity_id": eid}}]}},
            })
            log("result for the automation:", r)
            self.talk("Otomasyonu hazırladım, ekranda onayınızı bekliyor." if r and r.get("status") == "card" else "Otomasyonu kaydettim.")
        elif "sahne" in low:
            r = await self.change({
                "id": f"p{int(time.time() * 1000) % 100000000:08x}", "kind": "scene", "title": "Film sahnesini başlat",
                "details": [], "danger": False, "editable": False, "action": {"type": "scene", "scene": "movie", "rooms": "all"},
            })
            log("result for the scene:", r)
            self.talk("Film sahnesi başladı." if r and r.get("status") == "done" else f"Sahne olmadı: {(r or {}).get('detail', 'yanıt yok')}")
        else:
            style = (self.persona or {}).get("name") or "EvrAI"
            self.talk(f"{style} olarak duydum: {text}")

    # ---- the microphone ----

    async def on_audio(self, data):
        if not self.ready or len(data) % 2:
            return
        n = len(data) // 2
        samples = struct.unpack(f"<{n}h", data)
        rms = math.sqrt(sum(s * s for s in samples) / max(1, n)) / 32768
        now = time.monotonic()
        if rms > 0.04:
            self.loud += 1
            if self.loud >= 3:
                if not self.heard_at:
                    self.speech_started = now
                self.heard_at = now
                await self.interrupt()
        else:
            self.loud = 0
            if self.heard_at and now - self.heard_at > 0.7:
                spoke = self.heard_at - self.speech_started + 0.3
                self.heard_at = 0.0
                await self.send({"serverContent": {"inputTranscription": {"text": f"(yaklaşık {spoke:.1f} saniyelik bir sesli mesaj)"}}})
                self.talk("Sizi duydum. Bu bir test sunucusu; gerçek yanıtlar için Gemini gerekir.", pitch=200.0)

    # ---- the conversation ----

    async def start(self, msg):
        n = len(self.pieces)
        text = "".join(self.pieces[i] for i in range(n))
        self.home = json.loads(text)
        self.persona = msg.get("persona")
        log(f"start: token ok={msg.get('token') == TOKEN} home={len(text)} chars in {n} piece(s), states={len(self.home.get('snapshot', {}).get('states', []))}, persona={json.dumps(self.persona, ensure_ascii=False)}, lang={msg.get('lang')}")
        if msg.get("token") != TOKEN:
            await self.send({"type": "end", "reason": "signin", "error": "Oturumunuz sona erdi. (ses testi: token 'voice-test' olmalı)"})
            await self.ws.close()
            return
        await asyncio.sleep(0.4)
        self.ready = True
        await self.send({"type": "ready", "model": "fake-live", "voice": (self.persona or {}).get("voice"), "used": self.used, "limit": 250, "max_seconds": self.max_seconds})
        asyncio.create_task(self.clock())
        self.talk(f"Merhaba, ben {(self.persona or {}).get('name') or 'EvrAI'}. Sizi dinliyorum.")

    async def clock(self):
        started = time.monotonic()
        while not self.ws.closed:
            await asyncio.sleep(1)
            if time.monotonic() - started >= self.max_seconds:
                await self.send({"type": "end", "reason": "time"})
                await self.ws.close()
                return
            if int(time.monotonic() - started) % 60 == 59:
                self.used += 1
                await self.send({"type": "usage", "used": self.used, "limit": 250})

    async def on_message(self, raw):
        msg = json.loads(raw)
        kind = msg.get("type")
        if kind == "home":
            self.pieces[int(msg["i"])] = msg["data"]
        elif kind == "start":
            await self.start(msg)
        elif kind == "text":
            log("text:", msg.get("text"))
            # In the background: it waits for the app's "result", which arrives on this same loop.
            asyncio.create_task(self.on_text(msg.get("text", "")))
        elif kind == "pause":
            log("microphone muted")
        elif kind == "states":
            log("states changed:", ", ".join(f"{s.get('entity_id')}={s.get('state')}" for s in msg.get("states", [])))
        elif kind == "result":
            fut = self.waiting.get(msg.get("call"))
            if fut and not fut.done():
                fut.set_result(msg)
        elif kind == "outcome":
            log("outcome:", msg)
            word = {"done": "onaylandı ve yapıldı", "failed": "onaylandı ama olmadı", "cancelled": "iptal edildi"}.get(msg.get("status"), "?")
            self.talk(f"Değişiklik {word}.")
        elif kind == "stop":
            log("stopped by the app")
            await self.ws.close()


async def live(request):
    ws = web.WebSocketResponse(max_msg_size=1024 * 1024)
    await ws.prepare(request)
    log("voice: connected from", request.headers.get("Origin"))
    conv = Conversation(ws, request.app["max_seconds"])
    try:
        async for m in ws:
            if m.type == WSMsgType.TEXT:
                await conv.on_message(m.data)
            elif m.type == WSMsgType.BINARY:
                await conv.on_audio(m.data)
            elif m.type == WSMsgType.ERROR:
                break
    finally:
        if conv.speaking:
            conv.speaking.cancel()
        log("voice: closed")
    return ws


async def preflight(request):
    return cors(request, web.Response(status=204))


async def health(request):
    return cors(request, web.json_response({"ok": True, "key": True, "model": "fake", "access": authed(request), "used": 3, "limit": 250}))


async def chat(request):
    body = await request.json()
    persona = body.get("persona")
    log(f"chat: {body.get('message')!r} persona={json.dumps(persona, ensure_ascii=False)}")
    name = (persona or {}).get("name") or "EvrAI"
    reply = f"({name} kişiliğiyle) Bu, ses testi sunucusunun hazır yanıtı. Sorunuz: {body.get('message')}"
    return cors(request, web.json_response({"reply": reply, "model": "fake", "proposals": [], "usage": {"used": 4, "limit": 250}}))


async def ok(request):
    return cors(request, web.json_response({"ok": True}))


async def status(request):
    return cors(request, web.json_response({"ok": True, "kind": "stand-in", "setup": False}))


async def me(request):
    if not authed(request):
        return cors(request, web.json_response({"error": "Oturum yok."}, status=401))
    return cors(request, web.json_response(USER))


def main():
    # The Windows console's code page can't show Turkish letters.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--port", type=int, default=8766)
    ap.add_argument("--max-seconds", type=int, default=600)
    a = ap.parse_args()
    app = web.Application()
    app["max_seconds"] = a.max_seconds
    app.router.add_get("/live", live)
    app.router.add_get("/health", health)
    app.router.add_post("/chat", chat)
    app.router.add_post("/outcome", ok)
    app.router.add_post("/reset", ok)
    app.router.add_get("/api/status", status)
    app.router.add_get("/api/me", me)
    app.router.add_route("OPTIONS", "/{tail:.*}", preflight)
    log(f"voice test server on http://localhost:{a.port} (token '{TOKEN}')")
    web.run_app(app, host="127.0.0.1", port=a.port, print=None)


if __name__ == "__main__":
    main()
