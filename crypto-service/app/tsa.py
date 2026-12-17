"""TSA de LABORATORIO (RFC 3161) implementada con `openssl ts` (implementación estándar de OpenSSL).

Recibe una solicitud DER (application/timestamp-query) y devuelve la respuesta DER
(application/timestamp-reply). En producción se usa una TSA acreditada externa.
"""
import subprocess
import tempfile
import threading
from pathlib import Path

from .pki import PKI

_lock = threading.Lock()  # el número de serie se guarda en un archivo compartido

CONFIG = """
[ tsa ]
default_tsa = tsa_lab

[ tsa_lab ]
serial = {pki}/tsaserial
crypto_device = builtin
signer_cert = {pki}/tsa.crt
certs = {pki}/ca.crt
signer_key = {pki}/tsa.key
signer_digest = sha256
# OID de política de ejemplo de la documentación de OpenSSL (solo laboratorio).
default_policy = 1.2.3.4.1
digests = sha256, sha384, sha512
accuracy = secs:1
ordering = yes
tsa_name = yes
ess_cert_id_chain = no
ess_cert_id_alg = sha256
"""


def responder(query_der: bytes) -> bytes:
    with _lock, tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        (t / 'tsa.cnf').write_text(CONFIG.format(pki=PKI))
        (t / 'q.tsq').write_bytes(query_der)
        subprocess.run(
            ['openssl', 'ts', '-reply', '-config', str(t / 'tsa.cnf'), '-queryfile', str(t / 'q.tsq'),
             '-out', str(t / 'r.tsr')],
            check=True, capture_output=True,
        )
        return (t / 'r.tsr').read_bytes()
