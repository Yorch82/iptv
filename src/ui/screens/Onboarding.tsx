import {
  ArrowRight,
  Database,
  FileUp,
  Link2,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { useDialogStore } from '../../state/dialogStore';
import type { SourceType } from '../../domain/models';

interface SourceOption {
  tab: SourceType;
  title: string;
  text: string;
  action: string;
  icon: typeof Link2;
  testId: string;
}

const SOURCE_OPTIONS: SourceOption[] = [
  {
    tab: 'm3u-url',
    title: 'Desde una URL',
    text: 'Una lista M3U / M3U8 alojada en un servidor. La URL se guarda cifrada y puedes actualizarla cuando quieras.',
    action: 'Añadir URL',
    icon: Link2,
    testId: 'onboarding-add-url',
  },
  {
    tab: 'm3u-file',
    title: 'Archivo local',
    text: 'Un archivo .m3u o .m3u8 de tu dispositivo. Se analiza aquí mismo, sin subirlo a ningún servidor.',
    action: 'Elegir archivo',
    icon: FileUp,
    testId: 'onboarding-add-file',
  },
  {
    tab: 'xtream',
    title: 'Xtream Codes',
    text: 'Tu servidor, usuario y contraseña. Butaca consulta las categorías, el directo, las películas y las series.',
    action: 'Conectar Xtream',
    icon: Server,
    testId: 'onboarding-add-xtream',
  },
];

export function Onboarding() {
  const openAddList = useDialogStore((state) => state.openAddList);

  return (
    <section className="onboarding" data-testid="onboarding">
      <div className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Reproductor IPTV local</p>
          <h1 className="hero-title">
            Tu tele.
            <br />
            Tus listas.
            <br />
            <em>Nada más.</em>
          </h1>
          <p className="hero-lead">
            Butaca no trae canales, películas ni series. Conecta tu propia lista M3U o tu cuenta Xtream
            Codes y todo tu catálogo se queda en este dispositivo.
          </p>
          <ul className="hero-points">
            <li>
              <ShieldCheck size={17} aria-hidden="true" />
              Credenciales cifradas
            </li>
            <li>
              <Database size={17} aria-hidden="true" />
              Catálogo local indexado
            </li>
            <li>
              <Zap size={17} aria-hidden="true" />
              Listas de 100.000+ entradas
            </li>
          </ul>
        </div>

        <div className="hero-art" aria-hidden="true">
          <span className="spotlight spotlight--one" />
          <span className="spotlight spotlight--two" />
          <div className="ticket">
            <div className="ticket-main">
              <p className="ticket-kicker">Butaca presenta</p>
              <p className="ticket-title">Tu sesión privada</p>
              <p className="ticket-sub">Sin catálogos ajenos. Sin contenido incluido.</p>
              <div className="ticket-row">
                <span>Fila</span>
                <strong>01</strong>
                <span>Asiento</span>
                <strong>Único</strong>
                <span>Sala</span>
                <strong>Tu casa</strong>
              </div>
            </div>
            <div className="ticket-stub">
              <span className="ticket-stub-label">Admite</span>
              <span className="ticket-stub-number">1</span>
              <span className="ticket-stub-text">lista</span>
            </div>
          </div>
        </div>
      </div>

      <div className="source-section">
        <div className="section-heading-row">
          <div>
            <p className="eyebrow">Empieza aquí</p>
            <h2 className="section-title">¿Cómo quieres cargar tu lista?</h2>
          </div>
          <p className="section-caption">
            Elige una fuente. Después podrás añadir más listas, editarlas y cambiar entre ellas desde
            Ajustes.
          </p>
        </div>

        <div className="source-cards">
          {SOURCE_OPTIONS.map((option) => (
            <button
              key={option.tab}
              type="button"
              className="source-card"
              onClick={() => openAddList(option.tab)}
              data-testid={option.testId}
            >
              <span className="source-card-icon">
                <option.icon size={22} aria-hidden="true" />
              </span>
              <span className="source-card-body">
                <span className="source-card-title">{option.title}</span>
                <span className="source-card-text">{option.text}</span>
                <span className="source-card-action">
                  {option.action}
                  <ArrowRight size={15} aria-hidden="true" />
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <p className="onboarding-foot">
        Tus listas y tu catálogo se guardan solo en este dispositivo. Butaca no incluye ninguna lista ni
        contenido por defecto.
      </p>
    </section>
  );
}
