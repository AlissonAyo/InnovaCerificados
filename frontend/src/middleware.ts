import { NextRequest, NextResponse } from 'next/server';

/**
 * Separación de portales (Zona 2 del diagrama de red), con la misma imagen:
 * - PORTAL=verificador → solo el verificador público (/verificar y su API).
 * - PORTAL=tramites    → todo lo demás; /verificar se redirige al portal de verificación.
 */
export const config = {
  runtime: 'nodejs',
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

const esVerificacion = (p: string) => p === '/verificar' || p.startsWith('/verificar/') || p === '/api/verificar' || p.startsWith('/api/verificar/');

export function middleware(req: NextRequest) {
  const portal = process.env.PORTAL ?? 'tramites';
  const { pathname } = req.nextUrl;
  if (portal === 'verificador') {
    if (esVerificacion(pathname)) return NextResponse.next();
    if (pathname === '/') return NextResponse.redirect(new URL('/verificar', req.url));
    return new NextResponse('No encontrado', { status: 404 });
  }
  if (esVerificacion(pathname)) {
    const destino = process.env.PUBLIC_VERIFY_BASE;
    if (destino && pathname.startsWith('/verificar')) return NextResponse.redirect(new URL(pathname, destino));
    if (destino) return new NextResponse('No encontrado', { status: 404 });
  }
  return NextResponse.next();
}
