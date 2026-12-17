import { useEffect } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  Clapperboard,
  Heart,
  LockKeyhole,
  MonitorPlay,
  Moon,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Tv,
  type LucideIcon,
} from 'lucide-react';
import { useListsStore } from '../../state/listsStore';
import { useSpatialNavigation } from '../../state/useSpatialNavigation';
import { useUiStore } from '../../state/uiStore';
import { useVaultStore } from '../../state/vaultStore';
import { Brand } from '../components/Logo';

interface NavDef {
  to: string;
  label: string;
  icon: LucideIcon;
}

const PRIMARY_NAV: NavDef[] = [
  { to: '/directo', label: 'Directo', icon: Tv },
  { to: '/peliculas', label: 'Películas', icon: Clapperboard },
  { to: '/series', label: 'Series', icon: MonitorPlay },
  { to: '/favoritos', label: 'Favoritos', icon: Heart },
];

const SETTINGS_NAV: NavDef = { to: '/ajustes', label: 'Ajustes', icon: Settings };

function ActiveListSelect({ variant }: { variant: 'sidebar' | 'mobile' }) {
  const lists = useListsStore((state) => state.lists);
  const activeListId = useListsStore((state) => state.activeListId);
  const setActiveList = useListsStore((state) => state.setActiveList);
  const selectId = `active-list-${variant}`;

  return (
    <div className={`active-list-select active-list-select--${variant}`}>
      <label htmlFor={selectId} className={variant === 'mobile' ? 'sr-only' : 'active-list-label'}>
        Lista activa
      </label>
      <div className="select-wrap">
        <select
          id={selectId}
          className="select"
          value={activeListId ?? ''}
          onChange={(event) => setActiveList(event.target.value || null)}
          disabled={lists.length === 0}
          data-testid={`active-list-select-${variant}`}
        >
          {lists.length === 0 && <option value="">Sin listas</option>}
          {lists.map((list) => (
            <option key={list.id} value={list.id}>
              {list.name}
            </option>
          ))}
        </select>
        <ChevronDown size={15} className="select-chevron" aria-hidden="true" />
      </div>
    </div>
  );
}

function VaultPill() {
  const initialized = useVaultStore((state) => state.initialized);
  const unlocked = useVaultStore((state) => state.unlocked);
  const ensureUnlocked = useVaultStore((state) => state.ensureUnlocked);
  const navigate = useNavigate();

  const label =
    initialized === false
      ? 'Caja fuerte sin configurar'
      : unlocked
        ? 'Caja fuerte desbloqueada'
        : 'Caja fuerte bloqueada';

  const handleClick = (): void => {
    if (unlocked) {
      navigate('/ajustes');
      return;
    }
    void ensureUnlocked(
      initialized === false
        ? 'Crea una contraseña maestra para guardar tus URLs con token y credenciales Xtream.'
        : 'Desbloquea la caja fuerte para usar tus credenciales cifradas.',
    ).catch(() => undefined);
  };

  return (
    <button
      type="button"
      className={`vault-pill${unlocked ? ' is-open' : ''}`}
      onClick={handleClick}
      title={unlocked ? 'Ir a la caja fuerte en Ajustes' : 'Abrir la caja fuerte'}
      data-testid="vault-pill"
    >
      {unlocked ? <ShieldCheck size={16} aria-hidden="true" /> : <LockKeyhole size={16} aria-hidden="true" />}
      <span>{label}</span>
    </button>
  );
}

function ThemeButton() {
  const resolvedTheme = useUiStore((state) => state.resolvedTheme);
  const setTheme = useUiStore((state) => state.setTheme);
  const next = resolvedTheme === 'dark' ? 'light' : 'dark';

  return (
    <button
      type="button"
      className="theme-btn"
      onClick={() => setTheme(next)}
      aria-label={next === 'light' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
      title={next === 'light' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
      data-testid="theme-quick-toggle"
    >
      {resolvedTheme === 'dark' ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
      <span>{resolvedTheme === 'dark' ? 'Tema oscuro' : 'Tema claro'}</span>
    </button>
  );
}

function navClass({ isActive }: { isActive: boolean }): string {
  return `nav-item${isActive ? ' is-active' : ''}`;
}

export function AppShell() {
  const allNav = [...PRIMARY_NAV, SETTINGS_NAV];
  const navigate = useNavigate();
  const location = useLocation();
  useSpatialNavigation();

  // Atajo global Ctrl/Cmd+K para abrir el buscador (salvo con reproductor o modal abiertos).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      if (
        document.querySelector('[data-testid="player-overlay"]') ||
        document.querySelector('[data-modal-layer]')
      ) {
        return;
      }
      event.preventDefault();
      navigate('/buscar');
      window.setTimeout(() => {
        const input = document.querySelector<HTMLInputElement>('[data-testid="search-input"]');
        if (input) {
          input.focus();
          input.select();
        }
      }, 60);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate]);

  return (
    <div className="app-shell">
      <a href="#contenido" className="skip-link">
        Saltar al contenido
      </a>

      <aside className="sidebar">
        <div className="sidebar-brand">
          <Brand />
        </div>
        <ActiveListSelect variant="sidebar" />
        <button
          type="button"
          className={`sidebar-search${location.pathname === '/buscar' ? ' is-active' : ''}`}
          onClick={() => navigate('/buscar')}
          aria-label="Buscar en tu catálogo"
          data-testid="open-search"
        >
          <Search size={16} aria-hidden="true" />
          <span>Buscar en tu catálogo</span>
          <kbd>Ctrl K</kbd>
        </button>
        <nav className="sidebar-nav" aria-label="Navegación principal">
          <p className="nav-group-label">Explorar</p>
          {PRIMARY_NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className={navClass}>
              <item.icon size={19} aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          ))}
          <p className="nav-group-label nav-group-label--spaced">Sistema</p>
          <NavLink to={SETTINGS_NAV.to} className={navClass}>
            <SETTINGS_NAV.icon size={19} aria-hidden="true" />
            <span>{SETTINGS_NAV.label}</span>
          </NavLink>
        </nav>
        <div className="sidebar-footer">
          <VaultPill />
          <ThemeButton />
        </div>
      </aside>

      <div className="app-content">
        <header className="mobile-header">
          <Brand compact />
          <div className="mobile-header-right">
            <button
              type="button"
              className="icon-btn mobile-search-btn"
              onClick={() => navigate('/buscar')}
              aria-label="Buscar en el catálogo"
              data-testid="open-search-mobile"
            >
              <Search size={20} aria-hidden="true" />
            </button>
            <ActiveListSelect variant="mobile" />
          </div>
        </header>
        <main id="contenido" className="app-main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Navegación inferior">
        {allNav.map((item) => (
          <NavLink key={item.to} to={item.to} className={navClass}>
            <item.icon size={21} aria-hidden="true" />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
