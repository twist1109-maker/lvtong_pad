"""Loopback-only fixture running real receiver and backend, isolated SQLite/files."""
import base64
import hashlib
import json
from pathlib import Path
import secrets
import sys
import tempfile
import threading
import time
import uuid
from flask import Flask, jsonify, request
from werkzeug.serving import make_server, WSGIRequestHandler
from sqlalchemy import create_engine

ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'flask_backend'))
sys.path.insert(0,str(ROOT/'station-intake-service'))
from receiver.app import create_app as receiver_app
from app.api.driver_intake import intake_api
from app.services.driver_intake import DriverIntake
from app.services.inspection_session import InspectionSessionStore
from app.extensions.auth import create_token, login_required
import app.api.driver_intake as api
api.broadcast=lambda snapshot: None

def seed(catalog, *, plate='', age=60, pending=False):
    rid = str(uuid.uuid4())
    raw = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=')
    folder = catalog.root / 'records' / rid
    folder.mkdir(parents=True)
    photos = []
    for kind in ('license_main', 'goods'):
        pid = str(uuid.uuid4())
        (folder / (pid+'.jpg')).write_bytes(raw)
        photos.append({'id': pid, 'kind': kind, 'size': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()})
    catalog.ingest({'uuid': rid, 'station_code': catalog.station_id, 'cloud_confirmed': True,
        'phone': '13800000000', 'received_at': int(time.time())-age, 'local_photos': photos})
    item = catalog.get(rid)
    if not pending:
        item.update(plate=plate, ocr_status='done')
        catalog.put(item)
    return item


class Quiet(WSGIRequestHandler):
    def log_request(self,*a,**kw): pass

tmp=tempfile.TemporaryDirectory(prefix='whds-intake-browser-')
root=Path(tmp.name)
read_key=secrets.token_urlsafe(32)
receiver=receiver_app({'DATA_DIR':str(root/'ai'),'STATION_CODE':'npu','READ_KEY':read_key,
    'CONTROL_KEY':'','CLOUD_ENABLED':False,'OCR_URL':'','WORKERS_ENABLED':False})
receiver_server=make_server('127.0.0.1',0,receiver,threaded=True,request_handler=Quiet)
threading.Thread(target=receiver_server.serve_forever,daemon=True).start()
catalog=receiver.extensions['catalog']
for plate,age,pending in [('鄂A12345',60,False),('鄂B67890',120,False),('',30,True),('鄂C88888',600,False)]:
    seed(catalog,plate=plate,age=age,pending=pending)
engine=create_engine('sqlite:///'+str(root/'backend.sqlite3'))
sessions=InspectionSessionStore(engine,root/'images'); sessions.initialize()
sessions.record('booking_accepted',{})
service=DriverIntake(sessions,root/'images',{'enabled':True,'station_id':'npu',
    'base_url':f'http://127.0.0.1:{receiver_server.server_port}','window_seconds':480,'poll_seconds':.1})
from app.services.driver_intake import IntakeClient
service.client=IntakeClient(service.cfg['base_url'],read_key)
while service.tick(): pass
service.start()
app=Flask(__name__); app.extensions['driver_intake']=service; app.register_blueprint(intake_api)
token=create_token({'username':'local-fixture','role':1})

@app.get('/api/inspection-session/current')
@login_required
def current(): return jsonify(code=0,data=sessions.snapshot())

@app.get('/__test__/bootstrap')
def bootstrap(): return jsonify(token=token,session=sessions.snapshot())

@app.post('/__test__/action')
def action():
    body=request.get_json(); kind=body['kind']
    if kind=='scan':
        snap=sessions.snapshot()
        sessions.patch(snap['sessionId'],snap['revision'],[{'path':['passcode'],'value':{'valid':True,'vehicleDisplayId':body['plate'],'passId':'fixture-trip'}}])
    elif kind=='ocr':
        item=next(x for x in catalog.all() if x['ocr_status']=='pending')
        item.update(plate=body.get('plate','鄂A12345'),ocr_status='done'); catalog.put(item)
    elif kind=='seed':
        seed(catalog,plate=body.get('plate','鄂D66666'),age=0)
    elif kind=='reset':
        sessions.record('booking_reset',{}); sessions.record('booking_accepted',{})
    else: return jsonify(error='unknown'),400
    return jsonify(ok=True)

server=make_server('127.0.0.1',0,app,threaded=True,request_handler=Quiet)
print(json.dumps({'port':server.server_port}),flush=True)
try: server.serve_forever()
finally:
    service.stop_event.set(); receiver_server.shutdown(); server.server_close()
    if service.thread: service.thread.join(timeout=3)
    engine.dispose(); tmp.cleanup()
