import csv,io,hashlib,hmac,secrets,sqlite3,base64
import qrcode
from qrcode.image.svg import SvgPathImage

def install(a):
    original=a.application
    a.ASSETS['/ultimate.js']=('ultimate.js','text/javascript; charset=utf-8')
    with a.connect() as db:
        db.executescript('''CREATE TABLE IF NOT EXISTS profiles(student TEXT PRIMARY KEY,department TEXT NOT NULL DEFAULT '',avatar BLOB,password_hash TEXT);
        CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,sender TEXT,recipient TEXT,body TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS collection(claim_id INTEGER PRIMARY KEY,code TEXT UNIQUE,used INTEGER DEFAULT 0);
        CREATE TABLE IF NOT EXISTS timeline(id INTEGER PRIMARY KEY,report_id INTEGER,event TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TRIGGER IF NOT EXISTS track_report AFTER INSERT ON reports BEGIN INSERT INTO timeline(report_id,event) VALUES(new.id,'Reported: '||new.kind); END;
        CREATE TRIGGER IF NOT EXISTS track_claim AFTER INSERT ON claims BEGIN INSERT INTO timeline(report_id,event) VALUES(new.report_id,'Claim submitted'); END;
        CREATE TRIGGER IF NOT EXISTS track_status AFTER UPDATE OF status ON reports WHEN old.status<>new.status BEGIN INSERT INTO timeline(report_id,event) VALUES(new.id,'Status: '||new.status); END;
        CREATE TRIGGER IF NOT EXISTS track_decision AFTER UPDATE OF status ON claims WHEN old.status<>new.status BEGIN INSERT INTO timeline(report_id,event) VALUES(new.report_id,'Claim: '||new.status); END;''')
        for sid in a.TEAM_ACCOUNTS: db.execute('INSERT OR IGNORE INTO profiles(student) VALUES(?)',(sid,))
    def digest(p,s): return hashlib.pbkdf2_hmac('sha256',p.encode(),bytes.fromhex(s),200000).hex()
    def app(e,start):
        path=e['PATH_INFO']; method=e['REQUEST_METHOD']; student=a.student_for(a.session_key(e))
        def reply(data,status='200 OK',**kw): return a.response(start,status,data,**kw)
        if path=='/api/session' and method=='POST':
            # Existing login implementation uses the account map; verify changed password before delegating.
            raw=e['wsgi.input'].read(int(e.get('CONTENT_LENGTH') or 0)); e['wsgi.input']=io.BytesIO(raw)
            try:
                import json
                d=json.loads(raw); sid=str(d.get('student_id','')).strip().upper(); p=str(d.get('password',''))
                with a.connect() as db: row=db.execute('SELECT password_hash FROM profiles WHERE student=?',(sid,)).fetchone()
                if row and row[0]:
                    salt,expected=row[0].split(':');
                    if not hmac.compare_digest(digest(p,salt),expected): return reply({'error':'Incorrect password.'},'401 Unauthorized')
                    d['password']=a.TEAM_ACCOUNTS[sid][1]; raw=json.dumps(d).encode(); e['wsgi.input']=io.BytesIO(raw); e['CONTENT_LENGTH']=str(len(raw))
            except (ValueError,TypeError,AttributeError): pass
            return original(e,start)
        if not path.startswith('/api/ultimate/'): return original(e,start)
        action=path.removeprefix('/api/ultimate/')
        try:
            with a.connect() as db:
                if action=='analytics':
                    return reply({'categories':[dict(r) for r in db.execute('SELECT category,count(*) total FROM reports GROUP BY category ORDER BY total DESC')],'months':[dict(r) for r in db.execute("SELECT substr(created_at,1,7) month,count(*) total FROM reports GROUP BY month ORDER BY month")],'status':[dict(r) for r in db.execute("SELECT CASE WHEN status='Resolved' THEN 'Returned' ELSE kind END label,count(*) total FROM reports GROUP BY label")]})
                if action.startswith('timeline/'):
                    rid=int(action.split('/')[1]); r=db.execute('SELECT kind,status,created_at FROM reports WHERE id=?',(rid,)).fetchone()
                    if not r: raise ValueError('Report not found.')
                    events=[dict(x) for x in db.execute('SELECT event,created_at FROM timeline WHERE report_id=? ORDER BY id',(rid,))];
                    if not any(x['event'].startswith('Reported:') for x in events): events.insert(0,{'event':'Reported: '+r['kind'],'created_at':r['created_at']})
                    return reply({'events':events,'status':r['status']})
                if not student: return reply({'error':'Sign in first.'},'401 Unauthorized')
                if action=='profile':
                    if method=='GET':
                        r=db.execute('SELECT department,avatar FROM profiles WHERE student=?',(student,)).fetchone(); return reply({'department':r[0],'avatar':base64.b64encode(r[1]).decode() if r[1] else None,'student':student})
                    d=a.read_json(e,a.MAX_JSON); dept=str(d.get('department','')).strip()[:100]; avatar=a.read_photo(d.get('avatar')) if d.get('avatar') else None
                    if d.get('new_password'):
                        old=str(d.get('old_password','')); new=str(d['new_password']); r=db.execute('SELECT password_hash FROM profiles WHERE student=?',(student,)).fetchone(); valid=hmac.compare_digest(old,a.TEAM_ACCOUNTS[student][1]) if not r[0] else hmac.compare_digest(digest(old,r[0].split(':')[0]),r[0].split(':')[1]);
                        if not valid or not 10<=len(new)<=128: raise ValueError('Check current password; new password must have 10–128 characters.')
                        salt=secrets.token_hex(16); db.execute('UPDATE profiles SET password_hash=? WHERE student=?',(salt+':'+digest(new,salt),student))
                    db.execute('UPDATE profiles SET department=?,avatar=coalesce(?,avatar) WHERE student=?',(dept,avatar,student)); return reply({})
                if action=='messages':
                    if method=='POST':
                        d=a.read_json(e,8192); recipient=d.get('recipient'); body=str(d.get('body','')).strip();
                        if recipient not in a.TEAM_ACCOUNTS or recipient==student or not 1<=len(body)<=1000: raise ValueError('Choose a recipient and enter a message.')
                        db.execute('INSERT INTO messages(sender,recipient,body) VALUES(?,?,?)',(student,recipient,body)); return reply({})
                    return reply({'people':[{'id':k,'name':v[0]} for k,v in a.TEAM_ACCOUNTS.items() if k!=student],'messages':[dict(r) for r in db.execute('SELECT * FROM messages WHERE sender=? OR recipient=? ORDER BY id DESC LIMIT 100',(student,student))]})
                if action=='collection':
                    if method=='POST':
                        d=a.read_json(e,4096); cid=int(d.get('claim_id',0)); c=db.execute('SELECT c.*,r.owner_id,r.status report_status FROM claims c JOIN reports r ON r.id=c.report_id WHERE c.id=?',(cid,)).fetchone()
                        if not c or c['status']!='Pending' or c['report_status']!='Open': raise ValueError('Claim is not open.')
                        if c['owner_id']!=student and student!='FAHIM01': return reply({'error':'Not authorised.'},'403 Forbidden')
                        db.execute('INSERT OR IGNORE INTO collection(claim_id,code) VALUES(?,?)',(cid,secrets.token_urlsafe(18))); return reply({})
                    rows=[dict(r) for r in db.execute('SELECT x.*,c.claimant,r.title FROM collection x JOIN claims c ON c.id=x.claim_id JOIN reports r ON r.id=c.report_id WHERE c.claimant=? AND c.status=\'Pending\' AND r.status=\'Open\' AND x.used=0',(student,))]; return reply(rows)
                if action=='verify' and method=='POST':
                    d=a.read_json(e,4096); c=db.execute('SELECT x.*,c.claimant,c.report_id,c.status,r.owner_id,r.title,r.status report_status FROM collection x JOIN claims c ON c.id=x.claim_id JOIN reports r ON r.id=c.report_id WHERE x.code=?',(str(d.get('code','')).strip(),)).fetchone()
                    if not c or c['used'] or c['status']!='Pending' or c['report_status']!='Open': raise ValueError('Invalid or expired collection code.')
                    if c['owner_id']!=student and student!='FAHIM01': return reply({'error':'Not authorised.'},'403 Forbidden')
                    db.execute('UPDATE collection SET used=1 WHERE claim_id=?',(c['claim_id'],)); db.execute("UPDATE claims SET status='Approved' WHERE id=?",(c['claim_id'],)); db.execute("UPDATE reports SET status='Resolved' WHERE id=?",(c['report_id'],)); db.execute("UPDATE claims SET status='Rejected' WHERE report_id=? AND status='Pending'",(c['report_id'],)); a.log(db,c['claimant'],'Collected: '+c['title']); return reply({})
                if action.startswith('qr/'):
                    code=action.split('/')[1]; r=db.execute('SELECT 1 FROM collection x JOIN claims c ON c.id=x.claim_id WHERE x.code=? AND c.claimant=? AND x.used=0 AND c.status=\'Pending\'',(code,student)).fetchone()
                    if not r: return reply({'error':'Not authorised.'},'403 Forbidden')
                    img=qrcode.make(code,image_factory=SvgPathImage); b=io.BytesIO(); img.save(b); return reply(b.getvalue(),content_type='image/svg+xml')
                if action=='export':
                    if student!='FAHIM01': return reply({'error':'Administrator only.'},'403 Forbidden')
                    out=io.StringIO(); w=csv.writer(out); w.writerow(['ID','Item','Type','Category','Location','Status','Created']);
                    for r in db.execute('SELECT id,title,kind,category,location,status,created_at FROM reports'): w.writerow(["'"+v if isinstance(v,str) and v.lstrip().startswith(('=','+','-','@')) else v for v in r])
                    return reply(out.getvalue().encode('utf-8-sig'),content_type='text/csv; charset=utf-8',extra=[('Content-Disposition','attachment; filename=campus-reports.csv')])
            return reply({'error':'Not found.'},'404 Not Found')
        except (ValueError,TypeError,sqlite3.IntegrityError) as err: return reply({'error':str(err)},'400 Bad Request')
    a.application=app
