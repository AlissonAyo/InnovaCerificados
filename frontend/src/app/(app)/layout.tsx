'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';
import { Notificaciones } from '@/components/Notificaciones';
import { Role, ROLE_LABEL, useSession } from '@/lib/session';

interface NavItem {
  href: string;
  label: string;
  icon: string;
  roles: Role[];
}

// Solo se listan módulos ya implementados y con backend real.
const NAV: NavItem[] = [
  { href: '/panel', label: 'Inicio', icon: '▦', roles: ['GRADUADO', 'OPERADOR', 'CERTIFICADOR'] },
  { href: '/solicitudes', label: 'Mis solicitudes', icon: '📄', roles: ['GRADUADO'] },
  { href: '/expedientes', label: 'Expedientes', icon: '🗂', roles: ['OPERADOR', 'CERTIFICADOR'] },
  { href: '/registro-oficial', label: 'Registro oficial', icon: '🏛', roles: ['CERTIFICADOR'] },
  { href: '/cuenta/seguridad', label: 'Seguridad de la cuenta', icon: '🔒', roles: ['GRADUADO', 'OPERADOR', 'CERTIFICADOR'] },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const { me, loading, logout } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!me) router.replace('/login');
    else if (!me.mfaVerified) router.replace('/login/mfa');
  }, [loading, me, router]);

  useEffect(() => setMenuOpen(false), [pathname]);

  if (loading || !me?.mfaVerified || !me.role) return null;
  const role = me.role;
  const items = NAV.filter((n) => n.roles.includes(role));
  const current = items.find((n) => pathname.startsWith(n.href));

  async function onLogout() {
    await logout();
    router.replace('/login');
  }

  return (
    <div className="shell">
      <aside className={`sidebar${menuOpen ? ' open' : ''}`} data-tour="sidebar" aria-label="Menú principal">
        <div className="brand">
          <span className="brand-mark">E</span> Certificados ESPE
        </div>
        <div className="nav-section">Menú</div>
        <nav>
          {items.map((n) => (
            <Link key={n.href} href={n.href} className={`nav-link${current?.href === n.href ? ' active' : ''}`} aria-current={current?.href === n.href ? 'page' : undefined}>
              <span aria-hidden="true">{n.icon}</span> {n.label}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <button type="button" className="btn btn-secondary menu-toggle" onClick={() => setMenuOpen((o) => !o)} aria-label="Abrir menú" aria-expanded={menuOpen}>
            ☰
          </button>
          <span className="title">{current?.label ?? ''}</span>
          <span className="spacer" />
          <Notificaciones />
          <div className="user-chip" data-tour="user-chip">
            <span className="avatar" aria-hidden="true">
              {me.fullName.charAt(0)}
            </span>
            <span className="who">
              {me.fullName}
              <small>{me.email}</small>
            </span>
            <span className="role-badge">{ROLE_LABEL[role]}</span>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onLogout} data-tour="logout">
            Cerrar sesión
          </button>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
