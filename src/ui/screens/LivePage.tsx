import { ChevronRight, RefreshCw, Tv } from 'lucide-react';
import { pluralize } from '../../domain/format';
import type { CatalogItemRecord, GroupRecord, ListRecord } from '../../domain/models';
import { useCatalogStore } from '../../state/catalogStore';
import { useCatalogGroups, usePagedItems } from '../../state/catalogHooks';
import { favoriteInputFromItem } from '../../state/libraryActions';
import { useFavoriteKeys } from '../../state/libraryHooks';
import { usePlayerStore } from '../../state/playerStore';
import { useFavoriteToggle } from '../../state/useFavoriteToggle';
import { FavoriteButton } from '../components/FavoriteButton';
import { LazyImage } from '../components/LazyImage';
import { CategoryChips, CategoryPanel } from '../catalog/CategoryNav';
import { CatalogShell } from '../catalog/CatalogShell';
import { CatalogToolbar } from '../catalog/CatalogToolbar';
import { LoadMoreSentinel } from '../catalog/LoadMoreSentinel';
import { useCatalogUrlState } from '../catalog/useCatalogUrlState';

export function LivePage() {
  return (
    <CatalogShell
      kind="live"
      eyebrow="Directo"
      title="Canales en directo"
      subtitle="Tu parrilla, tal y como viene en tu lista activa."
    >
      {({ list, generation }) => <LiveCatalog list={list} generation={generation} />}
    </CatalogShell>
  );
}

function ChannelLogo({ item, size = 'md' }: { item: CatalogItemRecord; size?: 'sm' | 'md' | 'lg' }) {
  const initial = (item.name.trim()[0] ?? 'T').toUpperCase();
  return (
    <span className={`channel-logo channel-logo--${size}`}>
      <LazyImage
        src={item.logo}
        alt=""
        variant="logo"
        fallback={<span className="channel-initial">{initial}</span>}
      />
    </span>
  );
}

function LiveCatalog({ list, generation }: { list: ListRecord; generation: string }) {
  const { groups, loading: groupsLoading, error: groupsError } = useCatalogGroups(
    list.id,
    generation,
    'live',
  );
  const { selectedGroup, selectGroup } = useCatalogUrlState(groups, groupsLoading);
  const viewMode = useCatalogStore((state) => state.viewModes.live);
  const setViewMode = useCatalogStore((state) => state.setViewMode);
  const openOverride = useCatalogStore((state) => state.openOverride);
  const bumpVersion = useCatalogStore((state) => state.bumpVersion);
  const openLive = usePlayerStore((state) => state.openLive);
  const favoriteKeys = useFavoriteKeys(list.id);
  const toggleFavorite = useFavoriteToggle(list);

  const handleFavorite = (item: CatalogItemRecord): void => {
    void toggleFavorite(favoriteInputFromItem(item));
  };

  const playChannel = (item: CatalogItemRecord): void => {
    openLive({
      list,
      groupId: selectedGroup?.id ?? null,
      groupName: selectedGroup?.name ?? 'Todos los canales',
      item,
    });
  };

  const pageSize = viewMode === 'grid' ? 48 : 60;
  const page = usePagedItems({
    listId: list.id,
    generation,
    kind: 'live',
    groupId: selectedGroup?.id ?? null,
    pageSize,
    enabled: !groupsLoading && !groupsError,
  });

  const total = selectedGroup ? selectedGroup.count : list.counts.live;

  const handleSelectGroup = (key: string | null): void => {
    selectGroup(key);
    window.scrollTo({ top: 0 });
  };

  const handleEditGroup = (group: GroupRecord): void => {
    openOverride({
      listId: list.id,
      groupKey: group.key,
      groupName: group.name,
      kind: 'live',
      count: group.count,
    });
  };

  if (groupsError) {
    return (
      <div className="empty-panel empty-panel--compact" role="alert">
        <span className="empty-icon empty-icon--error">
          <Tv size={22} aria-hidden="true" />
        </span>
        <h2 className="empty-title">No se pudieron cargar las categorías</h2>
        <p className="empty-text">{groupsError}</p>
        <button type="button" className="btn btn--secondary btn--sm" onClick={bumpVersion}>
          <RefreshCw size={15} aria-hidden="true" />
          Reintentar
        </button>
      </div>
    );
  }

  if (!groupsLoading && groups.length === 0) {
    return (
      <div className="empty-panel">
        <span className="empty-icon">
          <Tv size={24} aria-hidden="true" />
        </span>
        <h2 className="empty-title">No hay canales en directo en esta lista</h2>
        <p className="empty-text">
          Esta lista no tiene canales clasificados como Directo. Puedes actualizarla o revisar la
          clasificación de sus grupos.
        </p>
      </div>
    );
  }

  return (
    <div className="catalog-layout">
      <CategoryPanel
        groups={groups}
        totalCount={list.counts.live}
        selectedKey={selectedGroup?.key ?? null}
        loading={groupsLoading}
        onSelect={handleSelectGroup}
        onEdit={handleEditGroup}
      />

      <section className="catalog-content" aria-label="Canales en directo">
        <CategoryChips
          groups={groups}
          totalCount={list.counts.live}
          selectedKey={selectedGroup?.key ?? null}
          loading={groupsLoading}
          onSelect={handleSelectGroup}
        />

        <CatalogToolbar
          title={selectedGroup ? selectedGroup.name : 'Todos los canales'}
          countLabel={pluralize(total, 'canal', 'canales')}
          viewMode={viewMode}
          onViewMode={(mode) => setViewMode('live', mode)}
          selectedGroup={selectedGroup}
          onOverride={selectedGroup ? () => handleEditGroup(selectedGroup) : undefined}
        />

        {page.loading ? (
            viewMode === 'grid' ? (
              <div className="channel-grid" aria-hidden="true">
                {Array.from({ length: 12 }).map((_, index) => (
                  <div key={index} className="skeleton skeleton-channel-card" />
                ))}
              </div>
            ) : (
              <div className="channel-list" aria-hidden="true">
                {Array.from({ length: 8 }).map((_, index) => (
                  <div key={index} className="skeleton skeleton-channel-row" />
                ))}
              </div>
            )
          ) : page.error ? (
            <div className="empty-panel empty-panel--compact" role="alert">
              <span className="empty-icon empty-icon--error">
                <Tv size={22} aria-hidden="true" />
              </span>
              <h2 className="empty-title">No se pudieron cargar los canales</h2>
              <p className="empty-text">{page.error}</p>
              <button type="button" className="btn btn--secondary btn--sm" onClick={bumpVersion}>
                <RefreshCw size={15} aria-hidden="true" />
                Reintentar
              </button>
            </div>
          ) : page.records.length === 0 ? (
            <div className="empty-panel empty-panel--compact">
              <h2 className="empty-title">No hay canales en esta categoría</h2>
              <p className="empty-text">Prueba con otro grupo o actualiza la lista.</p>
            </div>
          ) : (
            <>
              {viewMode === 'grid' ? (
                <div className="channel-grid" data-testid="channel-grid">
                  {page.records.map((item) => (
                    <div key={item.id} className="channel-card-wrap">
                      <button
                        type="button"
                        className="channel-card"
                        onClick={() => playChannel(item)}
                        data-testid="channel-card"
                        data-name={item.name}
                      >
                        <ChannelLogo item={item} size="lg" />
                        <span className="channel-card-name">{item.name}</span>
                        <span className="channel-card-group">{item.groupName}</span>
                      </button>
                      <FavoriteButton
                        active={favoriteKeys.has(item.stableKey)}
                        onToggle={() => handleFavorite(item)}
                        labelAdd={`Añadir ${item.name} a favoritos`}
                        labelRemove={`Quitar ${item.name} de favoritos`}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="channel-list" data-testid="channel-list">
                  {page.records.map((item) => (
                    <div key={item.id} className="channel-row-wrap">
                      <button
                        type="button"
                        className="channel-row"
                        onClick={() => playChannel(item)}
                        data-testid="channel-row"
                        data-name={item.name}
                      >
                        <ChannelLogo item={item} />
                        <span className="channel-row-text">
                          <span className="channel-row-name">{item.name}</span>
                          <span className="channel-row-group">{item.groupName}</span>
                        </span>
                        <span className="channel-row-badge">
                          <span className="live-dot" aria-hidden="true" />
                          Directo
                        </span>
                        <ChevronRight size={18} className="channel-row-chevron" aria-hidden="true" />
                      </button>
                      <FavoriteButton
                        variant="row"
                        active={favoriteKeys.has(item.stableKey)}
                        onToggle={() => handleFavorite(item)}
                        labelAdd={`Añadir ${item.name} a favoritos`}
                        labelRemove={`Quitar ${item.name} de favoritos`}
                      />
                    </div>
                  ))}
                </div>
              )}
              <LoadMoreSentinel
                hasMore={page.hasMore}
                loadingMore={page.loadingMore}
                error={page.loadMoreError}
                onLoadMore={page.loadMore}
                shown={page.records.length}
                total={total}
                showEndHint={total > pageSize}
              />
            </>
        )}
      </section>
    </div>
  );
}
