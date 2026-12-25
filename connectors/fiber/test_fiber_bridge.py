"""Pruebas del conector de fibra en SIMULACIÓN (no abre el USB). Ejecutar: python3 test_fiber_bridge.py"""
import json
import os
import sys
import tempfile
import threading
import time
import urllib.request

os.environ['LZ_FIBER_HOME'] = tempfile.mkdtemp()
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fiber_bridge as fb  # noqa: E402

PORT = 17899
engine = fb.Engine(allow_usb=False)
token = fb.load_token(fb.home_dir())
server = fb.make_server(engine, token, PORT)
threading.Thread(target=server.serve_forever, daemon=True).start()


def call(path, body=None, tok=token, origin=None):
    req = urllib.request.Request(f'http://127.0.0.1:{PORT}{path}', data=None if body is None else json.dumps(body).encode(),
                                 method='GET' if body is None else 'POST')
    req.add_header('Authorization', 'Bearer ' + tok)
    if body is not None:
        req.add_header('Content-Type', 'application/json')
    if origin:
        req.add_header('Origin', origin)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def wait_state(want, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        _, s = call('/status')
        if s['state'] in want:
            return s
        time.sleep(0.05)
    raise AssertionError(f'estado {s["state"]} en vez de {want}')


fails = []
def check(name, ok, detail=''):
    print(('✓' if ok else '✗'), name, detail)
    if not ok:
        fails.append(name)


# Seguridad: código, origen de navegador, nada abierto al iniciar.
check('sin código: 401', call('/status', tok='x')[0] == 401)
check('desde un navegador (Origin): 403', call('/status', origin='https://evil.example')[0] == 403)
code, h = call('/health'); check('health', code == 200 and h['protocol'] == 'lz-fiber/v1' and h['usb'] is False)
_, s = call('/status'); check('al iniciar no hay conexión ni USB abierto', s['connected'] is False and s['state'] == 'idle')
check('marcar sin conectar se rechaza', call('/prepare', {'job': {}})[0] == 400)
check('USB real rechazado en un conector de simulación', call('/connect', {'simulation': False, 'profile': {'fieldSize': 110}})[0] == 400)

PROFILE = {'fieldSize': 110, 'galvoPerMm': 65536 / 110, 'minFreq': 20, 'maxFreq': 80, 'travelSpeed': 4000, 'redLightSpeed': 3000,
           'delays': {'laserOn': 100, 'laserOff': 100, 'polygon': 100, 'end': 300, 'jumpShort': 8, 'jumpLong': 200, 'openMo': 8}}
code, s = call('/connect', {'simulation': True, 'profile': PROFILE})
check('conectar en simulación', code == 200 and s['connected'] and s['simulation'], str(s.get('error')))

# Luz roja: requiere confirmación, se detiene con light-stop.
check('luz roja sin confirmar: 400', call('/light', {'polylines': [[1000, 1000, 2000, 1000]]})[0] == 400)
code, s = call('/light', {'confirmed': True, 'polylines': [[1000, 1000, 5000, 1000, 5000, 5000, 1000, 5000, 1000, 1000]], 'seconds': 5})
check('luz roja encendida', code == 200 and s['state'] == 'lighting')
check('ocupada durante la luz roja', call('/prepare', {'job': {}})[0] == 400)
call('/light-stop', {}); s = wait_state({'idle'}); check('luz roja apagada', s['state'] == 'idle')

# Trabajo: validación de límites.
def job(points=None, **op):
    o = {'name': 'Grabado', 'passes': 1, 'params': {'power': 60, 'speed': 1000, 'freq': 40}, 'polylines': points or [[30000, 30000, 31000, 30000], [30000, 30100, 31000, 30100, 31000, 31000]]}
    o.update(op)
    return {'protocol': 'lz-fiber/v1', 'name': 'Prueba', 'field': 110, 'slices': [{'rotate': 0, 'ops': [o]}]}
check('frecuencia fuera del rango de la máquina', call('/prepare', {'job': job(params={'power': 50, 'speed': 1000, 'freq': 300})})[0] == 400)
check('potencia > 100', call('/prepare', {'job': job(params={'power': 150, 'speed': 1000, 'freq': 40})})[0] == 400)
check('coordenada fuera del galvo', call('/prepare', {'job': job(points=[[0, 0, 70000, 0]])})[0] == 400)
bad = job(); bad['field'] = 150
check('campo distinto al conectado', call('/prepare', {'job': bad})[0] == 400)
rot = job(); rot['slices'].append({'rotate': 100, 'ops': []})
check('girar sin ajustes del rotativo', call('/prepare', {'job': rot})[0] == 400)

code, prep = call('/prepare', {'job': job(passes=2)})
check('preparar', code == 200 and prep['points'] == 5 and prep['simulation'] is True, str(prep))
check('iniciar sin confirmar: 400', call('/run', {'id': prep['id']})[0] == 400)
code, s = call('/run', {'id': prep['id'], 'confirmed': True}); check('iniciar', code == 200 and s['state'] == 'running')
s = wait_state({'idle', 'error'})
check('terminó', s['last'] and s['last']['result'] == 'done', str(s.get('error') or s.get('last')))
# 2 pasadas × (1 + 2 marcas) = 6 marcas reales en las listas de la tarjeta.
check('las listas llevan exactamente las marcas del trabajo', s['sim']['marks'] == 6, str(s['sim']))
check('el id usado no se puede reutilizar', call('/run', {'id': prep['id'], 'confirmed': True})[0] == 400)

# Rotativo: giros entre franjas y regreso al inicio.
rj = job(); rj['rotary'] = {'minSpeed': 100, 'maxSpeed': 5000, 'accel': 100}
rj['slices'] = [{'rotate': 0, 'ops': rj['slices'][0]['ops']}, {'rotate': 220, 'ops': rj['slices'][0]['ops']}, {'rotate': 221, 'ops': rj['slices'][0]['ops']}]
rj['returnSteps'] = -441
code, prep = call('/prepare', {'job': rj}); check('preparar rotativo', code == 200 and prep['rotates'] == 2, str(prep))
call('/run', {'id': prep['id'], 'confirmed': True}); s = wait_state({'idle', 'error'})
check('rotativo regresó a 0', s['last']['result'] == 'done' and s['axis'] == 0, str(s['last']))

# Cancelar a medio trabajo: nunca reanuda solo.
big = job(points=[[30000 + i, 30000, 30000 + i, 31000] for i in range(0, 20000, 2)], passes=20)
code, prep = call('/prepare', {'job': big}); call('/run', {'id': prep['id'], 'confirmed': True})
time.sleep(0.2); call('/cancel', {})
s = wait_state({'idle', 'error'}, 30)
check('cancelado', s['last']['result'] == 'cancelled', str(s['last']))
time.sleep(0.5); _, s2 = call('/status'); check('no se reanuda solo', s2['state'] == 'idle')

# Girar el rotativo a mano requiere confirmación.
check('girar sin confirmar: 400', call('/rotary', {'steps': 100})[0] == 400)
code, s = call('/rotary', {'steps': 100, 'confirmed': True, 'rotary': {'minSpeed': 100, 'maxSpeed': 5000, 'accel': 100}})
check('girar el rotativo', code == 200 and s['axis'] == 100)
call('/rotary', {'steps': -100, 'confirmed': True, 'rotary': {}})
check('desconectar', call('/disconnect', {})[1]['connected'] is False)

server.shutdown()
print('FALLAS:', fails if fails else 'ninguna')
sys.exit(1 if fails else 0)
