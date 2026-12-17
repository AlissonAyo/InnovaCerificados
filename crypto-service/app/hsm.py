"""HSM de laboratorio (SoftHSM2 vía PKCS#11).

Las claves privadas de firma se generan DENTRO del token como no extraíbles y sensibles:
ningún proceso puede leerlas, solo pedir firmas. En producción se usa un HSM certificado (FIPS 140-3).
"""
import json
import os
import subprocess
import threading
from pathlib import Path

import pkcs11
from pkcs11 import Attribute, KeyType, ObjectClass
from pkcs11.util.ec import encode_ec_public_key, encode_named_curve_parameters
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import load_der_public_key

from .perfiles import PERFILES

LIB = '/usr/lib/softhsm/libsofthsm2.so'
TOKEN_LABEL = 'LAB-CERTIFICADOS'
DATA = Path('/data')
_lock = threading.Lock()


def _pin() -> str:
    pin = os.environ.get('SOFTHSM_PIN', '')
    if len(pin) < 8:
        raise RuntimeError('SOFTHSM_PIN no definido o demasiado corto')
    return pin


GENERACIONES = DATA / 'pki' / 'generaciones.json'


def _generaciones():
    return json.loads(GENERACIONES.read_text()) if GENERACIONES.exists() else {}


def generacion(perfil) -> int:
    return _generaciones().get(perfil.codigo, 1)


def etiqueta(perfil, gen=None) -> str:
    """Etiqueta de la clave en el HSM para una generación (la 1 conserva la etiqueta original)."""
    n = gen or generacion(perfil)
    return perfil.key_label if n == 1 else f'{perfil.key_label}-g{n}'


def rotar(perfil) -> str:
    """Genera una clave NUEVA en el HSM (no extraíble) y la deja como generación activa."""
    nueva = generacion(perfil) + 1
    with _lock, sesion() as s:
        _generar(s, perfil, etiqueta(perfil, nueva))
    g = _generaciones()
    g[perfil.codigo] = nueva
    GENERACIONES.parent.mkdir(parents=True, exist_ok=True)
    GENERACIONES.write_text(json.dumps(g))
    return etiqueta(perfil, nueva)


def inicializar():
    """Crea el token y las claves de los perfiles si no existen (idempotente)."""
    tokens = DATA / 'softhsm-tokens'
    tokens.mkdir(parents=True, exist_ok=True)
    conf = DATA / 'softhsm2.conf'
    if not conf.exists():
        conf.write_text(f'directories.tokendir = {tokens}\nobjectstore.backend = file\nlog.level = ERROR\n')
    lib = pkcs11.lib(LIB)
    if not any(t.label == TOKEN_LABEL for t in lib.get_tokens()):
        so_pin = os.environ.get('SOFTHSM_SO_PIN', '')
        if len(so_pin) < 8:
            raise RuntimeError('SOFTHSM_SO_PIN no definido o demasiado corto')
        subprocess.run(
            ['softhsm2-util', '--init-token', '--free', '--label', TOKEN_LABEL, '--so-pin', so_pin, '--pin', _pin()],
            check=True, capture_output=True,
        )
        lib.reinitialize()
    with sesion() as s:
        for perfil in PERFILES.values():
            if _buscar(s, ObjectClass.PRIVATE_KEY, etiqueta(perfil)) is None:
                _generar(s, perfil, etiqueta(perfil))


def sesion():
    token = pkcs11.lib(LIB).get_token(token_label=TOKEN_LABEL)
    return token.open(user_pin=_pin(), rw=True)


def _buscar(s, cls, label):
    objs = list(s.get_objects({Attribute.CLASS: cls, Attribute.LABEL: label}))
    return objs[0] if objs else None


def _generar(s, perfil, label):
    privado = {Attribute.SENSITIVE: True, Attribute.EXTRACTABLE: False, Attribute.SIGN: True, Attribute.TOKEN: True}
    publico = {Attribute.VERIFY: True, Attribute.TOKEN: True}
    if perfil.algoritmo == 'RSA':
        s.generate_keypair(KeyType.RSA, perfil.parametro, label=label, store=True,
                           public_template=publico, private_template=privado)
    else:
        params = s.create_domain_parameters(
            KeyType.EC, {Attribute.EC_PARAMS: encode_named_curve_parameters(perfil.parametro)}, local=True)
        params.generate_keypair(label=label, store=True, public_template=publico, private_template=privado)


def clave_publica(perfil, label=None):
    """Clave pública del perfil (la privada nunca sale del token)."""
    with _lock, sesion() as s:
        pub = _buscar(s, ObjectClass.PUBLIC_KEY, label or etiqueta(perfil))
        if pub is None:
            return None
        if perfil.algoritmo == 'RSA':
            n = int.from_bytes(pub[Attribute.MODULUS], 'big')
            e = int.from_bytes(pub[Attribute.PUBLIC_EXPONENT], 'big')
            return rsa.RSAPublicNumbers(e, n).public_key()
        return load_der_public_key(encode_ec_public_key(pub))


def atributos_clave_privada(perfil):
    """Evidencia de que la clave privada es no extraíble y sensible."""
    with _lock, sesion() as s:
        priv = _buscar(s, ObjectClass.PRIVATE_KEY, etiqueta(perfil))
        if priv is None:
            return None
        return {'extraible': bool(priv[Attribute.EXTRACTABLE]), 'sensible': bool(priv[Attribute.SENSITIVE])}
