import { randomBytes } from 'crypto';
import { base32Encode } from '../auth/totp';

/** Identificador opaco de 128 bits para el QR (no deriva de datos personales ni del expediente). */
export function nuevoCodigoVerificacion() {
  return base32Encode(randomBytes(16)).slice(0, 26);
}
