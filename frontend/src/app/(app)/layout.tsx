'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';
import {
  BarChart3,
  ChevronRight,
  Eye,
  FileText,
  FolderOpen,
  Landmark,
  LayoutDashboard,
  LogOut,
  LucideIcon,
  Menu,
  PanelLeft,
  PenLine,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Marca } from '@/components/Marca';
import { Notificaciones } from '@/components/Notificaciones';
import { Role, ROLE_LABEL, useSession } from '@/lib/session';

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  roles: Role[];
}

// Solo se listan módulos implementados y con backend real; el servidor vuelve a comprobar el rol.
const NAV: NavItem[] = [
  { href: '/panel', label: 'Inicio', icon: LayoutDashboard, roles: ['GRADUADO', 'OPERADOR', 'CERTIFICADOR'] },
  { href: '/solicitudes', label: 'Mis solicitudes', icon: FileText, roles: ['GRADUADO'] },
  { href: '/expedientes', label: 'Expedientes', icon: FolderOpen, roles: ['OPERADOR', 'CERTIFICADOR'] },
  { href: '/cambios', label: 'Cambios pendientes', icon: PenLine, roles: ['OPERADOR', 'CERTIFICADOR'] },
  { href: '/registro-oficial', label: 'Registro oficial', icon: Landmark, roles: ['CERTIFICADOR'] },
  { href: '/reportes', label: 'Reportes', icon: BarChart3, roles: ['CERTIFICADOR'] },
  { href: '/personal', label: 'Personal', icon: Users, roles: ['CERTIFICADOR'] },
  { href: '/mis-accesos', label: 'Accesos a mis datos', icon: Eye, roles: ['GRADUADO'] },
  { href: '/cuenta/seguridad', label: 'Seguridad de la cuenta', icon: ShieldCheck, roles: ['GRADUADO', 'OPERADOR', 'CERTIFICADOR'] },
];

const CLAVE_PLEGADA = 'certificados.menu-plegado';

/** Preferencia del menú plegado: comodidad del navegador; puede no estar disponible. */
function leerPlegada() {
  try {
    return window.localStorage.getItem(CLAVE_PLEGADA) === '1';
  } catch {
    return false;
  }
}

export default function AppLayout({ children }: { children: ReactNode }) {
  const { me, loading, logout } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [movil, setMovil] = useState(false);
  const [plegada, setPlegada] = useState(false);

  useEffect(() => setPlegada(leerPlegada()), []);
  useEffect(() => {
    if (loading) return;
    if (!me) router.replace('/login');
    else if (!me.mfaVerified) router.replace('/login/mfa');
  }, [loading, me, router]);
  useEffect(() => setMovil(false), [pathname]);
  useEffect(() => {
    if (!movil) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMovil(false);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [movil]);

  if (loading || !me?.mfaVerified || !me.role) return null;
  const role = me.role;
  const items = NAV.filter((n) => n.roles.includes(role));
  const actual = items.find((n) => pathname.startsWith(n.href));
  const iniciales = me.fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

  function alternar() {
    setPlegada((v) => {
      try {
        window.localStorage.setItem(CLAVE_PLEGADA, v ? '0' : '1');
      } catch {
        /* almacenamiento bloqueado: no se recuerda */
      }
      return !v;
    });
  }

  async function salir() {
    await logout();
    router.replace('/login');
  }

  return (
    <div className="shell fondo-app">
      <a href="#contenido" className="skip-link">Saltar al contenido principal</a>
      <button type="button" className="menu-movil" onClick={() => setMovil(true)} aria-label="Abrir menú" aria-expanded={movil} aria-controls="menu">
        <Menu size={20} aria-hidden="true" />
      </button>
      {movil && <div className="backdrop-movil" onClick={() => setMovil(false)} aria-hidden="true" />}

      <aside id="menu" className={`sidebar fondo-app${plegada ? ' plegada' : ''}${movil ? ' open' : ''}`} data-tour="sidebar" aria-label="Menú principal">
        <div className="sidebar-top">
          <Link href="/panel" className="marca" aria-label="Inicio"><Marca detalle={false} /></Link>
          {movil ? (
            <button type="button" className="icon-btn" onClick={() => setMovil(false)} aria-label="Cerrar menú">
              <X aria-hidden="true" />
            </button>
          ) : (
            <button type="button" className="icon-btn" onClick={alternar} aria-label={plegada ? 'Expandir menú' : 'Plegar menú'} title={plegada ? 'Expandir menú' : 'Plegar menú'}>
              <PanelLeft aria-hidden="true" />
            </button>
          )}
        </div>
        <nav>
          <ul>
            {items.map((n) => {
              const Icono = n.icon;
              const activo = actual?.href === n.href;
              return (
                <li key={n.href}>
                  <Link href={n.href} className={`nav-link${activo ? ' active' : ''}`} aria-current={activo ? 'page' : undefined} title={plegada ? n.label : undefined}>
                    <Icono aria-hidden="true" />
                    <span className="nav-text">{n.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="sidebar-foot">
          <Notificaciones plegada={plegada} />
          <button type="button" className="nav-link" onClick={salir} data-tour="logout" title={plegada ? 'Cerrar sesión' : undefined}>
            <LogOut aria-hidden="true" />
            <span className="nav-text">Cerrar sesión</span>
          </button>
          <span className="sidebar-label">Cuenta</span>
          <div className="cuenta" data-tour="user-chip">
            <span className="avatar" aria-hidden="true">{iniciales}</span>
            <span className="quien">
              <strong>{me.fullName}</strong>
              <small>{ROLE_LABEL[role]} · {me.email}</small>
            </span>
          </div>
        </div>
      </aside>

      <main id="contenido" className="main" tabIndex={-1}>
        <div className="content">
          <nav className="migas" aria-label="Ruta de navegación">
            <Link href="/panel">Inicio</Link>
            {actual && actual.href !== '/panel' && (
              <>
                <ChevronRight aria-hidden="true" />
                <span aria-current="page">{actual.label}</span>
              </>
            )}
          </nav>
          {children}
        </div>
      </main>
    </div>
  );
}
