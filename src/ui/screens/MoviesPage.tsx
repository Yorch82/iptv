import { useSearchParams } from 'react-router-dom';
import { ChevronRight, Clapperboard, RefreshCw } from 'lucide-react';
import {
  extractYearFromName,
  pluralize,
} from '../../domain/format';
import type { CatalogItemRecord, GroupRecord, ListRecord } from '../../domain/models';
import { useCatalogStore } from '../../state/catalogStore';
import { useCatalogGroups, usePagedItems } from '../../state/catalogHooks';
import { favoriteInputFromItem } from '../../state/libraryActions';
import { useFavoriteKeys } from '../../state/libraryHooks';
import { useFavoriteToggle } from '../../state/useFavoriteToggle';
import { FavoriteButton } from '../components/FavoriteButton';
import { LazyImage } from '../components/LazyImage';
import { CategoryChips, CategoryPanel } from '../catalog/CategoryNav';
import { CatalogShell } from '../catalog/CatalogShell';
import { CatalogToolbar } from '../catalog/CatalogToolbar';
import { LoadMoreSentinel } from '../catalog/LoadMoreSentinel';
import { MovieDetail } from '../catalog/MovieDetail';
import { useCatalogUrlState } from '../catalog/useCatalogUrlState';

export function MoviesPage() {
  return (
    <CatalogShell
      kind="movie"
      eyebrow="Películas"
      title="Películas para esta noche"
      subtitle="Explora tu videoteca por categorías y abre la ficha de cada título."
    >
      {({ list, generation }) => <MoviesCatalog list={list} generation={generation} />}
    </CatalogShell>
  );
}

function MoviesCatalog({ list, generation }: { list: ListRecord; generation: string }) {
  const [searchParams] = useSearchParams();
  const itemId = searchParams.get('item');
  if (itemId) return <MovieDetail itemId={itemId} list={list} generation={generation} />;
  return <MoviesBrowser list={list} generation={generation} />;
}

function movieMeta(item: CatalogItemRecord): string {
  const year = extractYearFromName(item.name);
  return [year, item.rating].filter(Boolean).join(' · ');
}

function MoviesBrowser({ list, generation }: { list: ListRecord; generation: string }) {
  const { groups, loading: groupsLoading, error: groupsError } = useCatalogGroups(
    list.id,
    generation,
    'movie',
  );
  const { selectedGroup, selectGroup, setSearchParams } = useCatalogUrlState(groups, groupsLoading);
  const viewMode = useCatalogStore((state) => state.viewModes.movie);
  const setViewMode = useCatalogStore((state) => state.setViewMode);
  const openOverride = useCatalogStore((state) => state.openOverride);
  const bumpVersion = useCatalogStore((state) => state.bumpVersion);
  const favoriteKeys = useFavoriteKeys(list.id);
  const toggleFavorite = useFavoriteToggle(list);

  const handleFavorite = (item: CatalogItemRecord): void => {
    void toggleFavorite(favoriteInputFromItem(item));
  };

  const pageSize = viewMode === 'grid' ? 36 : 48;
  const page = usePagedItems({
    listId: list.id,
    generation,
    kind: 'movie',
    groupId: selectedGroup?.id ?? null,
    pageSize,
    enabled: !groupsLoading && !groupsError,
  });
  const total = selectedGroup ? selectedGroup.count : list.counts.movies;

  const handleSelectGroup = (key: string | null): void => {
    selectGroup(key);
    window.scrollTo({ top: 0 });
  };

  const handleEditGroup = (group: GroupRecord): void => {
    openOverride({
      listId: list.id,
      groupKey: group.key,
      groupName: group.name,
      kind: 'movie',
      count: group.count,
    });
  };

  const openDetail = (item: CatalogItemRecord): void => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('item', item.id);
      return next;
    });
    window.scrollTo({ top: 0 });
  };

  if (groupsError) {
    return (
      <div className="empty-panel empty-panel--compact" role="alert">
        <span className="empty-icon empty-icon--error">
          <Clapperboard size={22} aria-hidden="true" />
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
          <Clapperboard size={24} aria-hidden="true" />
        </span>
        <h2 className="empty-title">No hay películas en esta lista</h2>
        <p className="empty-text">
          No se han detectado películas en la lista activa. Puedes actualizarla o corregir la clasificación
          de sus grupos desde Directo o Series.
        </p>
      </div>
    );
  }

  return (
    <div className="catalog-layout">
      <CategoryPanel
        groups={groups}
        totalCount={list.counts.movies}
        selectedKey={selectedGroup?.key ?? null}
        loading={groupsLoading}
        onSelect={handleSelectGroup}
        onEdit={handleEditGroup}
      />

      <section className="catalog-content" aria-label="Películas">
        <CategoryChips
          groups={groups}
          totalCount={list.counts.movies}
          selectedKey={selectedGroup?.key ?? null}
          loading={groupsLoading}
          onSelect={handleSelectGroup}
        />

        <CatalogToolbar
          title={selectedGroup ? selectedGroup.name : 'Todas las películas'}
          countLabel={pluralize(total, 'película', 'películas')}
          viewMode={viewMode}
          onViewMode={(mode) => setViewMode('movie', mode)}
          selectedGroup={selectedGroup}
          onOverride={selectedGroup ? () => handleEditGroup(selectedGroup) : undefined}
        />

        {page.loading ? (
          viewMode === 'grid' ? (
            <div className="poster-grid" aria-hidden="true">
              {Array.from({ length: 12 }).map((_, index) => (
                <div key={index} className="skeleton skeleton-poster-card" />
              ))}
            </div>
          ) : (
            <div className="media-list" aria-hidden="true">
              {Array.from({ length: 8 }).map((_, index) => (
                <div key={index} className="skeleton skeleton-media-row" />
              ))}
            </div>
          )
        ) : page.error ? (
          <div className="empty-panel empty-panel--compact" role="alert">
            <span className="empty-icon empty-icon--error">
              <Clapperboard size={22} aria-hidden="true" />
            </span>
            <h2 className="empty-title">No se pudieron cargar las películas</h2>
            <p className="empty-text">{page.error}</p>
            <button type="button" className="btn btn--secondary btn--sm" onClick={bumpVersion}>
              <RefreshCw size={15} aria-hidden="true" />
              Reintentar
            </button>
          </div>
        ) : page.records.length === 0 ? (
          <div className="empty-panel empty-panel--compact">
            <h2 className="empty-title">No hay películas en esta categoría</h2>
            <p className="empty-text">Prueba con otro grupo o actualiza la lista.</p>
          </div>
        ) : (
          <>
            {viewMode === 'grid' ? (
              <div className="poster-grid" data-testid="movie-grid">
                {page.records.map((item) => (
                  <div key={item.id} className="media-card-wrap">
                    <button
                      type="button"
                      className="media-card"
                      onClick={() => openDetail(item)}
                      data-testid="movie-card"
                      data-name={item.name}
                    >
                      <span className="media-card-poster">
                        <LazyImage
                          src={item.logo}
                          alt=""
                          variant="poster"
                          fallback={<Clapperboard size={30} aria-hidden="true" />}
                        />
                      </span>
                      <span className="media-card-info">
                        <span className="media-card-title">{item.name}</span>
                        <span className="media-card-meta">{movieMeta(item) || item.groupName}</span>
                      </span>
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
              <div className="media-list" data-testid="movie-list">
                {page.records.map((item) => (
                  <div key={item.id} className="media-row-wrap">
                    <button
                      type="button"
                      className="media-row"
                      onClick={() => openDetail(item)}
                      data-testid="movie-row"
                      data-name={item.name}
                    >
                      <span className="media-row-poster">
                        <LazyImage
                          src={item.logo}
                          alt=""
                          variant="poster"
                          fallback={<Clapperboard size={20} aria-hidden="true" />}
                        />
                      </span>
                      <span className="media-row-text">
                        <span className="media-row-title">{item.name}</span>
                        <span className="media-row-meta">
                          {[movieMeta(item), item.groupName].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <ChevronRight size={18} className="media-row-chevron" aria-hidden="true" />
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
