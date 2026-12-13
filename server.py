"""Small local backend for the x2.html profile mockup."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import re
import uuid

ROOT = Path(__file__).resolve().parent
DATA_FILE = ROOT / "profiles.json"
SEED = {
    "profiles": [{
        "id": "elonmusk", "name": "Elon Musk", "username": "@elonmusk",
        "avatar": "https://pbs.twimg.com/profile_images/2122506092437504001/NSS4RHyZ_400x400.jpg",
        "cover": "", "bio": "", "joined": "September 2009", "following": "1,410",
        "followers": "239.2M", "verified": True,
        "posts": [
            {"id": "seed-1", "text": "True", "time": "6h", "replies": "920", "reposts": "792", "likes": "7.8K", "views": "1.8M"},
            {"id": "seed-2", "text": "Starlink is awesome", "time": "8h", "replies": "1.2K", "reposts": "3.4K", "likes": "28K", "views": "4.1M"}
        ]
    }]
}

def read_data():
    if not DATA_FILE.exists():
        write_data(SEED)
    return json.loads(DATA_FILE.read_text(encoding="utf-8"))

def write_data(data):
    DATA_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_json(self, payload, status=200):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/api/data":
            return self.send_json(read_data())
        if self.path == "/":
            self.path = "/x2.html"
        return super().do_GET()

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 100_000:
                return self.send_json({"error": "Request too large."}, 413)
            body = json.loads(self.rfile.read(length) or b"{}")
            data = read_data()
            if self.path == "/api/profiles":
                name = str(body.get("name", "")).strip()
                username = str(body.get("username", "")).strip().lstrip("@")
                if not name or not username:
                    return self.send_json({"error": "Name and username are required."}, 400)
                if any(p["username"].lower() == "@" + username.lower() for p in data["profiles"]):
                    return self.send_json({"error": "That username already exists."}, 409)
                profile = {
                    "id": uuid.uuid4().hex, "name": name[:80], "username": "@" + username[:50],
                    "avatar": str(body.get("avatar", "")).strip()[:1000],
                    "cover": str(body.get("cover", "")).strip()[:1000], "bio": str(body.get("bio", "")).strip()[:500],
                    "joined": str(body.get("joined", "")).strip()[:80],
                    "following": str(body.get("following", "0")).strip()[:30],
                    "followers": str(body.get("followers", "0")).strip()[:30],
                    "verified": bool(body.get("verified", False)), "posts": []
                }
                data["profiles"].insert(0, profile)
                write_data(data)
                return self.send_json({"profile": profile}, 201)
            match = re.fullmatch(r"/api/profiles/([^/]+)/posts", self.path)
            if match:
                profile = next((p for p in data["profiles"] if p["id"] == match.group(1)), None)
                if not profile:
                    return self.send_json({"error": "Profile not found."}, 404)
                content = str(body.get("text", "")).strip()
                if not content:
                    return self.send_json({"error": "Post text is required."}, 400)
                post = {"id": uuid.uuid4().hex, "text": content[:10000], "time": "now",
                        "replies": "0", "reposts": "0", "likes": "0", "views": "0"}
                profile["posts"].insert(0, post)
                write_data(data)
                return self.send_json({"post": post}, 201)
            return self.send_json({"error": "Not found."}, 404)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return self.send_json({"error": "Invalid JSON."}, 400)
        except (OSError, ValueError) as error:
            return self.send_json({"error": str(error)}, 500)

if __name__ == "__main__":
    print("Open http://127.0.0.1:8000/x2.html")
    ThreadingHTTPServer(("127.0.0.1", 8000), Handler).serve_forever()
