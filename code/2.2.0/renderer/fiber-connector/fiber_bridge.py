"""Conector local de LZ Nest para láser de fibra con tarjeta BJJCZ / EZCAD2 (LMC).

Reglas (iguales que el conector K40):
- Solo escucha en 127.0.0.1 y exige el código del archivo token.txt (lo lee LZ Nest).
- Al iniciar NO abre el USB, no mueve el galvo ni enciende la luz roja ni el láser.
- Nada se marca sin /run con confirmed=true; la luz roja solo con /light confirmed=true y se apaga sola (60 s).
- Nunca reanuda solo un trabajo interrumpido.
- «Simulación» usa el mismo código que arma las listas de la tarjeta (galvoplotter) con una conexión falsa:
  sirve para probar todo sin la máquina y siempre se informa como SIMULACIÓN.
El protocolo de la tarjeta lo implementa galvoplotter (MIT, basado en Balor / MeerK40t).
"""
import argparse
import base64
import hmac
import json
import math
import os
import secrets
import struct
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PROTOCOL = 'lz-fiber/v1'
BRIDGE_VERSION = '0.1.0'
PORT = 17841
MAX_BODY = 40_000_000
MAX_POINTS = 3_000_000
LIGHT_LIMIT_S = 60


def home_dir():
    """Carpeta del conector: LZ_FIBER_HOME (la pone LZ Nest) o una carpeta del usuario."""
    env = os.environ.get('LZ_FIBER_HOME')
    if env:
        return Path(env)
    base = os.environ.get('APPDATA') or str(Path.home() / '.config')
    return Path(base) / 'LZ Nest' / 'fiber'


def load_token(folder):
    folder.mkdir(parents=True, exist_ok=True)
    f = folder / 'token.txt'
    try:
        t = f.read_text(encoding='utf-8').strip()
        if len(t) >= 24:
            return t
    except OSError:
        pass
    t = secrets.token_urlsafe(32)
    f.write_text(t, encoding='utf-8')
    return t


def _usb_paths():
    """Windows: libusb-1.0.dll viene en el paquete libusb-package; se agrega a la búsqueda de DLL antes de pyusb."""
    try:
        import libusb_package
        lib = libusb_package.get_library_path()
        if lib:
            d = os.path.dirname(str(lib))
            os.environ['PATH'] = d + os.pathsep + os.environ.get('PATH', '')
            if hasattr(os, 'add_dll_directory'):
                os.add_dll_directory(d)
    except Exception:
        pass


def num(v, lo, hi, label, integer=False):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or not lo <= v <= hi:
        raise ValueError(f'{label}: fuera del rango {lo}–{hi}.')
    if integer and int(v) != v:
        raise ValueError(f'{label}: debe ser entero.')
    return int(v) if integer else float(v)


def validate_profile(raw):
    if not isinstance(raw, dict):
        raise ValueError('Perfil de la máquina inválido.')
    d = raw.get('delays') or {}
    prof = {
        'field': num(raw.get('fieldSize', 110), 20, 600, 'Campo'),
        'galvoPerMm': num(raw.get('galvoPerMm', 65536 / float(raw.get('fieldSize', 110))), 10, 100000, 'Escala'),
        'source': 'mopa' if raw.get('source') == 'mopa' else 'qswitch',
        'minFreq': num(raw.get('minFreq', 20), 1, 4000, 'Frecuencia mínima'),
        'maxFreq': num(raw.get('maxFreq', 80), 1, 4000, 'Frecuencia máxima'),
        'maxSpeed': num(raw.get('maxSpeed', 10000), 10, 20000, 'Velocidad máxima'),
        'travelSpeed': num(raw.get('travelSpeed', 4000), 10, 20000, 'Velocidad de salto'),
        'redLightSpeed': num(raw.get('redLightSpeed', 3000), 10, 20000, 'Velocidad de la luz roja'),
        'lightPin': num(raw.get('lightPin', 8), 0, 15, 'Pin de la luz roja', True),
        'fpk': num(raw.get('fpk', 200), 0, 10000, 'FPK', True),
        'delays': {k: num(d.get(k, v), 0, 100000, f'Retardo {k}') for k, v in
                   {'laserOn': 100, 'laserOff': 100, 'polygon': 100, 'end': 300, 'jumpShort': 8, 'jumpLong': 200, 'openMo': 8}.items()},
        'cor': None,
    }
    if prof['minFreq'] > prof['maxFreq']:
        raise ValueError('Frecuencia mínima mayor que la máxima.')
    cor = raw.get('corB64')
    if cor:
        if not isinstance(cor, str) or len(cor) > 2_000_000:
            raise ValueError('Archivo COR inválido.')
        data = base64.b64decode(cor, validate=True)
        if len(data) < 0x24 + 65 * 65 * 8:
            raise ValueError('Archivo COR incompleto.')
        prof['cor'] = data
    return prof


def validate_job(raw, prof):
    if not isinstance(raw, dict) or raw.get('protocol') != PROTOCOL:
        raise ValueError('Trabajo incompatible con este conector de fibra.')
    if abs(float(raw.get('field', 0)) - prof['field']) > 1e-6:
        raise ValueError('El campo del trabajo no coincide con el de la máquina conectada.')
    slices = raw.get('slices')
    if not isinstance(slices, list) or not 1 <= len(slices) <= 20000:
        raise ValueError('Cantidad de franjas inválida.')
    total, clean = 0, []
    for s in slices:
        if not isinstance(s, dict):
            raise ValueError('Franja inválida.')
        rotate = num(s.get('rotate', 0), -10_000_000, 10_000_000, 'Giro del rotativo', True)
        ops = []
        for o in s.get('ops') or []:
            p = o.get('params') or {}
            params = {'power': num(p.get('power'), 0, 100, 'Potencia'),
                      'speed': num(p.get('speed'), 1, prof['maxSpeed'], 'Velocidad'),
                      'freq': num(p.get('freq'), prof['minFreq'], prof['maxFreq'], 'Frecuencia'),
                      'pulse': None}
            if prof['source'] == 'mopa' and p.get('pulse') is not None:
                params['pulse'] = num(p.get('pulse'), 1, 1000, 'Ancho de pulso', True)
            passes = num(o.get('passes', 1), 1, 100, 'Pasadas', True)
            lines = []
            for pl in o.get('polylines') or []:
                if not isinstance(pl, list) or len(pl) < 4 or len(pl) % 2:
                    raise ValueError('Trazo inválido.')
                for v in pl:
                    if isinstance(v, bool) or not isinstance(v, int) or not 0 <= v <= 0xFFFF:
                        raise ValueError('Coordenada fuera del campo del galvo.')
                total += len(pl) // 2
                if total > MAX_POINTS:
                    raise ValueError('El trabajo excede 3,000,000 puntos.')
                lines.append(pl)
            if lines:
                ops.append({'name': str(o.get('name', 'Operación'))[:40], 'params': params, 'passes': passes, 'polylines': lines})
        clean.append({'rotate': rotate, 'ops': ops})
    rot = raw.get('rotary')
    rotary = None
    if rot:
        rotary = {'minSpeed': num(rot.get('minSpeed', 100), 1, 65535, 'Velocidad mínima del rotativo', True),
                  'maxSpeed': num(rot.get('maxSpeed', 5000), 1, 65535, 'Velocidad máxima del rotativo', True),
                  'accel': num(rot.get('accel', 100), 1, 65535, 'Aceleración del rotativo', True)}
    if any(s['rotate'] for s in clean) and not rotary:
        raise ValueError('El trabajo gira el rotativo pero no trae sus ajustes.')
    return {'name': str(raw.get('name', 'Trabajo'))[:80], 'slices': clean, 'rotary': rotary, 'points': total,
            'returnSteps': num(raw.get('returnSteps', 0), -10_000_000, 10_000_000, 'Regreso del rotativo', True)}


class SimConnection:
    """Conexión falsa para el controlador de galvoplotter: cuenta lo que se mandaría a la tarjeta, no toca el USB."""
    def __init__(self):
        self.devices = {}
        self.packets = 0
        self.commands = 0
        self.marks = 0
        self.jumps = 0

    def is_open(self, index=0):
        return bool(self.devices.get(index))

    def open(self, index=0):
        self.devices[index] = True
        return index

    def close(self, index=0):
        self.devices.pop(index, None)

    def write(self, index=0, packet=None):
        if not self.devices.get(index):
            raise ConnectionError
        self.packets += 1
        if packet is not None and len(packet) == 0xC00:
            for i in range(0, len(packet), 12):
                c = struct.unpack_from('<H', packet, i)[0]
                if c == 0x8005:
                    self.marks += 1
                elif c == 0x8001:
                    self.jumps += 1
                if c != 0x8002:
                    self.commands += 1

    def read(self, index=0):
        # READY (0x20), sin BUSY ni AXIS: las esperas terminan enseguida.
        return struct.pack('<4H', 0, 0, 0, 0x20)


class Engine:
    """Ejecuta trabajos con el controlador de galvoplotter (USB real o simulación)."""
    def __init__(self, allow_usb):
        self.allow_usb = allow_usb
        self.lock = threading.RLock()
        self.ctrl = None
        self.sim = None
        self.simulation = True
        self.connected = False
        self.profile = None
        self.state = 'idle'
        self.error = None
        self.job = None
        self.prepared = {}
        self.progress = None
        self.last = None
        self.stop = threading.Event()
        self.pause = threading.Event()
        self.worker = None
        self.axis_pos = 0
        self.cor_path = None

    # ------------------------------------------------------------ conexión
    def connect(self, simulation, profile_raw):
        with self.lock:
            if self.state in ('running', 'lighting', 'cancelling'):
                raise ValueError('Hay una operación en curso.')
            prof = validate_profile(profile_raw)
            if not simulation and not self.allow_usb:
                raise ValueError('Este conector se abrió solo para simulación.')
            self._close()
            from galvo.controller import GalvoController
            kw = dict(galvos_per_mm=prof['galvoPerMm'], light_pin=prof['lightPin'], first_pulse_killer=prof['fpk'],
                      delay_laser_on=prof['delays']['laserOn'], delay_laser_off=prof['delays']['laserOff'],
                      delay_polygon=prof['delays']['polygon'], delay_end=prof['delays']['end'],
                      delay_jump_short=prof['delays']['jumpShort'], delay_jump_long=prof['delays']['jumpLong'],
                      delay_open_mo=prof['delays']['openMo'], travel_speed=prof['travelSpeed'], frequency=prof['minFreq'],
                      usb_log=lambda *_: None)
            if prof['cor']:
                self.cor_path = home_dir() / 'lente.cor'
                self.cor_path.parent.mkdir(parents=True, exist_ok=True)
                self.cor_path.write_bytes(prof['cor'])
                kw['cor_file'] = str(self.cor_path)
            ctrl = GalvoController(**kw)
            if simulation:
                self.sim = SimConnection()
                ctrl.connection = self.sim
            else:
                _usb_paths()
                from galvo.usb_connection import USBConnection
                ctrl.connection = USBConnection(None)
            try:
                ctrl.connect_if_needed()  # abre el USB e inicializa la tarjeta (carga el COR); no marca ni mueve
                if not ctrl.connection.is_open(0):
                    raise ConnectionError
            except Exception as e:
                try:
                    ctrl.shutdown()
                except Exception:
                    pass
                raise ValueError('No se encontró la tarjeta de la fibra por USB. Revisa el cable, que esté encendida y que el driver sea WinUSB (ver guía).') from e
            self.ctrl, self.profile, self.simulation, self.connected = ctrl, prof, simulation, True
            self.state, self.error, self.axis_pos = 'idle', None, 0
            return self.status()

    def _close(self):
        if self.ctrl:
            try:
                self.ctrl.light_off(override_list=False)
            except Exception:
                pass
            try:
                if self.ctrl.connection and self.ctrl.connection.is_open(0):
                    self.ctrl.connection.close(0)
            except Exception:
                pass
            try:
                self.ctrl.shutdown()
            except Exception:
                pass
        self.ctrl, self.sim, self.connected = None, None, False

    def disconnect(self):
        with self.lock:
            if self.state in ('running', 'lighting', 'cancelling'):
                raise ValueError('Hay una operación en curso.')
            self._close()
            self.state = 'idle'
            return self.status()

    # ------------------------------------------------------------ estado
    def status(self):
        s = {'protocol': PROTOCOL, 'bridgeVersion': BRIDGE_VERSION, 'connected': self.connected, 'simulation': self.simulation,
             'state': self.state, 'error': self.error, 'progress': self.progress, 'last': self.last, 'axis': self.axis_pos,
             'field': self.profile['field'] if self.profile else None, 'usb': self.allow_usb}
        if self.sim:
            s['sim'] = {'packets': self.sim.packets, 'marks': self.sim.marks, 'jumps': self.sim.jumps}
        return s

    def _need(self):
        if not self.connected or not self.ctrl:
            raise ValueError('Conecta la fibra primero.')
        if self.state not in ('idle', 'done'):
            raise ValueError('La fibra está ocupada.')

    # ------------------------------------------------------------ luz roja
    def light(self, polylines, seconds=LIGHT_LIMIT_S):
        with self.lock:
            self._need()
            if not polylines:
                raise ValueError('No hay contorno para la luz roja.')
            for pl in polylines:
                if len(pl) < 4 or len(pl) % 2 or any(isinstance(v, bool) or not isinstance(v, int) or not 0 <= v <= 0xFFFF for v in pl):
                    raise ValueError('Contorno inválido.')
            self.stop.clear()
            self.state = 'lighting'
            self.worker = threading.Thread(target=self._light_loop, args=(polylines, min(float(seconds), LIGHT_LIMIT_S)), daemon=True)
            self.worker.start()
            return self.status()

    def _light_loop(self, polylines, seconds):
        c, end = self.ctrl, time.time() + seconds
        try:
            spd = self.profile['redLightSpeed']
            c.light_speed = c.dark_speed = c.goto_speed = spd
            while not self.stop.is_set() and time.time() < end:
                with c.lighting():
                    for pl in polylines:
                        c.dark(pl[0], pl[1])
                        for i in range(2, len(pl), 2):
                            c.light(pl[i], pl[i + 1])
                    c.dark(pl[0], pl[1])
                if self.simulation:
                    time.sleep(0.05)
        except Exception as e:
            self.error = f'Luz roja: {e}'
        finally:
            try:
                c.light_off(override_list=False)
            except Exception:
                pass
            with self.lock:
                if self.state == 'lighting':
                    self.state = 'idle'

    def light_stop(self):
        self.stop.set()
        return self.status()

    # ------------------------------------------------------------ trabajos
    def prepare(self, raw):
        with self.lock:
            self._need()
            job = validate_job(raw, self.profile)
            jid = secrets.token_hex(8)
            self.prepared = {jid: job}
            ops = sum(len(s['ops']) for s in job['slices'])
            return {'id': jid, 'name': job['name'], 'slices': len(job['slices']), 'ops': ops, 'points': job['points'],
                    'rotates': sum(1 for s in job['slices'] if s['rotate']), 'simulation': self.simulation}

    def run(self, jid):
        with self.lock:
            self._need()
            job = self.prepared.pop(jid, None)
            if not job:
                raise ValueError('El trabajo ya no está preparado. Vuelve a pulsar Iniciar.')
            self.stop.clear()
            self.pause.clear()
            self.state, self.error, self.job = 'running', None, job
            self.progress = {'name': job['name'], 'slice': 0, 'slices': len(job['slices']), 'percent': 0, 'started': time.time()}
            self.worker = threading.Thread(target=self._run, args=(job,), daemon=True)
            self.worker.start()
            return self.status()

    def _rotate(self, steps):
        if not steps:
            return
        r = self.job['rotary']
        self.axis_pos += steps
        self.ctrl.rotary(self.axis_pos, min_speed=r['minSpeed'], max_speed=r['maxSpeed'], acc_time=r['accel'])

    def _run(self, job):
        c, result, total = self.ctrl, 'done', max(1, job['points'])
        done = 0
        try:
            for si, s in enumerate(job['slices']):
                if self._halt():
                    result = 'cancelled'
                    break
                self._rotate(s['rotate'])
                for o in s['ops']:
                    p = o['params']
                    for _ in range(o['passes']):
                        if self._halt():
                            break
                        c.delay_polygon = self.profile['delays']['polygon']
                        with c.marking():
                            c.set(mark_speed=p['speed'], travel_speed=self.profile['travelSpeed'], power=p['power'],
                                  frequency=p['freq'], pulse_width=p['pulse'])
                            for pl in o['polylines']:
                                if self.stop.is_set():
                                    break
                                c.goto(pl[0], pl[1])
                                for i in range(2, len(pl), 2):
                                    c.mark(pl[i], pl[i + 1])
                        done += sum(len(pl) // 2 for pl in o['polylines']) / o['passes']
                        self.progress = {**self.progress, 'slice': si + 1, 'percent': min(99, round(100 * done / total))}
                        if self.simulation:
                            time.sleep(0.01)
                if self.stop.is_set():
                    result = 'cancelled'
                    break
            if job['returnSteps'] and result == 'done':
                self._rotate(job['returnSteps'])
        except Exception as e:
            result, self.error = 'error', f'{type(e).__name__}: {e}'
        finally:
            try:
                c.light_off(override_list=False)
            except Exception:
                pass
            with self.lock:
                self.last = {'name': job['name'], 'result': result, 'seconds': round(time.time() - self.progress['started'], 1),
                             'simulation': self.simulation, 'axis': self.axis_pos}
                self.progress = {**self.progress, 'percent': 100 if result == 'done' else self.progress['percent']}
                self.state = 'error' if result == 'error' else 'idle'
                self.job = None

    def _halt(self):
        while self.pause.is_set() and not self.stop.is_set():
            time.sleep(0.1)
        return self.stop.is_set()

    def control(self, action):
        with self.lock:
            if action == 'cancel':
                if self.state not in ('running', 'lighting', 'paused'):
                    return self.status()
                self.stop.set()
                self.pause.clear()
                if self.ctrl and self.state == 'running':
                    try:
                        self.ctrl.abort()  # detiene la lista en la tarjeta y apaga el láser
                    except Exception:
                        pass
                return self.status()
            if action == 'pause' and self.state == 'running':
                self.pause.set()
                self.state = 'paused'
            elif action == 'resume' and self.state == 'paused':
                self.pause.clear()
                self.state = 'running'
            elif action == 'recover' and self.state == 'error':
                self.state, self.error = 'idle', None
            return self.status()

    def rotary_move(self, steps, rot):
        with self.lock:
            self._need()
            steps = num(steps, -10_000_000, 10_000_000, 'Pasos', True)
            self.job = {'rotary': {'minSpeed': num(rot.get('minSpeed', 100), 1, 65535, 'Vel. mínima', True),
                                   'maxSpeed': num(rot.get('maxSpeed', 5000), 1, 65535, 'Vel. máxima', True),
                                   'accel': num(rot.get('accel', 100), 1, 65535, 'Aceleración', True)}}
            try:
                self._rotate(steps)
            finally:
                self.job = None
            return self.status()


def make_server(engine, token, port=PORT):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, code, data):
            body = json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
            self.send_response(code)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def ok(self):
            if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}' or self.headers.get('Origin'):
                self.reply(403, {'error': 'Solo LZ Nest puede usar este conector.'})
                return False
            if not hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer ' + token):
                self.reply(401, {'error': 'Código del conector incorrecto.'})
                return False
            return True

        def do_GET(self):
            if not self.ok():
                return
            if self.path == '/health':
                self.reply(200, {'protocol': PROTOCOL, 'bridgeVersion': BRIDGE_VERSION, 'pid': os.getpid(), 'ready': True, 'usb': engine.allow_usb})
            elif self.path == '/status':
                self.reply(200, engine.status())
            else:
                self.reply(404, {'error': 'Ruta no encontrada.'})

        def do_POST(self):
            if not self.ok():
                return
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if self.headers.get('Content-Type') != 'application/json' or not 0 < length <= MAX_BODY:
                    raise ValueError('Solicitud inválida.')
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    raise ValueError('Solicitud inválida.')
                p = self.path
                confirmed = body.get('confirmed') is True
                if p == '/connect':
                    r = engine.connect(body.get('simulation') is True, body.get('profile'))
                elif p == '/disconnect':
                    r = engine.disconnect()
                elif p == '/light':
                    if not confirmed:
                        raise ValueError('La luz roja requiere confirmación.')
                    r = engine.light(body.get('polylines') or [], body.get('seconds', LIGHT_LIMIT_S))
                elif p == '/light-stop':
                    r = engine.light_stop()
                elif p == '/prepare':
                    r = engine.prepare(body.get('job'))
                elif p == '/run':
                    if not confirmed:
                        raise ValueError('Marcar requiere confirmación.')
                    r = engine.run(body.get('id'))
                elif p in ('/cancel', '/pause', '/resume', '/recover'):
                    r = engine.control(p[1:])
                elif p == '/rotary':
                    if not confirmed:
                        raise ValueError('Girar el rotativo requiere confirmación.')
                    r = engine.rotary_move(body.get('steps'), body.get('rotary') or {})
                elif p == '/shutdown':
                    if engine.state in ('running', 'lighting', 'paused'):
                        raise ValueError('Hay una operación en curso.')
                    engine.disconnect()
                    threading.Thread(target=self.server.shutdown, daemon=True).start()
                    r = {'ok': True}
                else:
                    self.reply(404, {'error': 'Ruta no encontrada.'})
                    return
                self.reply(200, r)
            except ValueError as e:
                self.reply(400, {'error': str(e)})
            except Exception as e:
                self.reply(500, {'error': f'{type(e).__name__}: {e}'})

    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.daemon_threads = True
    return server


def main():
    ap = argparse.ArgumentParser(description='Conector de fibra (EZCAD2/LMC) para LZ Nest. Simulación por defecto.')
    ap.add_argument('--usb', action='store_true', help='Permite conectar la tarjeta real por USB.')
    ap.add_argument('--port', type=int, default=PORT)
    a = ap.parse_args()
    folder = home_dir()
    token = load_token(folder)
    engine = Engine(allow_usb=a.usb)
    server = make_server(engine, token, a.port)
    print('LZ Nest · Fibra · ' + ('USB permitido' if a.usb else 'solo SIMULACIÓN') + f' · puerto {a.port}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        engine.stop.set()
        engine._close()


if __name__ == '__main__':
    main()
