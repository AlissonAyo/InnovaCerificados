import { Verificador } from '@/components/Verificador';

export const metadata = { title: 'Verificador de documentos' };

// Destino del QR: carga el código y consulta el registro (el QR no prueba autenticidad por sí mismo).
export default async function VerificarCodigoPage({ params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await params;
  return <Verificador codigoInicial={codigo} />;
}
