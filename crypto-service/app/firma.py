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
        signer = PKCS11Signer(s, key_label=perfil.key_label, signing_cert=_asn1(cert), other_certs_to_pull=None,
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
