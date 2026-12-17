import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { useListsStore } from './state/listsStore';
import { useVaultStore } from './state/vaultStore';
import { LogoMark } from './ui/components/Logo';
import { Toasts } from './ui/components/Toasts';
import { AppShell } from './ui/layout/AppShell';
import { GroupOverrideDialog } from './ui/catalog/GroupOverrideDialog';
import { PlayerOverlay } from './ui/player/PlayerOverlay';
import { ListFormModal } from './ui/modals/ListFormModal';
import { VaultModal } from './ui/modals/VaultModal';
import { FavoritesScreen } from './ui/screens/FavoritesScreen';
import { LivePage } from './ui/screens/LivePage';
import { MoviesPage } from './ui/screens/MoviesPage';
import { SearchPage } from './ui/screens/SearchPage';
import { SeriesPage } from './ui/screens/SeriesPage';
import { SettingsScreen } from './ui/screens/SettingsScreen';

function BootScreen() {
  return (
    <div className="boot-screen" role="status" aria-live="polite">
      <LogoMark size={52} />
      <p className="boot-title">Butaca</p>
      <p className="boot-text">
        <Loader2 size={16} className="spin" aria-hidden="true" />
        Abriendo tu catálogo local…
      </p>
    </div>
  );
}

function FatalScreen({ message }: { message: string }) {
  return (
    <div className="boot-screen">
      <div className="boot-error" role="alert">
        <span className="empty-icon empty-icon--error">
          <AlertTriangle size={24} aria-hidden="true" />
        </span>
        <h1>No se pudo abrir Butaca</h1>
        <p>{message}</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
          <RefreshCw size={16} aria-hidden="true" />
          Recargar
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const initialized = useListsStore((state) => state.initialized);
  const fatalError = useListsStore((state) => state.fatalError);
  const initLists = useListsStore((state) => state.init);
  const initVault = useVaultStore((state) => state.init);

  useEffect(() => {
    void initLists();
    void initVault();
  }, [initLists, initVault]);

  if (!initialized) return <BootScreen />;
  if (fatalError) return <FatalScreen message={fatalError} />;

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Navigate to="/directo" replace />} />
          <Route path="/directo" element={<LivePage />} />
          <Route path="/peliculas" element={<MoviesPage />} />
          <Route path="/series" element={<SeriesPage />} />
          <Route path="/favoritos" element={<FavoritesScreen />} />
          <Route path="/buscar" element={<SearchPage />} />
          <Route path="/ajustes" element={<SettingsScreen />} />
          <Route path="*" element={<Navigate to="/directo" replace />} />
        </Route>
      </Routes>
      <ListFormModal />
      <GroupOverrideDialog />
      <PlayerOverlay />
      <VaultModal />
      <Toasts />
    </BrowserRouter>
  );
}
