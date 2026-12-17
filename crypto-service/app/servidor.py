"""API interna del servicio criptográfico (solo la invoca el backend).

Autenticación entre servicios con token compartido (laboratorio). Pendiente: mTLS como en el diagrama de red.
"""
import base64
import hmac
import json
import os
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from cryptography.hazmat.primitives import serialization

from . import firma, hsm, pki, tsa
from .perfiles import PERFILES

TOKEN = os.environ.get('CRYPTO_SERVICE_TOKEN', '')
MAX_BODY = 20 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    server_version = 'cripto'
    sys_version = ''

    def log_message(self, fmt, *args):  # registro mínimo, sin contenido de documentos
        print(f'{self.command} {self.path.split("?")[0]} -> {args[1] if len(args) > 1 else ""}')

    def _json(self, code, body):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _bin(self, code, ctype, data):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _autorizado(self):
        recibido = self.headers.get('X-Servicio-Token', '')
        return bool(TOKEN) and hmac.compare_digest(recibido.encode(), TOKEN.encode())

    def _body(self):
        n = int(self.headers.get('Content-Length', '0'))
        if n > MAX_BODY:
            raise ValueError('Cuerpo demasiado grande')
        return self.rfile.read(n)

    def do_GET(self):
        try:
            if self.path == '/pki/ca':
                return self._bin(200, 'application/x-pem-file', pki.cert_ca().public_bytes(serialization.Encoding.PEM))
            if self.path == '/pki/crl':
                return self._bin(200, 'application/pkix-crl', (pki.PKI / 'ca.crl').read_bytes())
            if not self._autorizado():
                return self._json(401, {'error': 'No autorizado'})
            if self.path == '/salud':
                perfiles = []
                for p in PERFILES.values():
                    ok, motivo = firma.estado_perfil(p.codigo)
                    perfiles.append({'codigo': p.codigo, 'descripcion': p.descripcion, 'operativo': ok, 'motivo': motivo, 'generacion': hsm.generacion(p),
                                     'certificado': pki.info_cert(pki.cert_firma(p)),
                                     'clavePrivada': hsm.atributos_clave_privada(p)})
                return self._json(200, {'ok': True, 'perfiles': perfiles, 'ca': pki.info_cert(pki.cert_ca())})
            return self._json(404, {'error': 'No encontrado'})
        except Exception:
            traceback.print_exc()
            return self._json(500, {'error': 'Error interno'})

    def do_POST(self):
        try:
            if self.path == '/tsa':
                if self.headers.get('Content-Type') != 'application/timestamp-query':
                    return self._json(415, {'error': 'Tipo de contenido no válido'})
                return self._bin(200, 'application/timestamp-reply', tsa.responder(self._body()))
            if not self._autorizado():
                return self._json(401, {'error': 'No autorizado'})
            if self.path == '/firmar':
                req = json.loads(self._body())
                try:
                    r = firma.firmar(req['perfil'], base64.b64decode(req['pdfBase64']), req.get('razon', ''), req.get('ubicacion', ''))
                except firma.PerfilNoOperativo as e:
                    return self._json(409, {'error': str(e)})
                r['pdfBase64'] = base64.b64encode(r.pop('pdf')).decode()
                return self._json(200, r)
            if self.path == '/firmar-hash':
                req = json.loads(self._body())
                try:
                    return self._json(200, firma.firmar_hash(req['perfil'], req['hashHex']))
                except firma.PerfilNoOperativo as e:
                    return self._json(409, {'error': str(e)})
            if self.path == '/perfiles/probar':
                req = json.loads(self._body())
                try:
                    return self._json(200, firma.probar_perfil(req['perfil']))
                except firma.PerfilNoOperativo as e:
                    return self._json(409, {'error': str(e)})
            if self.path == '/claves/revocar':
                req = json.loads(self._body())
                perfil = PERFILES[req['perfil']]
                serie = pki.revocar(pki.cert_firma(perfil))
                print(f'Clave revocada: {perfil.codigo} serie {serie} motivo={req.get("motivo", "")[:200]}')
                return self._json(200, {'perfil': perfil.codigo, 'certificadoRevocado': serie})
            if self.path == '/claves/rotar':
                req = json.loads(self._body())
                perfil = PERFILES[req['perfil']]
                anterior = pki.cert_firma(perfil)
                label = hsm.rotar(perfil)
                nuevo = pki.emitir_cert_firma(perfil)
                return self._json(200, {
                    'perfil': perfil.codigo, 'generacion': hsm.generacion(perfil), 'etiquetaHsm': label,
                    'certificadoAnterior': format(anterior.serial_number, 'x'), 'certificadoNuevo': pki.info_cert(nuevo),
                })
            if self.path == '/verificar':
                req = json.loads(self._body())
                return self._json(200, firma.verificar(base64.b64decode(req['pdfBase64'])))
            return self._json(404, {'error': 'No encontrado'})
        except (ValueError, KeyError, json.JSONDecodeError):
            return self._json(400, {'error': 'Solicitud inválida'})
        except Exception:
            traceback.print_exc()
            return self._json(500, {'error': 'Error interno'})


def main():
    if len(TOKEN) < 32:
        raise RuntimeError('CRYPTO_SERVICE_TOKEN no definido o demasiado corto (mín. 32)')
    hsm.inicializar()
    pki.inicializar()
    print('Servicio criptográfico de LABORATORIO listo. Perfiles:', ', '.join(PERFILES))
    ThreadingHTTPServer(('0.0.0.0', 8080), Handler).serve_forever()


if __name__ == '__main__':
    main()
