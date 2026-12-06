"""GPT-6.2 isolated SQLite/JSONL mechanism probe; Python stdlib only.
Synthetic events; temp local files; no network or production dependencies.
"""
import hashlib, json, os, platform, sqlite3, statistics, subprocess, sys, tempfile, time
from pathlib import Path


def connect(path):
    db = sqlite3.connect(path, timeout=5, isolation_level=None)
    assert db.execute('PRAGMA journal_mode=WAL').fetchone()[0] == 'wal'
    db.execute('PRAGMA synchronous=FULL')
    db.execute('PRAGMA foreign_keys=ON')
    return db


def init(path):
    with connect(path) as db:
        db.executescript('CREATE TABLE event(seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, payload TEXT NOT NULL); CREATE TABLE receipt(job TEXT PRIMARY KEY, signature TEXT NOT NULL);')


def commit(db, job, event_id, payload, crash=None):
    signature = hashlib.sha256(json.dumps([event_id, payload], ensure_ascii=False).encode()).hexdigest()
    db.execute('BEGIN IMMEDIATE')
    try:
        old = db.execute('SELECT signature FROM receipt WHERE job=?', (job,)).fetchone()
        if old:
            if old[0] != signature:
                raise ValueError('idempotency conflict')
            db.execute('COMMIT')
            return False
        db.execute('INSERT INTO event(id,payload) VALUES(?,?)', (event_id,payload))
        db.execute('INSERT INTO receipt VALUES(?,?)', (job,signature))
        if crash == 'before':
            os._exit(71)
        db.execute('COMMIT')
        if crash == 'after':
            os._exit(72)
        return True
    except BaseException:
        if db.in_transaction:
            db.execute('ROLLBACK')
        raise


def payload(i):
    return json.dumps({'id':f'e{i}', 'summary':'合成经历，不含私人数据', 'text':'x'*320},ensure_ascii=False,separators=(',',':'))


def counts(db):
    return tuple(db.execute('SELECT count(*) FROM '+table).fetchone()[0] for table in ('event','receipt'))


def worker(path, kind, index):
    db=connect(path)
    if kind in ('before','after'):
        commit(db,'crash'+kind,'crash'+kind,'synthetic',kind)
    else:
        for i in range(100):
            key=f'w{index}-{i}'
            commit(db,key,key,payload(i))
    db.close()


def run():
    checks={}
    with tempfile.TemporaryDirectory(prefix='brain-probe-') as tmp:
        root=Path(tmp); dbpath=root/'core.sqlite'; init(dbpath)
        def child(kind,index=0):
            return subprocess.Popen([sys.executable,__file__,'worker',str(dbpath),kind,str(index)],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        with connect(dbpath) as db:
            checks['commit_and_idempotency']=commit(db,'j0','e0','test') and not commit(db,'j0','e0','test') and counts(db)==(1,1)
            try:
                commit(db,'j0','e0','changed')
                checks['conflict_rejected']=False
            except ValueError:
                checks['conflict_rejected']=counts(db)==(1,1)
            p=child('before'); p.communicate(timeout=15)
            checks['process_exit_before_commit_atomic']=p.returncode==71 and counts(db)==(1,1)
            p=child('after'); p.communicate(timeout=15)
            checks['process_exit_after_commit_survives']=p.returncode==72 and counts(db)==(2,2)
            checks['retry_after_commit_no_duplicate']=not commit(db,'crashafter','crashafter','synthetic') and counts(db)==(2,2)
            workers=[child('many',i) for i in range(2)]
            for p in workers: p.communicate(timeout=30)
            checks['two_process_writes_200']=all(p.returncode==0 for p in workers) and counts(db)==(202,202)
            checks['integrity_check']=db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
            dst=sqlite3.connect(root/'backup.sqlite'); db.backup(dst)
            checks['online_backup_consistent']=counts(dst)==(202,202) and dst.execute('PRAGMA integrity_check').fetchone()[0]=='ok'; dst.close()
        # Same synthetic event bytes, one record per durable append/transaction.
        # JSONL has one writer, no cross-process lock or index; SQLite has unique IDs and receipt.
        # Neither path includes projection, host or model call; this is not an equivalent full application benchmark.
        jpath=root/'events.jsonl'; bpath=root/'bench.sqlite'; init(bpath)
        with open(jpath,'wb') as f, connect(bpath) as db:
            db.execute('BEGIN IMMEDIATE')
            for i in range(5000):
                data=payload(i)
                f.write((data+'\n').encode())
                db.execute('INSERT INTO event(id,payload) VALUES(?,?)',(f'e{i}',data))
            f.flush(); os.fsync(f.fileno()); db.execute('COMMIT')
            jt=[]; st=[]
            for i in range(5000,5300):
                data=payload(i)
                t=time.perf_counter_ns(); f.write((data+'\n').encode()); f.flush(); os.fsync(f.fileno()); jt.append((time.perf_counter_ns()-t)/1e6)
                t=time.perf_counter_ns(); commit(db,f'j{i}',f'e{i}',data); st.append((time.perf_counter_ns()-t)/1e6)
            checks['bench_event_counts']=db.execute('SELECT count(*) FROM event').fetchone()[0]==5300 and db.execute('SELECT count(*) FROM receipt').fetchone()[0]==300
        checks['jsonl_event_count']=len(jpath.read_bytes().splitlines())==5300
        def stats(xs):
            return {'n':len(xs),'p50_ms':round(statistics.median(xs),4),'p95_ms':round(sorted(xs)[int(.95*(len(xs)-1))],4),'max_ms':round(max(xs),4)}
        return {'scope':'Linux container filesystem; process termination, not power loss; no DSH or model; synthetic test', 'python':platform.python_version(),'sqlite':sqlite3.sqlite_version,'platform':platform.platform(),'checks':checks,'passed':sum(checks.values()),'total':len(checks),'bench':{'jsonl_fsync_single_writer':stats(jt),'sqlite_wal_full_event_and_receipt':stats(st)}}


if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='worker': worker(sys.argv[2],sys.argv[3],int(sys.argv[4]))
    else:
        result=run(); print(json.dumps(result,ensure_ascii=False,indent=2)); sys.exit(result['passed']!=result['total'])
