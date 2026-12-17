import { Global, Injectable, Module } from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditInput {
  actorId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  ip?: string | null;
  details?: Record<string, unknown>;
}

export const GENESIS_HASH = '0'.repeat(64);

/** Serialización estable (claves ordenadas) para que el hash sea reproducible. */
export function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .filter((k) => obj[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function eventHash(prevHash: string, e: {
  at: Date; actorId: string | null; action: string; entityType: string | null;
  entityId: string | null; ip: string | null; details: unknown;
}): string {
  const body = canonical({
    at: e.at.toISOString(),
    actorId: e.actorId,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId,
    ip: e.ip,
    details: e.details ?? null,
  });
  return createHash('sha256').update(prevHash).update(body).digest('hex');
}

// Registro de auditoría protegido: cada evento incluye el hash del anterior (cadena),
// y la base de datos rechaza UPDATE/DELETE mediante un trigger (ver migración).
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput, tx?: Prisma.TransactionClient): Promise<void> {
    const run = async (db: Prisma.TransactionClient) => {
      // Serializa las escrituras para que la cadena no se bifurque.
      await db.$executeRaw`SELECT pg_advisory_xact_lock(727001)`;
      const last = await db.auditEvent.findFirst({ orderBy: { seq: 'desc' }, select: { hash: true } });
      const prevHash = last?.hash ?? GENESIS_HASH;
      const at = new Date();
      const data = {
        at,
        actorId: input.actorId ?? null,
        action: input.action,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        ip: input.ip ?? null,
        details: (input.details ?? null) as Prisma.InputJsonValue | null,
      };
      const hash = eventHash(prevHash, data);
      await db.auditEvent.create({
        data: { ...data, details: data.details ?? Prisma.JsonNull, prevHash, hash },
      });
    };
    if (tx) return run(tx);
    await this.prisma.$transaction(run);
  }

  /** Recalcula la cadena completa. Devuelve el primer evento alterado o null si está íntegra. */
  async verifyChain(): Promise<{ ok: boolean; brokenAtSeq: string | null; total: number }> {
    const events = await this.prisma.auditEvent.findMany({ orderBy: { seq: 'asc' } });
    let prev = GENESIS_HASH;
    for (const e of events) {
      const expected = eventHash(prev, e);
      if (e.prevHash !== prev || e.hash !== expected) {
        return { ok: false, brokenAtSeq: e.seq.toString(), total: events.length };
      }
      prev = e.hash;
    }
    return { ok: true, brokenAtSeq: null, total: events.length };
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
