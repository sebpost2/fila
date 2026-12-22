import { useEffect, useRef, useState } from 'react';
import type { Board, Outcome, TicketView } from '../../src/queue/types.js';
import { ApiError, api } from './api';

const REPO_URL = 'https://github.com/sebpost2/fila';

const hour = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-PE', {
    hour: '2-digit',
    minute: '2-digit',
  });

const averageWait = (seconds: number | null) => {
  if (seconds === null) return 'Sin datos aún';
  return seconds < 60 ? 'Menos de 1 min' : `${Math.round(seconds / 60)} min`;
};

/** The board, pushed by the server on every change. */
function useBoard() {
  const [board, setBoard] = useState<Board | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let source: EventSource | null = null;
    const close = () => {
      source?.close();
      source = null;
      setLive(false);
    };
    // A hidden tab holds no connection; coming back reconnects and gets the current board.
    const sync = () => {
      if (document.hidden) return close();
      if (source) return;
      source = new EventSource('/api/board/stream');
      source.onopen = () => setLive(true);
      source.onmessage = (event) =>
        setBoard(JSON.parse(event.data as string) as Board);
      source.onerror = () => setLive(false); // EventSource retries on its own
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      close();
    };
  }, []);

  return { board, live };
}

/** One request at a time per panel, with its error shown in place. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'No se pudo conectar con el servidor.',
      );
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function Screen(props: {
  board: Board;
  live: boolean;
  voice: boolean;
  onVoice: (on: boolean) => void;
}) {
  const { board, live } = props;
  const latest = board.recent[0];
  return (
    <section className="screen" aria-label="Pantalla de llamados">
      <div className="screen-top">
        <p className={live ? 'signal on' : 'signal'}>
          {live ? 'En vivo' : 'Reconectando…'}
        </p>
        <label className="voice">
          <input
            type="checkbox"
            checked={props.voice}
            onChange={(e) => props.onVoice(e.target.checked)}
          />
          Anunciar con voz
        </label>
      </div>

      <div className="screen-main">
        <div className="call" aria-live="polite">
          {latest ? (
            <>
              <p className="call-label">Turno</p>
              {/* The key restarts the blink each time a new ticket is called. */}
              <p className="call-code" key={latest.calledAt}>
                {latest.ticket}
              </p>
              <p className="call-where">pase a {latest.counter}</p>
            </>
          ) : (
            <>
              <p className="call-empty">Todavía no se llamó a nadie hoy</p>
              <p className="call-hint">
                Saca un ticket en el kiosko y llámalo desde una ventanilla.
              </p>
            </>
          )}
        </div>

        <ul className="counters">
          {board.counters.map((c) => (
            <li key={c.id} className={c.ticket ? 'busy' : undefined}>
              <span>{c.name}</span>
              <strong>{c.ticket ?? 'Libre'}</strong>
            </li>
          ))}
        </ul>
      </div>

      <dl className="screen-stats">
        {board.services.map((s) => (
          <div key={s.id}>
            <dt>{s.name}</dt>
            <dd>{s.waiting} en espera</dd>
          </div>
        ))}
        <div>
          <dt>Atendidos hoy</dt>
          <dd>{board.stats.served}</dd>
        </div>
        <div>
          <dt>Espera promedio</dt>
          <dd>{averageWait(board.stats.avgWaitSeconds)}</dd>
        </div>
      </dl>
    </section>
  );
}

function ticketStatus(t: TicketView) {
  if (t.status === 'called') return `Te toca: pasa a ${t.counter}`;
  if (t.status === 'served') return 'Atendido. Gracias por tu visita.';
  if (t.status === 'no_show') return 'Te llamaron y no te presentaste.';
  if (t.ahead === 0) return 'Eres el siguiente.';
  return `${t.ahead} delante de ti, unos ${t.etaMinutes} min.`;
}

function Kiosk(props: {
  board: Board;
  ticket: TicketView | null;
  onTicket: (t: TicketView) => void;
}) {
  const { board, ticket } = props;
  const { busy, error, run } = useAction();

  const take = (serviceId: number) =>
    run(async () => props.onTicket(await api.take(serviceId)));
  const simulate = () =>
    run(async () => {
      for (let i = 0; i < 6; i++)
        await api.take(board.services[i % board.services.length].id);
    });

  return (
    <section className="panel" aria-labelledby="kiosk-title">
      <h2 id="kiosk-title">Kiosko</h2>
      <p className="panel-lead">Elige un servicio para sacar tu ticket.</p>

      <div className="services">
        {board.services.map((s) => (
          <button
            key={s.id}
            className="service"
            disabled={busy}
            onClick={() => void take(s.id)}
          >
            <span className="service-letter" aria-hidden="true">
              {s.prefix}
            </span>
            <span className="service-name">{s.name}</span>
            <span className="service-waiting">{s.waiting} en espera</span>
          </button>
        ))}
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {ticket && (
        <div className="paper-wrap">
          <article
            className={`paper ${ticket.status}`}
            aria-label={`Tu ticket ${ticket.code}`}
          >
            <p className="paper-brand">Fila</p>
            <p className="paper-code">{ticket.code}</p>
            <p className="paper-service">{ticket.service}</p>
            <p className="paper-status" aria-live="polite">
              {ticketStatus(ticket)}
            </p>
            <p className="paper-time">Emitido a las {hour(ticket.createdAt)}</p>
          </article>
        </div>
      )}

      <button
        className="btn quiet"
        disabled={busy}
        onClick={() => void simulate()}
      >
        Simular 6 clientes que llegan
      </button>
    </section>
  );
}

function Counter({ board }: { board: Board }) {
  const [id, setId] = useState(board.counters[0].id);
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const attending = board.counters.find((c) => c.id === id)?.ticket ?? null;

  const next = () =>
    run(async () => {
      const { ticket } = await api.next(id);
      setNote(ticket ? '' : 'No hay nadie en espera.');
    });
  const finish = (outcome: Outcome) =>
    run(async () => {
      await api.finish(id, outcome);
      setNote('');
    });

  return (
    <section className="panel" aria-labelledby="counter-title">
      <h2 id="counter-title">Ventanilla</h2>
      <p className="panel-lead">Atiende desde cualquiera de las tres.</p>

      <fieldset className="seg">
        <legend className="sr-only">Ventanilla desde la que atiendes</legend>
        {board.counters.map((c) => (
          <label key={c.id}>
            <input
              type="radio"
              name="counter"
              checked={c.id === id}
              onChange={() => {
                setId(c.id);
                setNote('');
              }}
            />
            {c.name}
          </label>
        ))}
      </fieldset>

      <p className="attending">
        {attending ? (
          <>
            Atendiendo <strong>{attending}</strong>
          </>
        ) : (
          'Libre'
        )}
      </p>

      <button
        className="btn primary"
        disabled={busy}
        onClick={() => void next()}
      >
        Llamar siguiente
      </button>
      <div className="row">
        <button
          className="btn"
          disabled={busy || !attending}
          onClick={() => void finish('served')}
        >
          Atendido
        </button>
        <button
          className="btn"
          disabled={busy || !attending}
          onClick={() => void finish('no_show')}
        >
          No se presentó
        </button>
      </div>

      {(error || note) && (
        <p
          className={error ? 'error' : 'note'}
          role={error ? 'alert' : 'status'}
        >
          {error || note}
        </p>
      )}
      <p className="fine">
        Llamar al siguiente cierra el ticket actual como atendido.
      </p>
    </section>
  );
}

export function App() {
  const { board, live } = useBoard();
  const [ticket, setTicket] = useState<TicketView | null>(null);
  const [voice, setVoice] = useState(false);

  // Follow my ticket: every change on the board may have moved it.
  const ticketId = ticket?.id;
  const status = ticket?.status;
  useEffect(() => {
    if (!board || !ticketId || (status !== 'waiting' && status !== 'called'))
      return;
    let stale = false;
    api.ticket(ticketId).then(
      (fresh) => {
        if (!stale) setTicket(fresh);
      },
      () => undefined, // the next board event tries again
    );
    return () => {
      stale = true;
    };
  }, [board, ticketId, status]);

  // Say the call out loud, like the speaker in a waiting room.
  const lastCall = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!board) return;
    const latest = board.recent[0];
    const at = latest?.calledAt ?? null;
    const isNew =
      lastCall.current !== undefined && at !== null && at !== lastCall.current;
    lastCall.current = at;
    if (isNew && voice && 'speechSynthesis' in window) {
      const words = new SpeechSynthesisUtterance(
        `Turno ${latest.ticket.replace(/-0*/, ' ')}, ${latest.counter}`,
      );
      words.lang = 'es';
      speechSynthesis.speak(words);
    }
  }, [board, voice]);

  return (
    <main>
      <header className="intro">
        <h1>Fila</h1>
        <p>
          Turnos en vivo para una sala de espera. Saca un ticket, llámalo desde
          una ventanilla y míralo aparecer en la pantalla sin recargar.
        </p>
        <p className="tip">
          Abre esta página en otra pestaña o en tu celular: las dos cambian a la
          vez.
        </p>
      </header>

      {board ? (
        <>
          <Screen board={board} live={live} voice={voice} onVoice={setVoice} />
          <div className="desk">
            <Kiosk board={board} ticket={ticket} onTicket={setTicket} />
            <Counter board={board} />
          </div>
        </>
      ) : (
        <p className="loading" role="status">
          Conectando con el servidor…
        </p>
      )}

      <section className="how" aria-labelledby="how-title">
        <h2 id="how-title">Qué hay detrás</h2>
        <div className="how-grid">
          <div>
            <h3>Nunca dos ventanillas con el mismo ticket</h3>
            <p>
              Cada ventanilla bloquea en PostgreSQL el primer ticket libre y
              salta los que otra ya tomó. Un test lanza 10 ventanillas a la vez
              sobre 40 tickets contra una base real: sin ese bloqueo los llama
              87 veces, con él exactamente 40.
            </p>
          </div>
          <div>
            <h3>En vivo sin recargar</h3>
            <p>
              Cada cambio se avisa con NOTIFY de PostgreSQL y llega al navegador
              por Server-Sent Events. Funciona igual si el cambio lo hizo otro
              servidor.
            </p>
          </div>
          <div>
            <h3>Con qué está hecho</h3>
            <p>
              API en NestJS y TypeScript, PostgreSQL con SQL directo, React en
              el frontend, tests de integración con Testcontainers y CI en
              GitHub Actions.
            </p>
            <p>
              <a href={REPO_URL}>Ver el código en GitHub</a>
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
