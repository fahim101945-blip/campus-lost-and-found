"""Run the Campus Lost & Found application on the local machine."""
import base64
import binascii
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
from contextlib import contextmanager
from http.cookies import CookieError, SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs
from wsgiref.simple_server import make_server

ROOT = Path(__file__).resolve().parent
DATABASE = ROOT / "items.sqlite3"
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/hero.webp": ("hero.webp", "image/webp"),
    "/premium.css": ("premium.css", "text/css; charset=utf-8"),
    "/premium.js": ("premium.js", "text/javascript; charset=utf-8"),
    "/hero-library.jpg": ("hero-library.jpg", "image/jpeg"),
}
CATEGORIES = ("Accessories", "Bags", "Clothing", "Electronics", "Keys", "Other")
LOCATIONS = ("Library", "Cafeteria", "Main entrance", "Lecture block", "Sports hall", "Student union", "Car park", "Other")
TEAM_ACCOUNTS = {
    "FAHIM01": ("Fahim", "CampusFahim41!"),
    "FAHIMUL02": ("Fahimul", "CampusFahimul62!"),
    "HAKIM03": ("Hakim", "CampusHakim83!"),
}
SESSION_LIFETIME = 8 * 60 * 60
MAX_PHOTO = 2 * 1024 * 1024
MAX_JSON = 4 * ((MAX_PHOTO + 2) // 3) + 8192
REPORT_FIELDS = """
    id, title, kind, category, location, description, status, created_at,
    owner_id, photo IS NOT NULL AS has_photo, held_at
"""


@contextmanager
def connect():
    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialise():
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        existing = db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'reports'").fetchone()
        db.execute("""
            CREATE TABLE IF NOT EXISTS reports (
                id INTEGER PRIMARY KEY,
                title TEXT NOT NULL,
                kind TEXT NOT NULL CHECK (kind IN ('Lost', 'Found')),
                category TEXT NOT NULL,
                location TEXT NOT NULL,
                description TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Resolved')),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                owner_id TEXT,
                photo BLOB
            )
        """)
        columns = {row["name"] for row in db.execute("PRAGMA table_info(reports)")}
        for name, definition in (("owner_id", "TEXT"), ("photo", "BLOB"), ("held_at", "TEXT")):
            if name not in columns:
                db.execute(f"ALTER TABLE reports ADD COLUMN {name} {definition}")
        db.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                student_id TEXT NOT NULL,
                expires_at INTEGER NOT NULL
            )
        """)

        db.execute("CREATE TABLE IF NOT EXISTS claims (id INTEGER PRIMARY KEY, report_id INTEGER NOT NULL, claimant TEXT NOT NULL, note TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Pending', UNIQUE(report_id, claimant))")
        db.execute("CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY, student TEXT NOT NULL UNIQUE, rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), comment TEXT NOT NULL, illustrative INTEGER NOT NULL DEFAULT 0)")
        if "updated_at" not in {r["name"] for r in db.execute("PRAGMA table_info(reviews)")}:
            db.execute("ALTER TABLE reviews ADD COLUMN updated_at TEXT")
        db.execute("DELETE FROM reviews WHERE illustrative=1")
        db.execute("CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, student TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)")


def log(db, student, message):
    db.execute("INSERT INTO activity(student,message) VALUES (?,?)", (student,message))



def public_report(row, student):
    data = dict(row)
    owner = data.pop("owner_id")
    data["owned"] = student is not None and student == owner
    data["photo_url"] = f"/api/reports/{data['id']}/photo" if data.pop("has_photo") else None
    return data


def list_reports(query, student):
    with connect() as db:
        rows = db.execute(f"""
            SELECT {REPORT_FIELDS} FROM reports
            WHERE instr(lower(title || ' ' || location || ' ' || description), lower(?)) > 0
            ORDER BY id DESC
        """, (query,)).fetchall()
    return [public_report(row, student) for row in rows]


def read_photo(encoded):
    if encoded is None or encoded == "":
        return None
    if not isinstance(encoded, str) or len(encoded) > MAX_JSON:
        raise ValueError("Choose a photo up to 2 MB.")
    try:
        photo = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        raise ValueError("The photo could not be read.") from None
    if len(photo) > MAX_PHOTO:
        raise ValueError("Choose a photo up to 2 MB.")
    if len(photo) < 8 or not photo.startswith(b"\xff\xd8\xff") or not photo.endswith(b"\xff\xd9"):
        raise ValueError("The photo could not be read as JPEG.")
    return photo


def create_report(data, student):
    fields = {}
    labels = {"title": ("item name", 80), "location": ("campus location", 100),
              "description": ("description", 400)}
    for name, (label, limit) in labels.items():
        value = data.get(name)
        if not isinstance(value, str) or not 1 <= len(value.strip()) <= limit:
            raise ValueError(f"Enter a {label} between 1 and {limit} characters.")
        fields[name] = value.strip()

    kind, category = data.get("kind"), data.get("category")
    if kind not in ("Lost", "Found") or category not in CATEGORIES:
        raise ValueError("Choose a valid report type and category.") 
    if fields["location"] not in LOCATIONS:
        raise ValueError("Choose a campus location from the list.")
    held_at = data.get("held_at") or None
    if kind == "Lost":
        held_at = None
    elif held_at not in ("Reception", "Security desk", "Library desk", "With the finder"):
        raise ValueError("Choose where the found item is now.")
    photo = read_photo(data.get("photo"))
    with connect() as db:
        result = db.execute("""
            INSERT INTO reports (title, kind, category, location, description, owner_id, photo, held_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """, (fields["title"], kind, category, fields["location"], fields["description"], student, photo, held_at))
        log(db, student, "Created report: " + fields["title"])
        row = db.execute(f"SELECT {REPORT_FIELDS} FROM reports WHERE id = ?", (result.lastrowid,)).fetchone()
    return public_report(row, student)


def session_key(environ):
    try:
        cookie = SimpleCookie(environ.get("HTTP_COOKIE", ""))
    except CookieError:
        return None
    token = cookie.get("campus_session")
    if token and len(token.value) == 43 and token.value.isascii():
        return hashlib.sha256(token.value.encode()).hexdigest()
    return None


def student_for(key):
    if key:
        with connect() as db:
            row = db.execute("""
                SELECT student_id FROM sessions WHERE token_hash = ? AND expires_at > ?
            """, (key, int(time.time()))).fetchone()
            if row:
                return row["student_id"]
    return None


def read_json(environ, limit):
    if environ.get("CONTENT_TYPE", "").partition(";")[0].strip() != "application/json":
        raise ValueError("Send the information as JSON.")
    try:
        length = int(environ.get("CONTENT_LENGTH") or 0)
        if not 1 <= length <= limit:
            raise ValueError
        payload = json.loads(environ["wsgi.input"].read(length))
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise ValueError("Invalid or oversized request.") from None
    if not isinstance(payload, dict):
        raise ValueError("Send the information as a JSON object.")
    return payload


def response(start_response, status, body, content_type="application/json; charset=utf-8", extra=()):
    if not isinstance(body, bytes):
        body = json.dumps(body).encode("utf-8")
    start_response(status, [
        ("Content-Type", content_type),
        ("Content-Length", str(len(body))),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
        ("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"),
        *extra,
    ])
    return [body]


def application(environ, start_response):
    path, method = environ["PATH_INFO"], environ["REQUEST_METHOD"]

    def reply(status, body, **kwargs):
        return response(start_response, status, body, **kwargs)

    if method == "GET" and path.startswith("/item-images/"):
        name = path.removeprefix("/item-images/")
        stem, dot, ext = name.rpartition(".")
        if dot and ext in ("png", "jpg") and stem.replace("-", "").isalnum():
            asset = ROOT / "static" / "item-images" / name
            if asset.is_file():
                kind = "image/png" if ext == "png" else "image/jpeg"
                return reply("200 OK", asset.read_bytes(), content_type=kind)
    if method == "GET" and path in ASSETS:
        filename, content_type = ASSETS[path]
        return reply("200 OK", (ROOT / "static" / filename).read_bytes(), content_type=content_type)

    key = session_key(environ)
    student = student_for(key)
    if method == "GET" and path == "/api/session":
        account = TEAM_ACCOUNTS.get(student)
        return reply("200 OK", {"student_id": student, "name": account[0] if account else None})
    if method == "POST" and path == "/api/session":
        try:
            data = read_json(environ, 4096)
        except ValueError as error:
            return reply("400 Bad Request", {"error": str(error)})
        student_id = str(data.get("student_id", "")).strip().upper()
        password = str(data.get("password", "")).encode("utf-8", errors="replace")
        account = TEAM_ACCOUNTS.get(student_id)
        if not account or not hmac.compare_digest(password, account[1].encode()):
            return reply("401 Unauthorized", {"error": "That student ID or password is incorrect."})
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with connect() as db:
            db.execute("DELETE FROM sessions WHERE expires_at <= ? OR token_hash = ?", (now, key))
            db.execute("INSERT INTO sessions VALUES (?, ?, ?)",
                       (hashlib.sha256(token.encode()).hexdigest(), student_id, now + SESSION_LIFETIME))
        cookie = f"campus_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_LIFETIME}"
        return reply("200 OK", {"student_id": student_id, "name": account[0]},
                     extra=[("Set-Cookie", cookie)])
    if method == "DELETE" and path == "/api/session":
        with connect() as db:
            db.execute("DELETE FROM sessions WHERE token_hash = ?", (key,))
        cookie = "campus_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"
        return reply("200 OK", {}, extra=[("Set-Cookie", cookie)])

    if path == "/api/reports" and method == "GET":
        query = parse_qs(environ["QUERY_STRING"]).get("q", [""])[0].strip()
        if len(query) > 80:
            return reply("400 Bad Request", {"error": "Search up to 80 characters."})
        return reply("200 OK", list_reports(query, student))
    if path == "/api/reports" and method == "POST":
        if not student:
            return reply("401 Unauthorized", {"error": "Sign in to submit a report."})
        try:
            report = create_report(read_json(environ, MAX_JSON), student)
        except ValueError as error:
            return reply("400 Bad Request", {"error": str(error)})
        return reply("201 Created", report)

    if path == "/api/overview" and method == "GET":
        with connect() as db:
            counts = dict(db.execute("SELECT count(*) total, count(CASE WHEN kind='Lost' AND status='Open' THEN 1 END) lost, count(CASE WHEN kind='Found' AND status='Open' THEN 1 END) found, count(CASE WHEN status='Resolved' THEN 1 END) returned FROM reports").fetchone())
            counts.update(dict(db.execute("SELECT count(CASE WHEN status='Pending' THEN 1 END) pending, count(CASE WHEN status='Rejected' THEN 1 END) rejected, count(*) claims_total FROM claims").fetchone()))
        return reply("200 OK", counts)
    if path == "/api/reviews" and method == "GET":
        with connect() as db:
            rows = []
            for r in db.execute("SELECT r.student,r.rating,r.comment,r.updated_at,p.avatar FROM reviews r LEFT JOIN profiles p ON p.student=r.student WHERE r.illustrative=0 ORDER BY r.id DESC"):
                rows.append({"name": TEAM_ACCOUNTS.get(r["student"], ("Member",))[0], "rating":r["rating"], "comment":r["comment"], "date":r["updated_at"], "avatar":base64.b64encode(r["avatar"]).decode() if r["avatar"] else None})
        return reply("200 OK", rows)
    if path == "/api/reviews" and method == "POST":
        if not student: return reply("401 Unauthorized", {"error":"Sign in first."})
        try:
            d=read_json(environ,4096); rating=d.get('rating'); comment=d.get('comment')
            if type(rating) is not int or not 1<=rating<=5 or not isinstance(comment,str) or not 5<=len(comment.strip())<=500: raise ValueError('Choose 1–5 stars and enter 5–500 characters.')
            with connect() as db:
                db.execute("INSERT INTO reviews(student,rating,comment,updated_at) VALUES (?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(student) DO UPDATE SET rating=excluded.rating,comment=excluded.comment,illustrative=0,updated_at=CURRENT_TIMESTAMP",(student,rating,comment.strip()))
        except ValueError as e: return reply("400 Bad Request", {"error":str(e)})
        return reply("200 OK", {})
    if path == "/api/dashboard" and method == "GET":
        if not student: return reply("401 Unauthorized", {"error":"Sign in first."})
        with connect() as db:
            claims = db.execute("SELECT c.id,c.note,c.status,r.title,c.claimant,r.owner_id FROM claims c JOIN reports r ON r.id=c.report_id WHERE c.claimant=? OR r.owner_id=? OR ?='FAHIM01' ORDER BY c.id DESC", (student,student,student)).fetchall()
            activity = db.execute("SELECT message,created_at FROM activity WHERE student=? ORDER BY id DESC LIMIT 30", (student,)).fetchall()
            reports = [dict(r) for r in db.execute("SELECT id,title,kind,status,location FROM reports WHERE owner_id=? ORDER BY id DESC",(student,))]
        return reply("200 OK", {"reports":reports,"claims":[dict(c) | {"can_review":c["owner_id"]==student or student=="FAHIM01"} for c in claims],"activity":[dict(a) for a in activity],"admin":student=="FAHIM01"})
    if path.startswith("/api/claims/") and method == "PATCH":
        if not student: return reply("401 Unauthorized", {"error":"Sign in first."})
        try:
            ident=int(path.rsplit('/',1)[1]); decision=read_json(environ,4096).get('status')
            if decision not in ('Approved','Rejected'): raise ValueError('Invalid decision.')
        except ValueError as e: return reply("400 Bad Request", {"error":str(e)})
        with connect() as db:
            c=db.execute("SELECT c.*,r.owner_id,r.title,r.status AS report_status FROM claims c JOIN reports r ON r.id=c.report_id WHERE c.id=?",(ident,)).fetchone()
            if not c or (c['owner_id']!=student and student!='FAHIM01'): return reply("403 Forbidden", {"error":"Not authorised."})
            if c['status']!='Pending' or c['report_status']!='Open': return reply("409 Conflict", {"error":"Claim is no longer pending or report is closed."})
            db.execute("UPDATE claims SET status=? WHERE id=?",(decision,ident)); log(db,c['claimant'],decision+' claim: '+c['title']); log(db,student,decision+' claim: '+c['title'])
            if decision=='Approved':
                db.execute("UPDATE reports SET status='Resolved' WHERE id=?",(c['report_id'],)); db.execute("UPDATE claims SET status='Rejected' WHERE report_id=? AND status='Pending'",(c['report_id'],))
        return reply("200 OK", {})
    if path.startswith("/api/reports/"):
        ident, _, suffix = path.removeprefix("/api/reports/").partition("/")
        if ident.isascii() and ident.isdecimal() and len(ident) <= 18:
            if method == "POST" and suffix == "claim":
                if not student: return reply("401 Unauthorized", {"error":"Sign in first."})
                try:
                    note=read_json(environ,4096).get('note','')
                    if not isinstance(note,str) or not 10<=len(note.strip())<=500: raise ValueError('Provide 10–500 characters of ownership evidence.')
                    with connect() as db:
                        r=db.execute("SELECT * FROM reports WHERE id=?",(int(ident),)).fetchone()
                        if not r or r['kind']!='Found' or r['status']!='Open' or r['owner_id']==student: raise ValueError('This item cannot be claimed.')
                        db.execute("INSERT INTO claims(report_id,claimant,note) VALUES (?,?,?)",(int(ident),student,note.strip())); log(db,student,'Claim submitted: '+r['title']); log(db,r['owner_id'] or 'FAHIM01','New claim: '+r['title'])
                except (ValueError,sqlite3.IntegrityError) as e: return reply("400 Bad Request", {"error": 'A claim already exists.' if isinstance(e,sqlite3.IntegrityError) else str(e)})
                return reply("201 Created", {})
            if method in ('PUT','DELETE') and not suffix:
                if not student: return reply("401 Unauthorized", {"error":"Sign in first."})
                with connect() as db:
                    r=db.execute("SELECT * FROM reports WHERE id=?",(int(ident),)).fetchone()
                    if not r or (r['owner_id']!=student and student!='FAHIM01'): return reply("403 Forbidden", {"error":"Not authorised."})
                    if method=='DELETE':
                        db.execute("DELETE FROM claims WHERE report_id=?",(int(ident),)); db.execute("DELETE FROM reports WHERE id=?",(int(ident),)); log(db,student,'Deleted report: '+r['title'])
                    else:
                        try:
                            d=read_json(environ,4096); values=[d.get(k,'') for k in ('title','location','description')]
                            if any(not isinstance(v,str) or not 1<=len(v.strip())<=n for v,n in zip(values,(80,100,400))): raise ValueError('Check report fields.')
                        except ValueError as e: return reply("400 Bad Request", {"error":str(e)})
                        db.execute("UPDATE reports SET title=?,location=?,description=? WHERE id=?",(*[v.strip() for v in values],int(ident))); log(db,student,'Updated report: '+values[0])
                return reply("200 OK", {})
            if method == "GET" and suffix == "photo":
                with connect() as db:
                    row = db.execute("SELECT photo FROM reports WHERE id = ?", (int(ident),)).fetchone()
                if row and row["photo"]:
                    return reply("200 OK", row["photo"], content_type="image/jpeg")
            if method == "PATCH" and not suffix:
                if not student:
                    return reply("401 Unauthorized", {"error": "Sign in to update a report."})
                with connect() as db:
                    row = db.execute("SELECT owner_id FROM reports WHERE id = ?", (int(ident),)).fetchone()
                    if row and (row["owner_id"] == student or student == "FAHIM01"):
                        db.execute("UPDATE reports SET status = 'Resolved' WHERE id = ?", (int(ident),))
                        db.execute("UPDATE claims SET status='Rejected' WHERE report_id=? AND status='Pending'",(int(ident),))
                        return reply("200 OK", {"status": "Resolved"})
                    if row:
                        return reply("403 Forbidden", {"error": "Only the reporter can resolve this item."})
    return reply("404 Not Found", {"error": "Page or report not found."})


if __name__ == "__main__":
    initialise()
    import ultimate, sys
    ultimate.install(sys.modules[__name__])
    port = int(os.environ.get("LOST_FOUND_PORT", "8000"))
    with make_server("127.0.0.1", port, application) as server:
        print(f"Open http://127.0.0.1:{port} in your browser", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
