"""PKI de LABORATORIO: CA raíz de pruebas, certificados de firma (claves en el HSM), certificado TSA y CRL.

Ningún certificado emitido aquí tiene validez legal. En producción, los certificados de firma
los emite una entidad de certificación acreditada y la TSA es externa (RFC 3161).
"""
import datetime as dt
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

from . import hsm
from .perfiles import PERFILES

PKI = Path('/data/pki')
LAB = 'LABORATORIO - SIN VALIDEZ LEGAL'


def _nombre(cn):
    return x509.Name([
        x509.NameAttribute(NameOID.COUNTRY_NAME, 'EC'),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, f'Universidad (entorno de {LAB})'),
        x509.NameAttribute(NameOID.COMMON_NAME, cn),
    ])


def _ahora():
    return dt.datetime.now(dt.timezone.utc)


def _guardar_clave(path, key):
    path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                       serialization.NoEncryption()))
    path.chmod(0o600)


def _cargar_clave(path):
    return serialization.load_pem_private_key(path.read_bytes(), None)


def _cert(path):
    return x509.load_pem_x509_certificate(path.read_bytes())


def _emitir(sujeto, publica, ca_cert, ca_key, dias, extensiones):
    b = (x509.CertificateBuilder()
         .subject_name(sujeto).issuer_name(ca_cert.subject).public_key(publica)
         .serial_number(x509.random_serial_number())
         .not_valid_before(_ahora() - dt.timedelta(minutes=5))
         .not_valid_after(_ahora() + dt.timedelta(days=dias))
         .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
         .add_extension(x509.SubjectKeyIdentifier.from_public_key(publica), critical=False))
    for ext, critica in extensiones:
        b = b.add_extension(ext, critical=critica)
    return b.sign(ca_key, hashes.SHA256())


def inicializar():
    PKI.mkdir(parents=True, exist_ok=True)
    ca_key_p, ca_crt_p = PKI / 'ca.key', PKI / 'ca.crt'
    if not ca_crt_p.exists():
        key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        nombre = _nombre(f'CA Raiz de pruebas - {LAB}')
        cert = (x509.CertificateBuilder().subject_name(nombre).issuer_name(nombre).public_key(key.public_key())
                .serial_number(x509.random_serial_number())
                .not_valid_before(_ahora() - dt.timedelta(minutes=5))
                .not_valid_after(_ahora() + dt.timedelta(days=3650))
                .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
                .add_extension(x509.KeyUsage(digital_signature=False, content_commitment=False, key_encipherment=False,
                                             data_encipherment=False, key_agreement=False, key_cert_sign=True,
                                             crl_sign=True, encipher_only=False, decipher_only=False), critical=True)
                .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
                .sign(key, hashes.SHA256()))
        _guardar_clave(ca_key_p, key)
        ca_crt_p.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    ca_cert, ca_key = _cert(ca_crt_p), _cargar_clave(ca_key_p)

    firma_ku = x509.KeyUsage(digital_signature=True, content_commitment=True, key_encipherment=False,
                             data_encipherment=False, key_agreement=False, key_cert_sign=False, crl_sign=False,
                             encipher_only=False, decipher_only=False)
    for perfil in PERFILES.values():
        emitir_cert_firma(perfil)

    tsa_crt = PKI / 'tsa.crt'
    if not tsa_crt.exists():
        key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        _guardar_clave(PKI / 'tsa.key', key)
        ku = x509.KeyUsage(digital_signature=True, content_commitment=True, key_encipherment=False,
                           data_encipherment=False, key_agreement=False, key_cert_sign=False, crl_sign=False,
                           encipher_only=False, decipher_only=False)
        cert = _emitir(_nombre(f'TSA de pruebas - {LAB}'), key.public_key(), ca_cert, ca_key, 1825,
                       [(x509.BasicConstraints(ca=False, path_length=None), True), (ku, True),
                        (x509.ExtendedKeyUsage([ExtendedKeyUsageOID.TIME_STAMPING]), True)])
        tsa_crt.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
        (PKI / 'tsaserial').write_text('01\n')
    if not (PKI / 'revocados.txt').exists():
        (PKI / 'revocados.txt').write_text('')
    generar_crl()


def emitir_cert_firma(perfil):
    """Certificado de la generación activa de la clave del perfil (idempotente)."""
    label = hsm.etiqueta(perfil)
    path = PKI / f'{label}.crt'
    if path.exists():
        return _cert(path)
    ca_cert, ca_key = _cert(PKI / 'ca.crt'), _cargar_clave(PKI / 'ca.key')
    firma_ku = x509.KeyUsage(digital_signature=True, content_commitment=True, key_encipherment=False,
                             data_encipherment=False, key_agreement=False, key_cert_sign=False, crl_sign=False,
                             encipher_only=False, decipher_only=False)
    gen = hsm.generacion(perfil)
    cert = _emitir(_nombre(f'Firma institucional de pruebas ({perfil.codigo}, generación {gen})'), hsm.clave_publica(perfil, label),
                   ca_cert, ca_key, 730, [(x509.BasicConstraints(ca=False, path_length=None), True), (firma_ku, True)])
    path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return cert


def revocar(cert):
    """Agrega el certificado a la CRL de la CA de pruebas."""
    serie = format(cert.serial_number, 'x')
    actuales = (PKI / 'revocados.txt').read_text().split()
    if serie not in actuales:
        (PKI / 'revocados.txt').write_text('\n'.join(actuales + [serie]) + '\n')
    generar_crl()
    return serie


def generar_crl():
    """CRL de la CA de pruebas con los certificados revocados (revocados.txt: serie hexadecimal por línea)."""
    ca_cert, ca_key = _cert(PKI / 'ca.crt'), _cargar_clave(PKI / 'ca.key')
    b = (x509.CertificateRevocationListBuilder().issuer_name(ca_cert.subject)
         .last_update(_ahora() - dt.timedelta(minutes=1)).next_update(_ahora() + dt.timedelta(days=7)))
    for linea in (PKI / 'revocados.txt').read_text().split():
        b = b.add_revoked_certificate(x509.RevokedCertificateBuilder().serial_number(int(linea, 16))
                                      .revocation_date(_ahora()).build())
    crl = b.sign(ca_key, hashes.SHA256())
    (PKI / 'ca.crl').write_bytes(crl.public_bytes(serialization.Encoding.DER))
    return crl


def revocados():
    return {int(x, 16) for x in (PKI / 'revocados.txt').read_text().split()}


def cert_ca():
    return _cert(PKI / 'ca.crt')


def cert_firma(perfil):
    return _cert(PKI / f'{hsm.etiqueta(perfil)}.crt')


def info_cert(cert):
    return {
        'sujeto': cert.subject.rfc4514_string(),
        'serie': format(cert.serial_number, 'x'),
        'huellaSha256': cert.fingerprint(hashes.SHA256()).hex(),
        'validoDesde': cert.not_valid_before_utc.isoformat(),
        'validoHasta': cert.not_valid_after_utc.isoformat(),
        'revocado': cert.serial_number in revocados(),
    }
