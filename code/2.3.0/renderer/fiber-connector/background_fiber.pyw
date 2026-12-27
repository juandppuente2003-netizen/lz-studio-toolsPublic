"""Conector de fibra en segundo plano (lo abre LZ Nest). No abre el USB ni enciende nada al iniciar."""
import sys
import traceback
from fiber_bridge import Engine, home_dir, load_token, make_server


def run():
    folder = home_dir()
    token = load_token(folder)
    engine = Engine(allow_usb=True)
    try:
        server = make_server(engine, token)
    except OSError:
        return  # ya hay uno abierto (el puerto es el candado de instancia única)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        engine._close()


if __name__ == '__main__':
    folder = home_dir()
    folder.mkdir(parents=True, exist_ok=True)
    log = folder / 'connector.log'
    if log.exists() and log.stat().st_size > 1_000_000:
        log.replace(folder / 'connector.previous.log')
    with log.open('a', encoding='utf-8') as stream:
        sys.stdout = sys.stderr = stream
        try:
            run()
        except Exception:
            traceback.print_exc()
