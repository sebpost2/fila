import { useEffect, useRef, useState } from 'react';
import type { Board, Outcome, TicketView } from '../../src/queue/types.js';
import { ApiError, api } from './api';

const REPO_URL = 'https://github.com/sebpost2/fila';

const hour = (when: string | Date) =>
  new Date(when).toLocaleTimeString('es-PE', {
    hour: '2-digit',
    minute: '2-digit',
  });

const averageWait = (seconds: number | null) => {
  if (seconds === null) return 'sin datos aún';
  return seconds < 60 ? 'menos de 1 min' : `${Math.round(seconds / 60)} min`;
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

/** One request at a time per control, with its error shown in place. */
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

/** The wall clock every waiting-room screen has in a corner. */
function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function Screen(props: {
  board: Board;
  live: boolean;
  voice: boolean;
  onVoice: (on: boolean) => void;
}) {
  const { board, live } = props;
  const now = useClock();
  const latest = board.recent[0];
  return (
    <section className="tv" aria-label="Pantalla de llamados">
      <div className="tv-bar">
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
        <time className="tv-clock">{hour(now)}</time>
      </div>

      <div className="tv-main">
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
                Saca un ticket en el dispensador y llámalo desde una ventanilla.
              </p>
            </>
          )}
        </div>

        <ul className="tv-counters">
          {board.counters.map((c) => (
            <li key={c.id} className={c.ticket ? 'busy' : undefined}>
              <span>{c.name}</span>
              <strong>{c.ticket ?? 'Libre'}</strong>
            </li>
          ))}
        </ul>
      </div>

      <div className="tv-foot">
        <ul className="tv-waiting">
          <li>En espera</li>
          {board.services.map((s) => (
            <li key={s.id}>
              <span className="letter" aria-hidden="true">
                {s.prefix}
              </span>
              <span className="sr-only">{s.name}:</span> {s.waiting}
            </li>
          ))}
        </ul>
        <p>
          Atendidos hoy: {board.stats.served}. Espera promedio:{' '}
          {averageWait(board.stats.avgWaitSeconds)}.
        </p>
      </div>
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

function Dispenser(props: {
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
    <section className="dispenser" aria-labelledby="dispenser-title">
      <div className="machine">
        <h2 id="dispenser-title">Saca tu ticket</h2>
        <div className="services">
          {board.services.map((s) => (
            <button
              key={s.id}
              className="key service"
              disabled={busy}
              onClick={() => void take(s.id)}
            >
              <span className="letter" aria-hidden="true">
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
        <div className="slot" aria-hidden="true" />
      </div>

      <div className="chute">
        {ticket ? (
          // The key feeds a fresh sheet out of the slot for every new ticket.
          <div className="paper-wrap printed" key={ticket.id}>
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
              <p className="paper-time">
                Emitido a las {hour(ticket.createdAt)}
              </p>
            </article>
          </div>
        ) : (
          <p className="chute-hint">Tu ticket sale por aquí.</p>
        )}
      </div>

      <button className="plain" disabled={busy} onClick={() => void simulate()}>
        Hacer llegar 6 clientes
      </button>
    </section>
  );
}

function Window({ counter }: { counter: Board['counters'][number] }) {
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();

  const next = () =>
    run(async () => {
      const { ticket } = await api.next(counter.id);
      setNote(ticket ? '' : 'No hay nadie en espera.');
    });
  const finish = (outcome: Outcome) =>
    run(async () => {
      await api.finish(counter.id, outcome);
      setNote('');
    });

  return (
    <div className="window" role="group" aria-label={counter.name}>
      <p className="plaque">{counter.name}</p>
      <p className={counter.ticket ? 'serving' : 'serving free'}>
        {counter.ticket ?? 'Libre'}
      </p>
      <button
        className="key call-key"
        disabled={busy}
        onClick={() => void next()}
      >
        Llamar siguiente
      </button>
      <div className="row">
        <button
          className="key small"
          disabled={busy || !counter.ticket}
          onClick={() => void finish('served')}
        >
          Atendido
        </button>
        <button
          className="key small"
          disabled={busy || !counter.ticket}
          onClick={() => void finish('no_show')}
        >
          No vino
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
    </div>
  );
}

function Windows({ board }: { board: Board }) {
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();

  // Every counter asks for the next ticket in the same instant.
  const callAll = () =>
    run(async () => {
      const calls = await Promise.all(
        board.counters.map((c) => api.next(c.id)),
      );
      setNote(calls.some((c) => c.ticket) ? '' : 'No hay nadie en espera.');
    });

  return (
    <section className="windows" aria-labelledby="windows-title">
      <h2 id="windows-title">Atiende desde una ventanilla</h2>
      <div className="counter-top">
        {board.counters.map((c) => (
          <Window key={c.id} counter={c} />
        ))}
      </div>

      <div className="all">
        <button className="key" disabled={busy} onClick={() => void callAll()}>
          Llamar desde las {board.counters.length} a la vez
        </button>
        <p>
          Las {board.counters.length} piden el siguiente en el mismo instante y
          cada una recibe un ticket distinto.
        </p>
      </div>
      {(error || note) && (
        <p
          className={error ? 'error on-green' : 'fine'}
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
      <div className="wall">
        <header className="wrap intro">
          <div>
            <h1>Fila</h1>
            <p className="lead">
              Turnos en vivo para una sala de espera. Esta es la sala: pruébala.
            </p>
          </div>
          <ol className="steps">
            <li>Saca un ticket en el dispensador.</li>
            <li>Llámalo desde una ventanilla.</li>
            <li>
              Abre esta página en otra pestaña o en tu celular: las dos cambian
              a la vez, sin recargar.
            </li>
          </ol>
        </header>

        <div className="wrap">
          {board ? (
            <Screen
              board={board}
              live={live}
              voice={voice}
              onVoice={setVoice}
            />
          ) : (
            <p className="loading" role="status">
              Conectando con el servidor…
            </p>
          )}
        </div>
      </div>

      <div className="zocalo">
        {board && (
          <div className="wrap desk">
            <Dispenser board={board} ticket={ticket} onTicket={setTicket} />
            <Windows board={board} />
          </div>
        )}

        <section className="wrap how" aria-labelledby="how-title">
          <div className="how-text">
            <h2 id="how-title">Qué hay detrás</h2>
            <p>
              Cada ventanilla bloquea en PostgreSQL el primer ticket libre y
              salta los que otra ya tomó, así que dos ventanillas nunca llaman
              al mismo. Un test lo comprueba contra una base real: lanza 10
              ventanillas a la vez sobre 40 tickets.
            </p>
            <p>
              Cada cambio se avisa con NOTIFY de PostgreSQL y llega al navegador
              por Server-Sent Events. Funciona igual si el cambio lo hizo otro
              servidor.
            </p>
            <p>
              API en NestJS y TypeScript, PostgreSQL con SQL directo, React en
              el frontend, tests de integración con Testcontainers y CI en
              GitHub Actions.
            </p>
            <p>
              <a href={REPO_URL}>Ver el código en GitHub</a>
            </p>
          </div>

          <div className="paper-wrap">
            <div className="paper receipt">
              <p className="paper-brand">Prueba de concurrencia</p>
              <dl>
                <div>
                  <dt>Ventanillas a la vez</dt>
                  <dd>10</dd>
                </div>
                <div>
                  <dt>Tickets en espera</dt>
                  <dd>40</dd>
                </div>
                <div>
                  <dt>Llamados sin el bloqueo</dt>
                  <dd>87</dd>
                </div>
                <div>
                  <dt>Llamados con el bloqueo</dt>
                  <dd>40</dd>
                </div>
              </dl>
              <p className="paper-time">26 tests en total</p>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
