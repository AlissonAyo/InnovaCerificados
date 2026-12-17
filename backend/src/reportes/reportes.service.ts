import { Injectable } from '@nestjs/common';
import { SessionContext } from '../common/security/decorators';
import { PrismaService } from '../prisma/prisma.service';

/** Transparencia de accesos (LOPDP): cada graduado ve quién consultó sus documentos y cuándo. */
@Injectable()
export class ReportesService {
  constructor(private readonly prisma: PrismaService) {}

  async misAccesos(s: SessionContext) {
    const vistas = await this.prisma.documentoVista.findMany({
      where: { documento: { expediente: { graduadoId: s.userId } } },
      orderBy: { inicio: 'desc' },
      take: 100,
      select: {
        inicio: true,
        fin: true,
        paginasVistas: true,
        user: { select: { id: true, fullName: true, role: true } },
        documento: { select: { tipoDocumento: true, version: true, expediente: { select: { codigo: true } } } },
      },
    });
    return vistas.map((v) => ({
      fecha: v.inicio,
      segundos: v.fin ? Math.round((v.fin.getTime() - v.inicio.getTime()) / 1000) : null,
      paginas: v.paginasVistas,
      quien: v.user.id === s.userId ? 'Usted' : v.user.fullName,
      rol: v.user.role,
      documento: `${v.documento.tipoDocumento} v${v.documento.version}`,
      expediente: v.documento.expediente.codigo,
    }));
  }
}
