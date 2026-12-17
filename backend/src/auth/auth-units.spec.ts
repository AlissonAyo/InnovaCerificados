import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { randomBytes } from 'crypto';
import { canonical, eventHash, GENESIS_HASH } from '../audit/audit.service';
import { decryptString, encryptString } from '../common/crypto/data-encryption';
import { RolesGuard } from '../common/security/guards';
import { hashPassword, passwordPolicyError, verifyPassword } from './password';
import { base32Decode, base32Encode, hotp, verifyTotp } from './totp';

describe('TOTP (RFC 6238)', () => {
  // Vectores oficiales del RFC 6238, anexo B (SHA-1, secreto ASCII "12345678901234567890").
  const secret = Buffer.from('12345678901234567890');
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ])('t=%i → %s (últimos 6 dígitos)', (t, code) => {
    expect(hotp(secret, BigInt(Math.floor(t / 30)))).toBe(code);
  });

  it('base32 ida y vuelta', () => {
    const buf = randomBytes(20);
    expect(base32Decode(base32Encode(buf)).equals(buf)).toBe(true);
  });

  it('acepta ±1 paso y rechaza códigos lejanos o mal formados', () => {
    const b32 = base32Encode(secret);
    const now = 1111111111 * 1000;
    const step = BigInt(Math.floor(1111111111 / 30));
    expect(verifyTotp(b32, hotp(secret, step), now)).toBe(step);
    expect(verifyTotp(b32, hotp(secret, step + 1n), now)).toBe(step + 1n);
    expect(verifyTotp(b32, hotp(secret, step + 3n), now)).toBeNull();
    expect(verifyTotp(b32, '12a456', now)).toBeNull();
  });
});

describe('Contraseñas (scrypt)', () => {
  it('verifica la correcta y rechaza la incorrecta', async () => {
    const h = await hashPassword('ClaveSegura2026x');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('ClaveSegura2026x', h)).toBe(true);
    expect(await verifyPassword('ClaveSegura2026y', h)).toBe(false);
  });

  it('aplica la política mínima', () => {
    expect(passwordPolicyError('corta1A')).not.toBeNull();
    expect(passwordPolicyError('sinmayusculas123')).not.toBeNull();
    expect(passwordPolicyError('ClaveSegura2026x')).toBeNull();
  });
});

describe('Cifrado en reposo (AES-256-GCM)', () => {
  const key = randomBytes(32);
  it('descifra lo cifrado y detecta manipulación', () => {
    const box = encryptString('JBSWY3DPEHPK3PXP', key);
    expect(box).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decryptString(box, key)).toBe('JBSWY3DPEHPK3PXP');
    const parts = box.split('.');
    const ct = Buffer.from(parts[3], 'base64url');
    ct[0] ^= 1;
    parts[3] = ct.toString('base64url');
    expect(() => decryptString(parts.join('.'), key)).toThrow();
  });

  it('falla con otra clave', () => {
    expect(() => decryptString(encryptString('x', key), randomBytes(32))).toThrow();
  });
});

describe('Cadena de auditoría', () => {
  const base = { at: new Date('2026-12-16T00:00:00Z'), actorId: null, action: 'A', entityType: null, entityId: null, ip: null, details: { b: 1, a: 2 } };
  it('la serialización canónica no depende del orden de claves', () => {
    expect(canonical({ b: 1, a: 2 })).toBe(canonical({ a: 2, b: 1 }));
  });
  it('cualquier cambio en el evento cambia el hash', () => {
    const h = eventHash(GENESIS_HASH, base);
    expect(eventHash(GENESIS_HASH, { ...base, action: 'B' })).not.toBe(h);
    expect(eventHash('1'.repeat(64), base)).not.toBe(h);
  });
});

describe('RolesGuard', () => {
  const ctx = (role?: string): ExecutionContext =>
    ({
      getHandler: () => null,
      getClass: () => null,
      switchToHttp: () => ({ getRequest: () => ({ session: role ? { role } : undefined }) }),
    }) as unknown as ExecutionContext;
  const guard = (roles?: string[]) => new RolesGuard({ getAllAndOverride: () => roles } as unknown as Reflector);

  it('permite el rol autorizado', () => {
    expect(guard(['CERTIFICADOR']).canActivate(ctx('CERTIFICADOR'))).toBe(true);
  });
  it('bloquea a un usuario sin permisos (operador en ruta de certificador)', () => {
    expect(() => guard(['CERTIFICADOR']).canActivate(ctx('OPERADOR'))).toThrow(ForbiddenException);
  });
  it('bloquea si no hay sesión', () => {
    expect(() => guard(['GRADUADO']).canActivate(ctx())).toThrow(ForbiddenException);
  });
});
