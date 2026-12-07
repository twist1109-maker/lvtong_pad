"""Loopback-only fixture running real receiver and backend, isolated SQLite/files."""
import hashlib
import json
from functools import lru_cache
from pathlib import Path
import secrets
import signal
import struct
import sys
import tempfile
import threading
import time
import uuid
import zlib
from flask import Flask, jsonify, request, send_from_directory
from werkzeug.serving import make_server, WSGIRequestHandler
from sqlalchemy import create_engine

ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'flask_backend'))
sys.path.insert(0,str(ROOT/'station-intake-service'))
from receiver.app import create_app as receiver_app
from app.api.driver_intake import intake_api
from app.devices.driver_intake_display import DriverIntakeDisplay
from app.services.driver_intake import DriverIntake
from app.services.inspection_session import InspectionSessionStore
from app.extensions.auth import create_token, login_required
import app.api.driver_intake as api
api.broadcast=lambda snapshot: None

@lru_cache(maxsize=4)
def fixture_photo(index):
    width, height = (640, 400) if index < 2 else (480, 640)
    colors = [(210, 225, 213), (214, 223, 237), (228, 216, 197), (211, 223, 224)]
    color = colors[index]
    rows = []
    for y in range(height):
        row = bytearray()
        for x in range(width):
            shade = 20 if (x // 80 + y // 80) % 2 else 0
            row.extend(max(0, channel - shade) for channel in color)
        rows.append(b'\x00' + row)
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b''))


def seed(catalog, *, plate='', age=60, pending=False, phone='13800000000'):
    rid = str(uuid.uuid4())
    folder = catalog.root / 'records' / rid
    folder.mkdir(parents=True)
    photos = []
    for index, kind in enumerate(('license_main', 'license_trailer', 'goods', 'goods')):
        raw = fixture_photo(index)
        pid = str(uuid.uuid4())
        (folder / (pid+'.jpg')).write_bytes(raw)
        photos.append({'id': pid, 'kind': kind, 'size': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()})
    catalog.ingest({'uuid': rid, 'station_code': catalog.station_id, 'cloud_confirmed': True,
        'phone': phone, 'received_at': int(time.time())-age, 'local_photos': photos})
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
for index,(plate,age,pending) in enumerate([('鄂A12345',60,False),('鄂B67890',120,False),('',30,True),('鄂C88888',600,False)]):
    seed(catalog,plate=plate,age=age,pending=pending,phone='1380000000'+str(index))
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
display = DriverIntakeDisplay(sessions, {'ip_address': '192.0.2.131', 'config': {'qrContent': 'test-qr'}})
display_requests = []
display._post = lambda url, body: display_requests.append({'url': url, 'body': body})
app.extensions['driver_intake_display'] = display
token=create_token({'username':'local-fixture','role':1})

@app.get('/api/inspection-session/current')
@login_required
def current(): return jsonify(code=0,data=sessions.snapshot())

@app.get('/api/images/<path:filename>')
@login_required
def image(filename): return send_from_directory(sessions.image_root, filename)

@app.get('/__test__/bootstrap')
def bootstrap(): return jsonify(token=token,session=sessions.snapshot())

@app.get('/__test__/display')
def display_commands(): return jsonify(display_requests)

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
        item=seed(catalog,plate=body.get('plate','鄂D66666'),age=0,phone=body.get('phone','13800000004'))
        return jsonify(ok=True,item=item)
    elif kind=='reset':
        sessions.record('booking_reset',{}); sessions.record('booking_accepted',{})
    else: return jsonify(error='unknown'),400
    return jsonify(ok=True)

server=make_server('127.0.0.1',0,app,threaded=True,request_handler=Quiet)
def stop_server(signum, frame):
    raise SystemExit(0)
signal.signal(signal.SIGTERM, stop_server)
print(json.dumps({'port':server.server_port}),flush=True)
try: server.serve_forever()
finally:
    service.stop_event.set(); receiver_server.shutdown(); server.server_close()
    if service.thread: service.thread.join(timeout=3)
    engine.dispose(); tmp.cleanup()
