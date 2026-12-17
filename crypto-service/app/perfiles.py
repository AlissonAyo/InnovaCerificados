"""Perfiles criptográficos versionados (agilidad criptográfica).

Cada perfil fija algoritmo de firma, hash y la clave del HSM que lo implementa. La lógica académica
solo conoce el código del perfil; cambiar de algoritmo es activar otro perfil, no reescribir el sistema.
Los perfiles poscuánticos (ML-DSA, FIPS 204; SLH-DSA, FIPS 205) se añadirán aquí cuando exista
soporte en el HSM, en PAdES y reconocimiento legal; hoy NO están implementados.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class Perfil:
    codigo: str
    algoritmo: str  # 'RSA' o 'EC'
    parametro: object  # bits RSA o nombre de curva
    hash: str
    key_label: str
    descripcion: str


PERFILES = {
    p.codigo: p
    for p in [
        Perfil('PADES-RSA3072-SHA256-V1', 'RSA', 3072, 'sha256', 'firma-rsa3072-v1', 'PAdES B-T, RSA 3072 bits, SHA-256'),
        Perfil('PADES-ECDSA-P256-SHA256-V1', 'EC', 'secp256r1', 'sha256', 'firma-ecp256-v1', 'PAdES B-T, ECDSA P-256, SHA-256'),
    ]
}
