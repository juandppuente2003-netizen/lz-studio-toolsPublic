"""Loopback-only Box Studio bridge. Simulation is the default; USB is opt-in.

M2 power is adjusted on the physical panel. This bridge never exposes a shell,
arbitrary console commands, arbitrary files, or arbitrary EGV over HTTP.
"""
import argparse
import copy
import hashlib
import hmac
import io
import json
import math
import os
import re
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from registration import register_job
from operations import PROTOCOL_V2, validate_job_v2, bounds_v2, place_v2, summary_v2

PROTOCOL = 'lz-k40-m2/v1'
BRIDGE_VERSION = '0.7.6'
ENGINE_VERSION = '0.9.9100'
MAX_BODY = 6_000_000
DEFAULT_ORIGINS = {'https://www.lzstudiotools.com', 'https://lzstudiotools.com',
                   'https://lz-studio-tools-d-git-a183ed-juandppuente2003-netizens-projects.vercel.app',
                   # Versión de revisión v62 (rama operar-maquina-v62).
                   'https://lz-studio-tools-d-git-c3a816-juandppuente2003-netizens-projects.vercel.app'}


def pairing_path():
    if os.name == 'nt':
        base = Path(os.environ.get('LOCALAPPDATA', Path.home() / 'AppData' / 'Local'))
    else:
        base = Path(os.environ.get('XDG_CONFIG_HOME', Path.home() / '.config'))
    return base / 'LZStudioTools' / 'K40' / 'pairing.json'


def load_pairing_token(path=None, reset=False):
    """A per-user credential, outside the source tree, retained across restarts."""
    path = Path(path) if path is not None else pairing_path()
    if path.exists() and not reset:
        data = json.loads(path.read_text(encoding='utf-8'))
        token = data.get('token') if isinstance(data, dict) else None
        if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9_-]{40,100}', token):
            raise ValueError('Emparejamiento inválido. Usa --reset-pairing para generar otro código.')
        return token
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    token = secrets.token_urlsafe(32)
    # A complete private file is prepared before replacement; no partial reads.
    temporary = path.with_name(path.name + '.' + secrets.token_hex(8) + '.tmp')
    try:
        fd = os.open(str(temporary), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as out:
            json.dump({'version': 1, 'token': token}, out)
            out.flush()
            os.fsync(out.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    return token


def numeric(value, minimum, maximum, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f'{label}: número inválido.')
    if not math.isfinite(value) or not minimum <= value <= maximum:
        raise ValueError(f'{label}: fuera del rango {minimum}–{maximum}.')
    return value


def validate_job(raw, bed):
    if not isinstance(raw, dict) or raw.get('protocol') != PROTOCOL or raw.get('board') != 'M2':
        raise ValueError('Trabajo incompatible. Se requiere M2.')
    if raw.get('bed') != bed:
        raise ValueError('El área de trabajo no coincide con la configurada en el conector.')
    speed = numeric(raw.get('speed'), 1, 100, 'Velocidad')
    passes = numeric(raw.get('passes'), 1, 10, 'Pasadas')
    if int(passes) != passes:
        raise ValueError('Las pasadas deben ser enteras.')
    paths = raw.get('paths')
    if not isinstance(paths, list) or not 1 <= len(paths) <= 4000:
        raise ValueError('Cantidad de trayectorias inválida.')
    cleaned, count, length = [], 0, 0
    for path in paths:
        if not isinstance(path, dict) or type(path.get('closed')) is not bool:
            raise ValueError('Trayectoria inválida.')
        points = path.get('points')
        if not isinstance(points, list) or len(points) < (3 if path['closed'] else 2):
            raise ValueError('Faltan puntos en una trayectoria.')
        count += len(points)
        if count > 50000:
            raise ValueError('El trabajo excede 50,000 puntos.')
        ring = []
        for point in points:
            if not isinstance(point, list) or len(point) != 2:
                raise ValueError('Coordenadas inválidas.')
            ring.append([numeric(point[0], 0, bed['width'], 'X'),
                         numeric(point[1], 0, bed['height'], 'Y')])
        pairs = list(zip(ring, ring[1:]))
        if path['closed']:
            pairs.append((ring[-1], ring[0]))
        path_length = sum(math.dist(a, b) for a, b in pairs)
        if path_length < 0.0254:
            raise ValueError('Trayectoria demasiado pequeña para la resolución de la M2.')
        length += path_length
        if length * passes > 500000:
            raise ValueError('El recorrido supera el límite de esta versión.')
        cleaned.append({'points': ring, 'closed': path['closed'],
                        'role': 'hole' if path.get('role') == 'hole' else 'outer'})
    # The UI already orders holes; enforce the phase ordering again at the bridge.
    cleaned.sort(key=lambda p: p['role'] != 'hole')
    return {'protocol': PROTOCOL, 'board': 'M2', 'bed': dict(bed),
            'name': str(raw.get('name', 'Caja MDF'))[:80],
            'speed': speed, 'passes': int(passes), 'paths': cleaned}


class _StopRequested(Exception):
    """Interrupt a normal packet wait so the priority stop can run."""


class _PauseRequested(Exception):
    """Yield an unsent packet without discarding it or replaying a sent one."""


class _Capture:
    """Salida de compilación. len()=0 porque nada está pendiente de enviar mientras se compila
    (MeerK40t espera a que su cola se vacíe antes de un código de potencia AT del M3)."""
    def __init__(self):
        self.data = bytearray()

    def write(self, value):
        self.data += value

    def __len__(self):
        return 0

    def getvalue(self):
        return bytes(self.data)


class M2Engine:
    """Compile using MeerK40t's real M2 driver. Compilation never opens USB."""
    def __init__(self, bed):
        from importlib.metadata import version
        if version('meerk40t') != ENGINE_VERSION:
            raise RuntimeError(f'Instala meerk40t=={ENGINE_VERSION} con requirements.txt.')
        from meerk40t.kernel import Kernel
        from meerk40t.internal_plugins import plugin
        from meerk40t.main import parser
        from meerk40t.lihuiyu.device import LihuiyuDevice
        self.kernel = Kernel('LZ-K40-Bridge', '0.1.0', 'LZ-K40-Bridge', ignore_settings=True)
        self.kernel.args = parser.parse_args(['-z'])
        self.kernel.add_plugin(plugin)
        self.kernel(partial=True)
        self.device = LihuiyuDevice(self.kernel, 'lz-box-m2', choices=[
            {'attr': 'board', 'default': 'M2'},
            {'attr': 'bedwidth', 'default': f"{bed['width']}mm"},
            {'attr': 'bedheight', 'default': f"{bed['height']}mm"},
            {'attr': 'supports_pwm', 'default': False},
            {'attr': 'mock', 'default': False},
            {'attr': 'home_corner', 'default': 'top-left'}])
        self.kernel.add_service('device', self.device, registered_path='provider/device/lhystudios')
        self.device.realize()
        self.usb_failed = False
        self.last_controller_status = None
        self.stop_requested = threading.Event()
        self.pause_requested = threading.Event()
        self.pause_confirmed = threading.Event()
        self.resume_confirmed = threading.Event()
        self.reset_confirmed = threading.Event()
        self.pending_control = None
        self.sending_stop = False
        self.sending_control = False
        self.packet_written = False
        self.transport_lock = threading.RLock()
        # MeerK40t normally retries USB errors. This bridge must NOT resume an
        # unattended job after a lost cable: stop at the first transport error.
        controller = self.device.controller
        read_status = controller.update_status
        def interruptible_status():
            if self.stop_requested.is_set() and not self.sending_stop:
                raise _StopRequested()
            if self.pause_requested.is_set() and not self.sending_control and not self.packet_written:
                raise _PauseRequested()
            return read_status()
        controller.update_status = interruptible_status
        send_packet = controller._send_and_confirm_packet
        def confirmed_packet(packet, checksum):
            stop_packet = packet == b'I' + b'F' * 29
            control_packet = stop_packet or (packet == b'PN' + b'F' * 28 and self.pending_control is not None)
            if self.stop_requested.is_set() and not stop_packet:
                raise _StopRequested()
            if self.pause_requested.is_set() and not control_packet:
                raise _PauseRequested()
            self.sending_stop = stop_packet
            self.sending_control = control_packet
            self.packet_written = False
            control = self.pending_control if control_packet else None
            try:
                result = send_packet(packet, checksum)
                if not result:
                    raise ConnectionError('La M2 no confirmó el paquete; no se avanzará la cola.')
                if stop_packet:
                    self.reset_confirmed.set()
                elif control == 'pause':
                    self.pause_confirmed.set()
                    self.pending_control = None
                elif control == 'resume':
                    self.pause_requested.clear()
                    self.resume_confirmed.set()
                    self.pending_control = None
                return result
            finally:
                self.sending_stop = False
                self.sending_control = False
                self.packet_written = False
        controller._send_and_confirm_packet = confirmed_packet
        process_queue = controller.process_queue
        def fail_closed_queue():
            try:
                if not self.connected():
                    raise ConnectionError('USB desconectado.')
                with self.transport_lock:
                    return process_queue()
            except (_StopRequested, _PauseRequested):
                # Do not terminate here: the queued priority reset must still run.
                return False
            except ConnectionError:
                self.usb_failed = True
                controller.abort_retry()
                controller.abort()
                raise
        controller.process_queue = fail_closed_queue

    def compile(self, job, mode):
        from meerk40t.lihuiyu.driver import LihuiyuDriver
        from meerk40t.core.cutcode.linecut import LineCut
        from meerk40t.core.units import UNITS_PER_MM
        self.configure_board(job)
        driver, output = LihuiyuDriver(self.device), _Capture()
        driver.out_pipe = output
        origin = job.get('_start', [0, 0])
        if job.get('_home', True):
            driver.home()
        else:
            # _from: dónde está el cabezal si no es el origen (riel suelto, recorriendo puntos del diseño).
            here = job.get('_from', origin)
            native = self.device.view.position(here[0] * UNITS_PER_MM, here[1] * UNITS_PER_MM)
            driver.native_x, driver.native_y = map(lambda n: int(round(n)), native)
        if mode == 'frame':
            if job.get('protocol') == PROTOCOL_V2:
                x0, y0, x1, y1 = bounds_v2(job)
            else:
                points = [p for path in job['paths'] for p in path['points']]
                xs, ys = [p[0] for p in points], [p[1] for p in points]
                x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
            for x, y in [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]:
                driver.move_abs(x * UNITS_PER_MM, y * UNITS_PER_MM)
            # No LineCut and no laser_on in the frame branch.
        elif job.get('protocol') == PROTOCOL_V2:
            self._compile_operations(driver, job)
            driver.rapid_mode()
            driver.laser_off()
        else:
            settings = {'speed': job['speed'], 'power': 1000,
                        'raster_step_x': 0, 'raster_step_y': 0}
            # power=1000 is continuous firing/PPI, NOT a software power setting.
            for _ in range(job['passes']):
                for path in job['paths']:
                    points = [self.device.view.position(x * UNITS_PER_MM, y * UNITS_PER_MM)
                              for x, y in path['points']]
                    pairs = list(zip(points, points[1:]))
                    if path['closed']:
                        pairs.append((points[-1], points[0]))
                    for start, end in pairs:
                        if start != end:
                            driver.plot(LineCut(start, end, settings=settings))
                    driver.plot_start()
            driver.rapid_mode()
            driver.laser_off()
        # Return to the selected work origin, never to Home in current mode.
        if '_start' in job:
            driver.move_abs(origin[0] * UNITS_PER_MM, origin[1] * UNITS_PER_MM)
        return output.getvalue()

    def configure_board(self, job):
        """M2: potencia del panel (sin PWM). M3: potencia por operación (PWM al pin IN de la fuente),
        limitada por la potencia máxima. Se fija en cada compilación: nunca queda de un trabajo anterior."""
        m3 = job.get('board') == 'M3'
        self.device.board = 'M3' if m3 else 'M2'
        self.device.supports_pwm = m3
        self.device.power_scale = int(round(job.get('maxPower', 30))) if m3 else 100

    def compile_segments(self, job, mode):
        """Partes del trabajo. Una operación con pauseBefore inicia una parte nueva: la máquina
        termina la anterior, vuelve al origen y espera Continuar (para cambiar la potencia en la M2)."""
        if mode != 'cut' or job.get('protocol') != PROTOCOL_V2:
            return [self.compile(job, mode)]
        groups = []
        for op in job['operations']:
            if not groups or op.get('pauseBefore'):
                groups.append([])
            groups[-1].append(op)
        segments = []
        for index, ops in enumerate(groups):
            part = dict(job, operations=ops)
            if index:
                part['_home'] = False   # empieza donde terminó la anterior: en el origen del trabajo
                part.pop('_from', None)
            segments.append(self.compile(part, 'cut'))
        return segments

    def _compile_operations(self, driver, job):
        """Operations run in the order received; each keeps its speed and passes."""
        from meerk40t.core.cutcode.linecut import LineCut
        from meerk40t.core.cutcode.rastercut import RasterCut
        from meerk40t.core.units import UNITS_PER_MM
        # M3: % de la potencia máxima (0–1000 en MeerK40t). M2: 1000 = disparo continuo, potencia del panel.
        power = (lambda op: op.get('power', 100) * 10) if job.get('board') == 'M3' else (lambda op: 1000)
        for op in job['operations']:
            if op['type'] == 'vector':
                settings = {'speed': op['speed'], 'power': power(op),
                            'raster_step_x': 0, 'raster_step_y': 0}
                for _ in range(op['passes']):
                    for path in op['paths']:
                        points = [self.device.view.position(x * UNITS_PER_MM, y * UNITS_PER_MM)
                                  for x, y in path['points']]
                        pairs = list(zip(points, points[1:]))
                        if path['closed']:
                            pairs.append((points[-1], points[0]))
                        for start, end in pairs:
                            if start != end:
                                driver.plot(LineCut(start, end, settings=settings))
                        driver.plot_start()
            else:
                r = op['raster']
                # Horizontal on/off sweeps, one row every `step` native units.
                settings = {'speed': op['speed'], 'power': power(op),
                            'raster_step_x': 0, 'raster_step_y': r['step']}
                ox, oy = [int(round(v)) for v in self.device.view.position(r['x'] * UNITS_PER_MM, r['y'] * UNITS_PER_MM)]
                for _ in range(op['passes']):
                    cut = RasterCut(r['image'].copy(), ox, oy, r['step'], r['step'], inverted=False,
                                    bidirectional=r['bidirectional'], horizontal=True, settings=settings)
                    driver.plot(cut)
                    driver.plot_start()
            driver.rapid_mode()

    def compile_motion(self, start, target, home=False, unlock=False):
        from meerk40t.lihuiyu.driver import LihuiyuDriver
        from meerk40t.core.units import UNITS_PER_MM
        self.configure_board({})
        driver, output = LihuiyuDriver(self.device), _Capture()
        driver.out_pipe = output
        if unlock:
            # Libera los motores (IS2P) para mover el cabezal a mano. Sin láser ni movimiento.
            driver.unlock_rail()
            return output.getvalue()
        if home:
            driver.home()
        else:
            driver.native_x, driver.native_y = [int(round(v)) for v in
                self.device.view.position(start[0] * UNITS_PER_MM, start[1] * UNITS_PER_MM)]
            driver.laser_off()
            driver.move_abs(target[0] * UNITS_PER_MM, target[1] * UNITS_PER_MM)
        return output.getvalue()

    def timed_pulse(self, milliseconds, abort):
        # The pinned M2 driver implements pulse timing on the host, not the board.
        from meerk40t.lihuiyu.driver import LihuiyuDriver
        driver, output = LihuiyuDriver(self.device), io.BytesIO()
        driver.out_pipe = output
        driver.laser_on()
        on = output.getvalue()
        output.seek(0); output.truncate()
        driver.laser_off()
        off = output.getvalue()
        def drain():
            deadline = time.monotonic() + 2
            while self.remaining():
                if self.failed() or time.monotonic() > deadline:
                    raise ConnectionError('No se confirmó USB durante el pulso. Usa el paro físico.')
                time.sleep(0.002)
            if self.failed():
                raise ConnectionError('USB perdido durante el pulso. Usa el paro físico.')
        if abort.is_set():
            return
        try:
            self.send(on)
            drain()
            abort.wait(milliseconds / 1000)
        finally:
            # Off is queued even on timeout, cancellation or failed acknowledgement.
            if self.remaining():
                self.device.controller.abort()
                self.device.controller.reset()
            self.device.controller.realtime_write(off)
            drain()

    def finished(self):
        return self._completion_status(allow_ready=False)

    def rapid_ready(self):
        # Rapid commands can remain at OK (0xCE) after acknowledgement.
        # This permits the next ordered command; it does NOT prove physical stop.
        return self._completion_status(allow_ready=True)

    def _completion_status(self, allow_ready):
        if not self.transport_lock.acquire(blocking=False):
            return False
        try:
            if self.remaining() or self.failed():
                return False
            self.device.controller.update_status()
            status = self.device.controller._status
            self.last_controller_status = status[1] if status and len(status) > 1 else None
            if allow_ready:
                return bool(status and len(status) > 1 and status[1] in (0xCE, 0xEC, 0xCC))
            # Fin de trabajo: el último bloque de grabado/corte termina con «FNSE-», y la controladora
            # de MeerK40t espera a que la placa indique fin (bit 0x02 en 0) antes de soltar el resto de
            # la cola (el regreso al origen). Con la cola vacía y la controladora fuera de «wait», la
            # emisión ya terminó; la placa puede quedarse en OK (0xCE) tras el movimiento rápido final.
            if self.device.controller.state == 'wait':
                return False
            ready = (0xCE, 0xEC, 0xCC) if getattr(self, 'waits_for_finish', False) else (0xEC, 0xCC)
            return bool(status and len(status) > 1 and status[1] in ready)
        except (_StopRequested, _PauseRequested):
            return False
        except ConnectionError:
            self.usb_failed = True
            self.device.controller.abort_retry()
            self.device.controller.abort()
            raise
        finally:
            self.transport_lock.release()

    def _guard_connection(self, connection):
        if getattr(connection, '_lz_stop_guard', False):
            return
        write = connection.write
        def guarded_write(packet):
            if self.stop_requested.is_set() and not self.sending_stop:
                raise _StopRequested()
            if self.pause_requested.is_set() and not self.sending_control:
                raise _PauseRequested()
            if not self.sending_control:
                self.packet_written = True
            return write(packet)
        connection.write = guarded_write
        connection._lz_stop_guard = True

    def connect(self):
        self.device.controller.open()
        connection = self.device.controller.connection
        if connection is None or not connection.is_connected():
            raise ConnectionError('No se encontró una M2 disponible por USB. Cierra Sagaon/K40 Whisperer.')
        self._guard_connection(connection)

    def send(self, data):
        # Solo los datos con un bloque de emisión terminado en «FNSE-» hacen que la controladora
        # espere el fin real de la placa; únicamente entonces OK (0xCE) cuenta como trabajo terminado.
        self.waits_for_finish = b'-\n' in data
        self.device.controller.write(data)

    def remaining(self):
        return len(self.device.controller)

    def connected(self):
        c = self.device.controller.connection
        return c is not None and c.is_connected()

    def failed(self):
        return self.usb_failed or self.device.controller.state == 'terminate' or not self.connected()

    def pause(self):
        if self.failed():
            raise ConnectionError('No hay USB disponible para pausar.')
        self.pause_confirmed.clear()
        self.resume_confirmed.clear()
        self.pause_requested.set()
        self.device.controller.pause()
        self.pending_control = 'pause'
        # Use the pinned driver's PN priority pause; preserve normal buffers.
        self.device.driver.pause()

    def resume(self):
        if self.failed() or not self.pause_confirmed.is_set() or self.stop_requested.is_set():
            raise ConnectionError('La pausa no fue aceptada o se canceló el trabajo.')
        self.resume_confirmed.clear()
        self.pending_control = 'resume'
        # Keep the write guard until the resume packet is acknowledged.
        self.device.driver.resume()

    def pause_complete(self):
        return self.pause_confirmed.is_set()

    def resume_complete(self):
        return self.resume_confirmed.is_set()

    def cancel_complete(self):
        return self.reset_confirmed.is_set() and self.device.controller.state in ('terminate', 'end')

    def rearm(self):
        # Called only after the priority reset is acknowledged and its worker ends.
        with self.transport_lock:
            self.stop_requested.clear()
            self.pause_requested.clear()
            self.pause_confirmed.clear()
            self.resume_confirmed.clear()
            self.reset_confirmed.clear()
            self.pending_control = None
            self.device.controller.reset()

    def cancel(self):
        controller = self.device.controller
        self.stop_requested.set()
        self.pending_control = None
        controller.pause()
        controller.abort_waiting = True
        if self.usb_failed or not self.connected() or controller.aborted_retries:
            controller.abort_retry()
            controller.abort()
            raise ConnectionError('Sin USB para solicitar parada. Usa el paro físico.')
        # Never acquire transport_lock here: process_queue may hold it while
        # waiting for the very movement we are trying to cancel. Queue locks
        # only protect memory, not USB. An in-flight USB call may still finish.
        controller._acquire_all_buffer_locks()
        try:
            controller._buffer.clear()
            controller._queue.clear()
            controller._realtime_buffer.clear()
            controller._preempt.clear()
        finally:
            controller._release_all_buffer_locks()
        # This wakes the queue and transmits MeerK40t's priority reset. Normal
        # packet waits are interrupted above; reset waits remain allowed.
        self.device.driver.reset()

    def close(self):
        try:
            self.device.controller.abort_retry()
            self.device.controller.abort()
            self.device.controller.close()
        finally:
            self.kernel()


class Bridge:
    def __init__(self, bed, simulation=True, engine_factory=M2Engine):
        self.bed, self.simulation = bed, simulation
        self.engine_factory, self.engine = engine_factory, None
        self.state, self.message = 'idle', 'Sin trabajo activo.'
        self.job, self.payload, self.id, self.expires = None, b'', None, 0
        self.lock = threading.RLock()
        self.position, self.pending_position, self.operation = None, None, None
        self.shutting_down = False
        self.control_started = 0
        self.cleanup_thread = None
        self.session_id = None
        self.pulse_abort = threading.Event()
        # Last finished operation as reported by the controller: finished/cancelled.
        self.outcome = None
        self.segments, self.segment, self.segment_names = [], 0, []
        # Tras desbloquear el riel y mover el cabezal a mano: el punto físico sirve de origen
        # (sin coordenadas absolutas) hasta hacer Home, cancelar o perder USB.
        self.manual_origin = False
        # Con el riel suelto: dónde está el cabezal respecto al punto manual (0,0 = esquina del diseño).
        self.manual_head, self.pending_manual = [0.0, 0.0], None
        self.sent_since = 0

    def info(self):
        return {'protocol': PROTOCOL, 'board': 'M2', 'bed': self.bed,
                'simulation': self.simulation, 'powerControl': 'manual',
                'bridgeVersion': BRIDGE_VERSION, 'features': ['persistent-pairing', 'disconnect', 'priority-stop', 'jog', 'current-origin', 'automatic-completion', 'pause-resume', 'automatic-cancel-recovery', 'rigid-registration', 'rapid-command-acceptance', 'rapid-frame-acceptance', 'timed-pulse', 'cancel-keeps-usb', 'operations-v2', 'raster-1bit', 'job-outcome', 'unlock-rail', 'operation-pauses', 'm3-pwm', 'manual-origin', 'continue-when-sent', 'engrave-500', 'reference-point', 'manual-visit'],
                'jobProtocols': [PROTOCOL, PROTOCOL_V2], 'rasterPower': 'on-off', 'boards': ['M2', 'M3'],
                'parts': {'index': self.segment, 'count': len(self.segments), 'names': self.segment_names} if len(self.segments) > 1 else None,
                'outcome': self.outcome,
                'operationAccepted': self.state == 'idle' and self.operation in ('home', 'jog', 'goto', 'frame') and self.position is not None,
                'railUnlocked': self.manual_origin and self.position is None,
                'manualOrigin': self.manual_origin and self.position is None,
                'manualHead': self.manual_head if self.manual_origin and self.position is None else None,
                'canContinue': self.state == 'awaiting' or (self.state == 'sent' and self.operation == 'cut' and self.segment + 1 < len(self.segments)),
                'sessionId': self.session_id,
                'position': self.position, 'positionEstimated': True, 'operation': self.operation,
                'controllerStatus': getattr(self.engine, 'last_controller_status', None),
                'connected': self.engine is not None and (self.simulation or self.engine.connected())}

    def get_engine(self):
        if self.shutting_down:
            raise RuntimeError('El conector se está cerrando.')
        if self.engine is None:
            self.engine = self.engine_factory(self.bed)
        return self.engine

    def connect(self):
        with self.lock:
            if self.state not in ('idle', 'prepared'):
                raise ValueError('Hay una operación activa. Usa Stop para pausar o cancelar.')
            engine = self.get_engine()
            already_connected = self.session_id is not None and (self.simulation or engine.connected())
            if not self.simulation:
                engine.connect()
            if not already_connected:
                self.session_id = secrets.token_urlsafe(18)
            return self.info()

    def prepare(self, raw, mode, origin='home', registration=None):
        with self.lock:
            if self.state not in ('idle', 'prepared'):
                raise ValueError('Hay un trabajo pendiente. Verifica la máquina antes de continuar.')
            if mode not in ('cut', 'frame'):
                raise ValueError('Operación no compatible.')
            self.id, self.payload, self.state = None, b'', 'idle'
            v2 = isinstance(raw, dict) and raw.get('protocol') == PROTOCOL_V2
            job = validate_job_v2(raw, self.bed) if v2 else validate_job(raw, self.bed)
            if origin not in ('home', 'current', 'aligned'):
                raise ValueError('Origen no compatible.')
            start = [0, 0]
            if v2 and origin == 'aligned':
                raise ValueError('La alineación por puntos solo está disponible para diseños Box. Usa Home u origen actual.')
            manual = origin == 'current' and self.position is None and self.manual_origin
            if v2 and origin == 'current':
                if self.position is None and not manual:
                    raise ValueError('Haz Home una vez para establecer la posición antes de usar el origen actual.')
                # Punto manual: coordenadas relativas a donde quedó el cabezal (0,0 = ese punto).
                start = [0, 0] if manual else list(self.position)
                job = place_v2(job, start, self.bed, manual)
            elif origin == 'aligned':
                start = list(self.position) if self.position is not None else [0, 0]
                job = validate_job(register_job(job, registration, self.session_id, self.position), self.bed)
            elif origin == 'current':
                if self.position is None and not manual:
                    raise ValueError('Haz Home una vez para establecer la posición antes de usar el origen actual.')
                start = [0, 0] if manual else list(self.position)
                minimum = [min(p[axis] for path in job['paths'] for p in path['points']) for axis in (0, 1)]
                placed = copy.deepcopy(job)
                for path in placed['paths']:
                    path['points'] = [[round(p[axis] - minimum[axis] + start[axis], 6) for axis in (0, 1)] for p in path['points']]
                job = validate_job(placed, self.bed)
            job['_start'], job['_home'] = start, origin == 'home'
            if manual and any(abs(v) > 1e-9 for v in self.manual_head):
                job['_from'] = list(self.manual_head)
            # Con punto manual la posición sigue sin coordenadas absolutas al terminar (vuelve al punto manual).
            self.pending_position, self.operation = (None if manual else start), mode
            self.pending_manual = [0.0, 0.0] if manual else None
            segments = self.get_engine().compile_segments(job, mode)
            if not segments or not all(segments):
                raise ValueError('El motor no generó instrucciones.')
            payload = segments[0]
            self.job, self.payload, self.segments, self.segment = job, payload, segments, 0
            names = []
            if v2 and mode == 'cut':
                for op in job['operations']:
                    if not names or op.get('pauseBefore'):
                        names.append([])
                    names[-1].append(op['name'])
            self.segment_names = [' + '.join(n) for n in names] or [job.get('name', 'Trabajo')]
            self.id = hashlib.sha256(b''.join(segments) + secrets.token_bytes(32)).hexdigest()
            self.expires = time.monotonic() + 300
            self.state = 'prepared'
            self.outcome = None
            extra = {'operations': summary_v2(job)} if v2 else {}
            return {'id': self.id, 'bytes': sum(map(len, segments)), 'partCount': len(segments), 'mode': mode, **extra, **self.info()}

    def run(self, job_id, confirmed):
        with self.lock:
            if confirmed is not True or self.state != 'prepared' or not self.id or not isinstance(job_id, str) or not hmac.compare_digest(job_id, self.id):
                raise ValueError('El trabajo no está preparado, ya se envió o falta confirmarlo.')
            if time.monotonic() > self.expires:
                self.state, self.id = 'idle', None
                raise ValueError('El trabajo preparado expiró. Prepáralo nuevamente.')
            self.state = 'sending'
            if self.simulation:
                if len(self.segments) > 1:
                    self.state = 'awaiting'
                    self.message = self._awaiting_message(simulated=True)
                else:
                    self.state, self.message = 'simulated', 'Simulación completada: instrucciones M2 generadas, sin conexión USB ni movimiento.'
            else:
                try:
                    engine = self.get_engine()
                    if not engine.connected():
                        raise ConnectionError('La conexión USB se perdió. No se reenvió el trabajo.')
                    engine.send(self.payload)
                    self.message = 'Enviando instrucciones a la controladora.'
                except Exception:
                    self.state, self.message = 'error', 'Falló el envío. Verifica físicamente la máquina; no se reintentará este trabajo automáticamente.'
                    raise
            self.position = None  # Unknown until completion/explicit acknowledgement.
        return self.status()

    def _awaiting_message(self, simulated=False):
        done, following = self.segment_names[self.segment], self.segment_names[self.segment + 1]
        prefix = 'Simulación: ' if simulated else ''
        return f'{prefix}«{done}» terminado. Ajusta la potencia en el panel para «{following}» y pulsa Continuar. El cabezal está en el origen del trabajo.'

    def continue_job(self, confirmed):
        """Envía la siguiente parte tras la pausa para cambiar la potencia. Nunca se envía sola."""
        with self.lock:
            waiting = self.state == 'awaiting' or (self.state == 'sent' and self.operation == 'cut')
            if confirmed is not True or not waiting or self.segment + 1 >= len(self.segments):
                raise ValueError('No hay una parte del trabajo esperando para continuar.')
            # Desde «sent» (la placa no avisó el fin): la siguiente parte se encola detrás de la anterior;
            # la controladora la ejecuta solo cuando termine lo ya recibido.
            self.segment += 1
            self.payload = self.segments[self.segment]
            last = self.segment + 1 >= len(self.segments)
            if self.simulation:
                if last:
                    self.state, self.position, self.pending_position = 'idle', self.pending_position, None
                    self._settle_manual()
                    self.outcome = {'operation': 'cut', 'result': 'simulated'}
                    self.message = 'Simulación completada: todas las partes calculadas, sin USB ni movimiento.'
                else:
                    self.message = self._awaiting_message(simulated=True)
                return self.status()
            engine = self.get_engine()
            if not engine.connected():
                self.state, self.message = 'error', 'La conexión USB se perdió. No se envió la siguiente parte.'
                raise ConnectionError(self.message)
            self.state, self.position = 'sending', None
            try:
                engine.send(self.payload)
                self.message = f'Continuando con «{self.segment_names[self.segment]}».'
            except Exception:
                self.state, self.message = 'error', 'Falló el envío de la siguiente parte. Verifica la máquina.'
                raise
        return self.status()

    def pulse(self, milliseconds=50, confirmed=False):
        with self.lock:
            milliseconds = numeric(milliseconds, 10, 100, 'Pulso en ms')
            if confirmed is not True or self.state != 'idle' or self.position is None:
                raise ValueError('Pulso: conecta, referencia y espera a que no haya operación pendiente.')
            if not self.engine or (not self.simulation and not self.engine.connected()):
                raise ConnectionError('Conecta la máquina antes del pulso.')
            self.state, self.operation = 'pulsing', 'pulse'
            self.id, self.payload, self.job = None, b'', None
            self.pulse_abort.clear()
            self.message = 'Pulso temporizado por Windows/USB; apagado automático solicitado.'
            def fire():
                try:
                    if not self.simulation:
                        self.engine.timed_pulse(milliseconds, self.pulse_abort)
                    with self.lock:
                        self.state, self.message = 'idle', 'Pulso finalizado; apagado enviado y aceptado por USB. Posición estimada conservada.'
                except Exception:
                    with self.lock:
                        self.state, self.position = 'error', None
                        self.message = 'No se confirmó el apagado por USB. Usa el paro físico y restablece la conexión.'
            threading.Thread(target=fire, daemon=True).start()
            return {'state': self.state, 'message': self.message, **self.info()}

    def motion(self, action, dx=0, dy=0, confirmed=False):
        with self.lock:
            if confirmed is not True:
                raise ValueError('Confirma el área libre antes de mover el cabezal.')
            if self.state not in ('idle', 'prepared'):
                raise ValueError('Hay una operación pendiente. No se acumulan movimientos.')
            if not self.engine or (not self.simulation and not self.engine.connected()):
                self.position = None
                raise ConnectionError('Conecta la M2 antes de moverla.')
            if action == 'unlock':
                payload = self.engine.compile_motion(None, None, unlock=True)
                if not payload or b'D' in payload:
                    raise ValueError('No se generó una orden válida para desbloquear el riel.')
                self.payload, self.id, self.job = payload, None, None
                # Al soltar los motores la posición deja de ser conocida: hay que hacer Home después.
                self.operation, self.pending_position, self.position = 'unlock', None, None
                self.manual_origin = True
                self.manual_head, self.pending_manual = [0.0, 0.0], None
                self.state = 'sending'
                if self.simulation:
                    self.state = 'idle'
                    self.message = 'Simulación: riel desbloqueado, sin USB. Mueve el cabezal y usa «Posición actual», o haz Home.'
                else:
                    try:
                        self.engine.send(payload)
                        self.message = 'Riel desbloqueado: mueve el cabezal a mano y usa «Posición actual» como origen, o haz Home.'
                    except Exception:
                        self.state, self.manual_origin = 'error', False
                        self.message = 'No se pudo desbloquear el riel. Verifica el USB.'
                        raise
                return self.status()
            if action == 'home':
                start, target = [0, 0], [0, 0]
                self.manual_origin = False
            elif action == 'goto':
                if self.position is None:
                    raise ValueError('Haz Home una vez para establecer la posición.')
                start = list(self.position)
                target = [numeric(dx, 0, self.bed['width'], 'Destino X'), numeric(dy, 0, self.bed['height'], 'Destino Y')]
                target = [round(round(v / 0.0254) * 0.0254, 6) for v in target]
                target = [min(v, size) for v, size in zip(target, (self.bed['width'], self.bed['height']))]
            elif action in ('jog', 'visit') and self.position is None and self.manual_origin:
                # Riel suelto (sin Home): movimientos relativos al punto donde dejaste el cabezal.
                # jog: el inicio del diseño se recorre junto con el cabezal (misma distancia).
                # visit: va a un punto del diseño (dx, dy desde su esquina) sin cambiar el inicio.
                W, H = self.bed['width'], self.bed['height']
                start = list(self.manual_head)
                if action == 'jog':
                    dx, dy = numeric(dx, -50, 50, 'Movimiento X'), numeric(dy, -50, 50, 'Movimiento Y')
                    if (dx == 0) == (dy == 0) or max(abs(dx), abs(dy)) < 0.1:
                        raise ValueError('Mueve solo un eje por pulsación, entre 0.1 y 50 mm.')
                    target = [start[0] + dx, start[1] + dy]
                else:
                    target = [numeric(dx, -W, W, 'Punto X'), numeric(dy, -H, H, 'Punto Y')]
                target = [round(round(v / 0.0254) * 0.0254, 6) for v in target]
                if target == start:
                    self.state, self.message = 'idle', 'El cabezal ya está en el punto indicado.'
                    return {'state': self.state, 'message': self.message, **self.info()}
                payload = self.engine.compile_motion(start, target)
                if not payload or b'D' in payload:
                    raise ValueError('El movimiento no produjo instrucciones válidas sin láser.')
                self.payload, self.id, self.job = payload, None, None
                self.operation, self.pending_position = action, None
                self.pending_manual = start if action == 'jog' else target
                if self.simulation:
                    self._settle_manual(); self.state = 'idle'
                    self.message = 'Simulación: movimiento calculado, sin USB ni movimiento físico.'
                else:
                    self.state = 'sending'
                    try:
                        self.engine.send(payload)
                        self.message = 'Movimiento enviado. Esperando que la controladora indique fin.'
                    except Exception:
                        self.state, self.pending_manual, self.manual_origin = 'error', None, False
                        self.message = 'No se pudo mover el cabezal. Verifica el USB.'
                        raise
                return self.status()
            elif action == 'jog':
                if self.position is None:
                    raise ValueError('Haz Home una vez para establecer la posición.')
                dx, dy = numeric(dx, -50, 50, 'Movimiento X'), numeric(dy, -50, 50, 'Movimiento Y')
                if (dx == 0) == (dy == 0):
                    raise ValueError('Mueve solo un eje por pulsación, entre 0.1 y 50 mm.')
                if max(abs(dx), abs(dy)) < 0.1:
                    raise ValueError('El paso mínimo es 0.1 mm.')
                start = list(self.position)
                target = [round(round((start[i] + d) / 0.0254) * 0.0254, 6) for i, d in enumerate((dx, dy))]
                for i, size in enumerate((self.bed['width'], self.bed['height'])):
                    numeric(target[i], 0, size, 'Posición destino')
            else:
                raise ValueError('Movimiento no compatible.')
            if action != 'home' and target == start:
                self.state, self.message = 'idle', 'El cabezal ya está en el punto indicado.'
                return {'state': self.state, 'message': self.message, **self.info()}
            payload = self.engine.compile_motion(start, target, home=action == 'home')
            if not payload or b'D' in payload:
                raise ValueError('El movimiento no produjo instrucciones válidas sin láser.')
            self.payload, self.id, self.job = payload, None, None
            self.operation, self.pending_position, self.position = action, target, None
            self.state = 'sending'
            if self.simulation:
                self.position, self.pending_position, self.state = target, None, 'idle'
                self.message = 'Simulación: movimiento calculado, sin USB ni movimiento físico.'
            else:
                try:
                    self.engine.send(payload)
                    self.message = 'Movimiento enviado. Esperando que la controladora indique fin.'
                except Exception:
                    self.state, self.pending_position = 'error', None
                    self.message = 'Falló el movimiento. La posición quedó sin referencia.'
                    raise
        return self.status()

    def status(self):
        # USB reads must never hold the HTTP/state lock: Stop needs that lock.
        probe = None
        with self.lock:
            remaining = 0
            if self.state == 'sending':
                remaining = self.engine.remaining()
                if self.engine.failed():
                    self.state, self.message = 'error', 'Se perdió la comunicación USB. Verifica la máquina; no reinicies el trabajo automáticamente.'
                elif remaining == 0:
                    self.state, self.sent_since = 'sent', time.monotonic()
                    if self.operation == 'cut' and self.segment + 1 < len(self.segments):
                        self.message = (f'Datos de «{self.segment_names[self.segment]}» enviados. Al terminar se pedirá Continuar. '
                                        'Si la máquina ya se detuvo y no aparece, ajusta la potencia y pulsa Continuar.')
                    else:
                        self.message = 'Datos enviados. Esperando fin de la controladora; el panel quedará listo automáticamente.'
            if self.state == 'error':
                self.position, self.pending_position, self.manual_origin = None, None, False
            if self.state == 'sent' and self.operation in ('home', 'jog', 'goto', 'visit', 'frame', 'cut', 'unlock'):
                probe = self.engine
        if probe is not None:
            try:
                rapid = self.operation in ('home', 'jog', 'goto', 'visit', 'frame', 'unlock')
                finished = probe.rapid_ready() if rapid else probe.finished()
                with self.lock:
                    if finished and self.engine is probe and self.state == 'sent' and self.operation == 'cut' and self.segment + 1 < len(self.segments):
                        # Parte terminada: el cabezal volvió al origen y espera Continuar.
                        self.position, self.state = self.pending_position, 'awaiting'
                        if self.pending_manual is not None and self.manual_origin:
                            self.manual_head = list(self.pending_manual)
                        self.message = self._awaiting_message()
                    elif finished and self.engine is probe and self.state == 'sent':
                        self.position, self.pending_position, self.state = self.pending_position, None, 'idle'
                        self._settle_manual()
                        self.outcome = {'operation': self.operation, 'result': 'finished'}
                        self.message = ('Orden de movimiento aceptada. Posición estimada por instrucciones; puedes enviar la siguiente orden. No es una medición de parada física.' if rapid else 'Operación terminada según la controladora. Lista para continuar.')
                        self.id, self.payload = None, b''
            except ConnectionError:
                with self.lock:
                    if self.engine is probe and self.state not in ('cancelling', 'recovering'):
                        self.state, self.position, self.pending_position = 'error', None, None
                        self.message = 'Se perdió USB. Restablece la conexión; el trabajo no se reenvía.'
        with self.lock:
            if self.state in ('pausing', 'paused', 'resuming'):
                if self.engine.failed():
                    self.state, self.position, self.pending_position = 'error', None, None
                    self.message = 'Se perdió USB durante la pausa. No se reanudará automáticamente.'
                elif self.state == 'pausing' and self.engine.pause_complete():
                    self.state, self.message = 'paused', 'Pausa aceptada por la M2. Puedes reanudar o cancelar el trabajo.'
                elif self.state == 'resuming' and self.engine.resume_complete():
                    self.state, self.message = 'sending', 'Trabajo reanudado desde la cola conservada.'
                elif self.state != 'paused' and time.monotonic() - self.control_started > 15:
                    self.state, self.message = 'error', 'La M2 no confirmó la orden. Usa el paro físico si sigue activa; puedes cancelar o restablecer USB.'
                    self.position, self.pending_position = None, None
                    # A delayed resume must not start streaming after timeout.
                    try:
                        self.engine.cancel()
                    except Exception:
                        pass
            if self.state == 'cancelling':
                if self.simulation or self.engine.cancel_complete():
                    if not self.simulation:
                        self.engine.rearm()
                    self.state, self.id, self.payload, self.job = 'idle', None, b'', None
                    self.manual_origin = False
                    self.outcome = {'operation': self.operation, 'result': 'cancelled'}
                    self.message = 'Cancelado. USB conservado; haz Home para volver a referenciar. El trabajo anterior no se puede reanudar.'
                elif self.engine.usb_failed or not self.engine.connected() or time.monotonic() - self.control_started > 15:
                    self.state, self.message = 'error', 'No llegó confirmación del reset. Usa el paro físico si sigue activa; restablece USB después.'
            if self.state == 'idle' and self.engine and not self.simulation and not self.engine.connected():
                self.position = None
            remaining = self.engine.remaining() if self.engine and self.state in ('sending', 'sent', 'pausing', 'paused', 'resuming') else 0
            percent = max(0, min(100, round(100 * (1 - remaining / max(1, len(self.payload))))))
            return {'state': self.state, 'message': self.message, 'percent': percent, **self.info()}

    def pause(self):
        with self.lock:
            if self.state == 'pulsing':
                self.pulse_abort.set()
                return {'state': self.state, 'message': 'Apagando pulso…', **self.info()}
            if self.state in ('pausing', 'paused'):
                return self.status()
            if self.state not in ('sending', 'sent'):
                raise ValueError('No hay un trabajo ejecutándose para pausar.')
            self.state, self.control_started = 'pausing', time.monotonic()
            self.message = 'Solicitando pausa. Los datos ya recibidos pueden seguir ejecutándose hasta que la M2 acepte la orden.'
            try:
                self.engine.pause()
            except Exception:
                self.state, self.message = 'error', 'No se pudo solicitar la pausa por USB. Usa el paro físico si continúa.'
                raise
            return self.status()

    def resume(self):
        with self.lock:
            if self.state != 'paused':
                raise ValueError('Espera a que la M2 acepte la pausa antes de reanudar.')
            self.state, self.control_started = 'resuming', time.monotonic()
            self.message = 'Solicitando reanudación…'
            try:
                self.engine.resume()
            except Exception:
                self.state, self.message = 'error', 'No se pudo reanudar. El trabajo no se reenviará.'
                raise
            return self.status()

    def _begin_cleanup(self, message):
        """Release a reset/failed engine off the HTTP thread, never pretend finish."""
        engine = self.engine
        self.state, self.message = 'recovering', 'Liberando la sesión USB…'
        self.id, self.payload, self.job = None, b'', None
        self.position, self.pending_position, self.manual_origin = None, None, False
        def cleanup():
            try:
                if engine:
                    engine.close()
                with self.lock:
                    if self.engine is engine:
                        self.engine = None
                        self.session_id = None
                        self.operation = None
                        self.state, self.message = 'idle', message
            except Exception:
                with self.lock:
                    self.state, self.message = 'error', 'No se pudo liberar USB. Reinicia el conector con la máquina apagada.'
        self.cleanup_thread = threading.Thread(target=cleanup, daemon=True)
        self.cleanup_thread.start()

    def recover(self):
        with self.lock:
            if self.state == 'recovering':
                return self.status()
            if self.state != 'error':
                raise ValueError('Usa Stop para cancelar primero la operación activa.')
            self._begin_cleanup('Sesión restablecida. Reconecta y haz Home; no se reenvió ningún trabajo.')
            return self.status()

    def cancel(self):
        with self.lock:
            if self.state == 'pulsing':
                self.pulse_abort.set()
                return {'state': self.state, 'message': 'Apagando pulso…', **self.info()}
            if self.state in ('cancelling', 'recovering'):
                return self.status()
            if self.state == 'idle':
                return self.status()
            if self.state == 'awaiting':
                # Nada se está ejecutando: la parte anterior terminó en el origen. Se conserva la posición.
                self.state, self.id, self.payload, self.job, self.segments = 'idle', None, b'', None, []
                self.pending_position = None
                self.outcome = {'operation': 'cut', 'result': 'cancelled'}
                self.message = 'Trabajo cancelado entre operaciones. La máquina estaba detenida en el origen; no hace falta Home.'
                return self.status()
            self.position, self.pending_position = None, None
            self.state, self.control_started = 'cancelling', time.monotonic()
            if self.engine and not self.simulation:
                try:
                    self.engine.cancel()
                except Exception:
                    self.state, self.message, self.id = 'error', 'No se pudo solicitar parada por USB. Usa el paro físico; no se reintentará el trabajo.', None
                    raise
            self.message = 'Cancelando: cola descartada, esperando aceptación del reset M2. Si continúa, usa el paro físico.'
            self.id = None
            return self.status()

    def _settle_manual(self):
        if self.pending_manual is not None and self.manual_origin:
            self.manual_head = list(self.pending_manual)
        self.pending_manual = None

    def acknowledge(self, confirmed):
        with self.lock:
            if confirmed is not True or self.state not in ('sent', 'simulated', 'cancelled', 'error'):
                raise ValueError('Cancela o espera el envío y verifica que la máquina se detuvo.')
            if self.state in ('sent', 'simulated'):
                self.outcome = {'operation': self.operation, 'result': 'simulated' if self.state == 'simulated' else 'acknowledged'}
                self.position = self.pending_position
                self._settle_manual()
            else:
                self.position = None
                if self.engine:
                    self.engine.close()
                    self.engine = None
            self.pending_position = None
            self.state, self.message, self.id, self.payload = 'idle', 'Lista para otra operación.', None, b''
            return self.status()

    def disconnect(self):
        with self.lock:
            if self.state not in ('idle', 'prepared'):
                raise ValueError('Espera o cancela el envío y confirma que la máquina se detuvo antes de liberar el USB.')
            if self.engine:
                self.engine.close()
                self.engine = None
            self.id, self.payload, self.job = None, b'', None
            self.position, self.pending_position, self.manual_origin = None, None, False
            self.session_id = None
            self.state, self.message = 'idle', 'USB liberado. Puedes usar Sagaon/K40 Whisperer.'
            return self.status()

    def shutdown(self):
        with self.lock:
            result = self.disconnect()
            self.shutting_down = True
            return result

    def close(self):
        if self.engine:
            self.engine.close()


def make_server(bridge, token, origins, port=17840):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass  # Never log the Authorization header or design content.

        def reply(self, code, data):
            body = json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
            self.send_response(code)
            origin = self.headers.get('Origin')
            if origin in origins:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Vary', 'Origin')
                self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
                self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
                self.send_header('Access-Control-Allow-Private-Network', 'true')
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def allowed(self, authenticate=True):
            if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}' or self.headers.get('Origin') not in origins:
                self.reply(403, {'error': 'Origen no permitido.'})
                return False
            if authenticate and not hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer ' + self.server.pairing_token):
                self.reply(401, {'error': 'Código del conector incorrecto.'})
                return False
            return True

        def do_OPTIONS(self):
            if self.allowed(False):
                self.reply(200, {})

        def do_GET(self):
            if not self.allowed():
                return
            if self.path == '/health':
                # Installer identity check must never wait for USB or state locks.
                self.reply(200, {'protocol': PROTOCOL, 'bridgeVersion': BRIDGE_VERSION,
                                 'pid': os.getpid(), 'source': str(Path(__file__).resolve()),
                                 'ready': True})
            elif self.path == '/status':
                self.reply(200, bridge.status())
            else:
                self.reply(404, {'error': 'Ruta no encontrada.'})

        def do_POST(self):
            if not self.allowed():
                return
            try:
                if self.headers.get('Content-Type') != 'application/json' or self.headers.get('Transfer-Encoding'):
                    raise ValueError('Envía JSON con longitud conocida.')
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= MAX_BODY:
                    raise ValueError('El cuerpo de la solicitud es demasiado grande o está vacío.')
                data = json.loads(self.rfile.read(length), parse_constant=lambda _: (_ for _ in ()).throw(ValueError('JSON no finito.')))
                if not isinstance(data, dict):
                    raise ValueError('Solicitud inválida.')
                if self.path == '/connect':
                    result = bridge.connect()
                elif self.path == '/disconnect':
                    result = bridge.disconnect()
                elif self.path == '/prepare':
                    result = bridge.prepare(data.get('job'), data.get('mode'), data.get('origin', 'home'), data.get('registration'))
                elif self.path == '/pulse':
                    result = bridge.pulse(data.get('milliseconds', 50), data.get('confirmed'))
                elif self.path == '/motion':
                    result = bridge.motion(data.get('action'), data.get('dx', 0), data.get('dy', 0), data.get('confirmed'))
                elif self.path == '/shutdown':
                    result = bridge.shutdown()
                    threading.Thread(target=self.server.shutdown, daemon=True).start()
                elif self.path == '/run':
                    result = bridge.run(data.get('id'), data.get('confirmed'))
                elif self.path == '/cancel':
                    if data.get('confirmed') is not True:
                        raise ValueError('Falta confirmar la cancelación.')
                    result = bridge.cancel()
                elif self.path == '/pause':
                    result = bridge.pause()
                elif self.path == '/resume':
                    result = bridge.resume()
                elif self.path == '/recover':
                    result = bridge.recover()
                elif self.path == '/continue':
                    result = bridge.continue_job(data.get('confirmed'))
                elif self.path == '/acknowledge':
                    result = bridge.acknowledge(data.get('confirmed'))
                else:
                    self.reply(404, {'error': 'Ruta no encontrada.'})
                    return
                self.reply(200, result)
            except (ValueError, TypeError, KeyError, json.JSONDecodeError) as error:
                self.reply(400, {'error': str(error)})
            except ImportError as error:
                message = ('Falta Pillow (PIL). Cierra el conector y vuelve a ejecutar instalar-windows.bat actualizado.'
                           if getattr(error, 'name', None) == 'PIL' else
                           'Falta una dependencia del conector. Cierra el conector y vuelve a ejecutar instalar-windows.bat actualizado.')
                self.reply(503, {'error': message})
            except RuntimeError as error:
                self.reply(503, {'error': str(error)})
            except Exception:
                self.reply(503, {'error': 'No se pudo completar la operación. Comprueba el USB, el driver y que Sagaon/K40 Whisperer esté cerrado.'})
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.pairing_token = token
    server.daemon_threads = True
    return server


def main():
    parser = argparse.ArgumentParser(description='Conector local experimental LZ K40 M2. Simulación por defecto.')
    parser.add_argument('--usb', action='store_true', help='Habilita USB real; los cortes aún requieren confirmación desde Box.')
    parser.add_argument('--width', type=float, default=400)
    parser.add_argument('--height', type=float, default=400)
    parser.add_argument('--origin', action='append', default=[], help='Origen exacto adicional para pruebas; sin barra final.')
    parser.add_argument('--reset-pairing', action='store_true', help='Genera un nuevo código e invalida los guardados anteriormente.')
    args = parser.parse_args()
    bed = {'width': numeric(args.width, 50, 2500, 'Ancho'), 'height': numeric(args.height, 50, 2500, 'Alto')}
    bridge = Bridge(bed, simulation=not args.usb)
    # Bind first: a second launch must not rotate the running bridge's credential.
    server = make_server(bridge, '', DEFAULT_ORIGINS | set(args.origin))
    try:
        token = load_pairing_token(reset=args.reset_pairing)
        server.pairing_token = token
    except Exception:
        server.server_close()
        raise
    print('LZ K40 M2 · ' + ('USB REAL · experimental' if args.usb else 'SIMULACIÓN · no mueve la máquina'))
    print(f"Cama: {bed['width']} × {bed['height']} mm · Home superior izquierdo")
    print('Código para emparejar Box (se conserva al reiniciar): ' + token)
    print('Deja esta ventana abierta. Ctrl+C cierra el conector.')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        bridge.close()


if __name__ == '__main__':
    main()
