import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentSession, Roles, SessionContext } from '../common/security/decorators';
import { ReportesService } from './reportes.service';

@ApiTags('reportes')
@Controller()
export class ReportesController {
  constructor(private readonly reportes: ReportesService) {}

  /** Indicadores institucionales (Registro y Secretaría). */
  @Roles('CERTIFICADOR')
  @Get('reportes/indicadores')
  indicadores() {
    return this.reportes.indicadores();
  }

  /** Cada graduado ve quién accedió a sus documentos (derecho de acceso, LOPDP). */
  @Roles('GRADUADO')
  @Get('mis-accesos')
  misAccesos(@CurrentSession() s: SessionContext) {
    return this.reportes.misAccesos(s);
  }
}
