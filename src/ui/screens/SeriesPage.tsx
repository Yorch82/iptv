import { useSearchParams } from 'react-router-dom';
import { ChevronRight, MonitorPlay, RefreshCw } from 'lucide-react';
import { pluralize, shortYear } from '../../domain/format';
import type { GroupRecord, ListRecord, SeriesRecord } from '../../domain/models';
import { useCatalogStore } from '../../state/catalogStore';
import { useCatalogGroups, usePagedSeries } from '../../state/catalogHooks';
import { favoriteInputFromSeries } from '../../state/libraryActions';
import { useFavoriteKeys } from '../../state/libraryHooks';
import { useFavoriteToggle } from '../../state/useFavoriteToggle';
import { FavoriteButton } from '../components/FavoriteButton';
import { LazyImage } from '../components/LazyImage';
import { CategoryChips, CategoryPanel } from '../catalog/CategoryNav';
import { CatalogShell } from '../catalog/CatalogShell';
import { CatalogToolbar } from '../catalog/CatalogToolbar';
import { LoadMoreSentinel } from '../catalog/LoadMoreSentinel';
import { SeriesDetail } from '../catalog/SeriesDetail';
import { useCatalogUrlState } from '../catalog/useCatalogUrlState';

export function SeriesPage() {
  return (
    <CatalogShell
      kind="series"
      eyebrow="Series"
      title="Series, temporada a temporada"
      subtitle="Elige una serie para explorar sus temporadas y episodios."
    >
      {({ list, generation }) => <SeriesCatalog list={list} generation={generation} />}
    </CatalogShell>
  );
}

function SeriesCatalog({ list, generation }: { list: ListRecord; generation: string }) {
  const [searchParams] = useSearchParams();
  const seriesId = searchParams.get('serie');
  if (seriesId) return <SeriesDetail seriesId={seriesId} list={list} />;
  return <SeriesBrowser list={list} generation={generation} />;
}

function seriesMeta(series: SeriesRecord): string {
  const year = shortYear(series.year);
  const parts: string[] = [];
  if (series.episodeCount > 0) parts.push(pluralize(series.episodeCount, 'episodio', 'episodios'));
  if (year) parts.push(year);
  if (parts.length === 0) {
    const genre = series.genre
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)[0];
    if (genre) parts.push(genre);
  }
  return parts.join(' · ') || 'Serie';
}

function SeriesBrowser({ list, generation }: { list: ListRecord; generation: string }) {
  const { groups, loading: groupsLoading, error: groupsError } = useCatalogGroups(
    list.id,
    generation,
    'series',
  );
  const { selectedGroup, selectGroup, setSearchParams } = useCatalogUrlState(groups, groupsLoading);
  const viewMode = useCatalogStore((state) => state.viewModes.series);
  const setViewMode = useCatalogStore((state) => state.setViewMode);
  const openOverride = useCatalogStore((state) => state.openOverride);
  const bumpVersion = useCatalogStore((state) => state.bumpVersion);
  const favoriteKeys = useFavoriteKeys(list.id);
  const toggleFavorite = useFavoriteToggle(list);

  const handleFavorite = (series: SeriesRecord): void => {
    void toggleFavorite(favoriteInputFromSeries(series));
  };

  const pageSize = viewMode === 'grid' ? 30 : 48;
  const page = usePagedSeries({
    listId: list.id,
    generation,
    groupId: selectedGroup?.id ?? null,
    pageSize,
    enabled: !groupsLoading && !groupsError,
  });
  const total = selectedGroup ? selectedGroup.count : list.counts.series;

  const handleSelectGroup = (key: string | null): void => {
    selectGroup(key);
    window.scrollTo({ top: 0 });
  };

  const handleEditGroup = (group: GroupRecord): void => {
    openOverride({
      listId: list.id,
      groupKey: group.key,
      groupName: group.name,
      kind: 'series',
      count: group.count,
    });
  };

  const openDetail = (series: SeriesRecord): void => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('serie', series.id);
      return next;
    });
    window.scrollTo({ top: 0 });
  };

  if (groupsError) {
    return (
      <div className="empty-panel empty-panel--compact" role="alert">
        <span className="empty-icon empty-icon--error">
          <MonitorPlay size={22} aria-hidden="true" />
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
          <MonitorPlay size={24} aria-hidden="true" />
        </span>
        <h2 className="empty-title">No hay series en esta lista</h2>
        <p className="empty-text">
          No se han detectado series en la lista activa. Puedes actualizarla o corregir la clasificación de
          sus grupos desde Directo o Películas.
        </p>
      </div>
    );
  }

  return (
    <div className="catalog-layout">
      <CategoryPanel
        groups={groups}
        totalCount={list.counts.series}
        selectedKey={selectedGroup?.key ?? null}
        loading={groupsLoading}
        onSelect={handleSelectGroup}
        onEdit={handleEditGroup}
      />

      <section className="catalog-content" aria-label="Series">
        <CategoryChips
          groups={groups}
          totalCount={list.counts.series}
          selectedKey={selectedGroup?.key ?? null}
          loading={groupsLoading}
          onSelect={handleSelectGroup}
        />

        <CatalogToolbar
          title={selectedGroup ? selectedGroup.name : 'Todas las series'}
          countLabel={pluralize(total, 'serie', 'series')}
          viewMode={viewMode}
          onViewMode={(mode) => setViewMode('series', mode)}
          selectedGroup={selectedGroup}
          onOverride={selectedGroup ? () => handleEditGroup(selectedGroup) : undefined}
        />

        {page.loading ? (
          viewMode === 'grid' ? (
            <div className="poster-grid" aria-hidden="true">
              {Array.from({ length: 10 }).map((_, index) => (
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
              <MonitorPlay size={22} aria-hidden="true" />
            </span>
            <h2 className="empty-title">No se pudieron cargar las series</h2>
            <p className="empty-text">{page.error}</p>
            <button type="button" className="btn btn--secondary btn--sm" onClick={bumpVersion}>
              <RefreshCw size={15} aria-hidden="true" />
              Reintentar
            </button>
          </div>
        ) : page.records.length === 0 ? (
          <div className="empty-panel empty-panel--compact">
            <h2 className="empty-title">No hay series en esta categoría</h2>
            <p className="empty-text">Prueba con otro grupo o actualiza la lista.</p>
          </div>
        ) : (
          <>
            {viewMode === 'grid' ? (
              <div className="poster-grid" data-testid="series-grid">
                {page.records.map((series) => (
                  <div key={series.id} className="media-card-wrap">
                    <button
                      type="button"
                      className="media-card"
                      onClick={() => openDetail(series)}
                      data-testid="series-card"
                      data-name={series.name}
                    >
                      <span className="media-card-poster">
                        <LazyImage
                          src={series.cover}
                          alt=""
                          variant="poster"
                          fallback={<MonitorPlay size={30} aria-hidden="true" />}
                        />
                      </span>
                      <span className="media-card-info">
                        <span className="media-card-title">{series.name}</span>
                        <span className="media-card-meta">{seriesMeta(series)}</span>
                      </span>
                    </button>
                    <FavoriteButton
                      active={favoriteKeys.has(series.stableKey)}
                      onToggle={() => handleFavorite(series)}
                      labelAdd={`Añadir ${series.name} a favoritos`}
                      labelRemove={`Quitar ${series.name} de favoritos`}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="media-list" data-testid="series-list">
                {page.records.map((series) => (
                  <div key={series.id} className="media-row-wrap">
                    <button
                      type="button"
                      className="media-row"
                      onClick={() => openDetail(series)}
                      data-testid="series-row"
                      data-name={series.name}
                    >
                      <span className="media-row-poster">
                        <LazyImage
                          src={series.cover}
                          alt=""
                          variant="poster"
                          fallback={<MonitorPlay size={20} aria-hidden="true" />}
                        />
                      </span>
                      <span className="media-row-text">
                        <span className="media-row-title">{series.name}</span>
                        <span className="media-row-meta">
                          {seriesMeta(series)} · {series.groupName}
                        </span>
                      </span>
                      <ChevronRight size={18} className="media-row-chevron" aria-hidden="true" />
                    </button>
                    <FavoriteButton
                      variant="row"
                      active={favoriteKeys.has(series.stableKey)}
                      onToggle={() => handleFavorite(series)}
                      labelAdd={`Añadir ${series.name} a favoritos`}
                      labelRemove={`Quitar ${series.name} de favoritos`}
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
