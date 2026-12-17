"""Firma PAdES (B-T: firma + sello de tiempo RFC 3161) con la clave del HSM."""
import hashlib
import threading
from io import BytesIO

from asn1crypto import x509 as asn1_x509
from cryptography.hazmat.primitives import serialization
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.sign import fields, signers
from pyhanko.sign.pkcs11 import PKCS11Signer
from pyhanko.sign.timestamps import HTTPTimeStamper

from . import hsm, pki
from .perfiles import PERFILES

TSA_URL = 'http://127.0.0.1:8080/tsa'
_lock = threading.Lock()  # una sesión PKCS#11 de escritura a la vez


class PerfilNoOperativo(Exception):
    pass


def _asn1(cert):
    return asn1_x509.Certificate.load(cert.public_bytes(serialization.Encoding.DER))


def estado_perfil(codigo):
    """¿Perfil aprobado y clave operativa? (rombo del flujo criptográfico)."""
    perfil = PERFILES.get(codigo)
    if perfil is None:
        return False, 'Perfil criptográfico desconocido'
    attrs = hsm.atributos_clave_privada(perfil)
    if attrs is None:
        return False, 'La clave del perfil no existe en el HSM'
    if attrs['extraible'] or not attrs['sensible']:
        return False, 'La clave del perfil no cumple la política (debe ser no extraíble y sensible)'
    info = pki.info_cert(pki.cert_firma(perfil))
    if info['revocado']:
        return False, 'El certificado de firma del perfil está revocado'
    return True, 'Operativo'


def firmar(codigo, pdf: bytes, razon: str, ubicacion: str):
    ok, motivo = estado_perfil(codigo)
    if not ok:
        raise PerfilNoOperativo(motivo)
    perfil = PERFILES[codigo]
    cert = pki.cert_firma(perfil)
    meta = signers.PdfSignatureMetadata(
        field_name='FirmaInstitucional',
        md_algorithm=perfil.hash,
        subfilter=fields.SigSeedSubFilter.PADES,
        reason=razon,
        location=ubicacion,
    )
    with _lock, hsm.sesion() as s:
        # SoftHSM 2.6 no ofrece CKM_ECDSA_SHA256: para EC, pyHanko calcula el hash y el HSM firma con CKM_ECDSA.
        signer = PKCS11Signer(s, key_label=hsm.etiqueta(perfil), signing_cert=_asn1(cert), other_certs_to_pull=None,
                              ca_chain=[_asn1(pki.cert_ca())], use_raw_mechanism=perfil.algoritmo == 'EC')
        out = signers.sign_pdf(IncrementalPdfFileWriter(BytesIO(pdf)), meta, signer=signer,
                               timestamper=HTTPTimeStamper(TSA_URL))
    firmado = out.getvalue()
    return {
        'pdf': firmado,
        'sha256': hashlib.sha256(firmado).hexdigest(),
        'perfil': perfil.codigo,
        'algoritmo': perfil.algoritmo,
        'hash': perfil.hash,
        'certificado': pki.info_cert(cert),
    }


def firmar_hash(codigo, hash_hex: str):
    """Firma un SHA-256 (p. ej. el último hash de la cadena de auditoría) con la clave del perfil en el HSM."""
    import pkcs11
    from pkcs11 import Mechanism, ObjectClass
    from pkcs11.util.ec import encode_ecdsa_signature

    ok, motivo = estado_perfil(codigo)
    if not ok:
        raise PerfilNoOperativo(motivo)
    perfil = PERFILES[codigo]
    datos = bytes.fromhex(hash_hex)
    if len(datos) != 32:
        raise ValueError('Se espera un SHA-256')
    with _lock, hsm.sesion() as s:
        clave = s.get_key(object_class=ObjectClass.PRIVATE_KEY, label=hsm.etiqueta(perfil))
        if perfil.algoritmo == 'RSA':
            # Firma RSA PKCS#1 v1.5 sobre los datos (el HSM aplica SHA-256).
            firma = clave.sign(datos, mechanism=Mechanism.SHA256_RSA_PKCS)
        else:
            firma = encode_ecdsa_signature(clave.sign(hashlib.sha256(datos).digest(), mechanism=Mechanism.ECDSA))
    cert = pki.cert_firma(perfil)
    return {
        'firmaBase64': __import__('base64').b64encode(firma).decode(),
        'certificadoPem': cert.public_bytes(serialization.Encoding.PEM).decode(),
        'certificadoSerie': format(cert.serial_number, 'x'),
        'perfil': codigo,
    }


def probar_perfil(codigo):
    """Prueba previa a activar un perfil: firma y verifica un PDF sintético (no se guarda)."""
    import time

    pdf = _pdf_sintetico()
    inicio = time.time()
    r = firmar(codigo, pdf, 'Prueba de perfil', 'Laboratorio')
    v = verificar(r['pdf'])
    return {
        'perfil': codigo,
        'firmaOk': True,
        'verificacionOk': bool(v.get('valido')),
        'milisegundos': round((time.time() - inicio) * 1000),
        'certificado': r['certificado'],
    }


def _pdf_sintetico() -> bytes:
    """PDF mínimo válido de una página (sin dependencias adicionales)."""
    objetos = [
        b'<< /Type /Catalog /Pages 2 0 R >>',
        b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>',
    ]
    out = bytearray(b'%PDF-1.7\n')
    offsets = []
    for i, o in enumerate(objetos, 1):
        offsets.append(len(out))
        out += f'{i} 0 obj\n'.encode() + o + b'\nendobj\n'
    xref = len(out)
    out += f'xref\n0 {len(objetos) + 1}\n0000000000 65535 f \n'.encode()
    for off in offsets:
        out += f'{off:010d} 00000 n \n'.encode()
    out += f'trailer\n<< /Size {len(objetos) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode()
    return bytes(out)


def verificar(pdf: bytes):
    """Valida todas las firmas del PDF: integridad, cobertura del archivo completo, confianza en la CA,
    revocación del certificado firmante y sello de tiempo. No confía en nada de lo que diga el PDF."""
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.validation.errors import SignatureValidationError
    from pyhanko.sign.validation import validate_pdf_signature
    from pyhanko_certvalidator import ValidationContext

    try:
        reader = PdfFileReader(BytesIO(pdf), strict=False)
        firmas = reader.embedded_signatures
    except Exception:
        return {'firmado': False, 'motivo': 'El archivo no es un PDF legible'}
    if not firmas:
        return {'firmado': False, 'motivo': 'El documento no contiene firma electrónica'}
    ca = _asn1(pki.cert_ca())
    revocados = pki.revocados()
    resultados = []
    for sig in firmas:
        vc = ValidationContext(trust_roots=[ca], allow_fetching=False)
        try:
            st = validate_pdf_signature(sig, vc)
        except SignatureValidationError as e:
            resultados.append({'campo': sig.field_name, 'valida': False, 'motivo': f'Firma no válida: {e}'})
            continue
        cert = st.signing_cert
        serie = cert.serial_number
        ts = st.timestamp_validity
        cobertura = st.coverage.name if st.coverage is not None else None
        resultados.append({
            'campo': sig.field_name,
            'intacta': bool(st.intact),
            'criptograficamenteValida': bool(st.valid),
            'confiable': bool(st.trusted),
            'cobertura': cobertura,
            'modificacionesPosteriores': cobertura != 'ENTIRE_FILE',
            'certificadoSerie': format(serie, 'x'),
            'certificadoSujeto': cert.subject.human_friendly,
            'certificadoRevocado': serie in revocados,
            'modificacion': st.modification_level.name if st.modification_level is not None else None,
            'algoritmoHash': st.md_algorithm,
            'selloTiempo': {
                'valido': bool(ts.valid and ts.intact),
                'confiable': bool(ts.trusted),
                'fecha': ts.timestamp.isoformat(),
            } if ts is not None else None,
            'valida': bool(st.bottom_line and cobertura == 'ENTIRE_FILE' and serie not in revocados
                           and ts is not None and ts.valid and ts.trusted),
        })
    return {'firmado': True, 'firmas': resultados, 'valido': all(r['valida'] for r in resultados)}
