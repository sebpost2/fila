import { useEffect, useRef, useState } from 'react';
import type { Board, Outcome, TicketView } from '../../src/queue/types.js';
import { ApiError, api } from './api';

const REPO_URL = 'https://github.com/sebpost2/fila';

const QUERY = `UPDATE tickets t
SET status = 'called', counter_id = $1, called_at = clock_timestamp()
WHERE t.id = (
  SELECT w.id
  FROM tickets w JOIN services s ON s.id = w.service_id
  WHERE w.day = fila_today() AND w.status = 'waiting'
  ORDER BY s.priority DESC, w.created_at, w.number
  FOR UPDATE OF w SKIP LOCKED
  LIMIT 1
)
RETURNING t.id`;

const hour = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-PE', {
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

// A seven-segment digit on a 10 x 18 grid: three horizontal bars and four vertical ones.
const across = (y: number) => `M1.6 ${y}l1-1h4.8l1 1-1 1H2.6z`;
const down = (x: number, y: number) =>
  `M${x} ${y + 0.6}l1 1v3.8l-1 1-1-1v-3.8z`;
const BARS = {
  a: across(2),
  b: down(9, 2),
  c: down(9, 9),
  d: across(16),
  e: down(1, 9),
  f: down(1, 2),
  g: across(9),
};
/** Which bars light up for each character a ticket code can have. */
const LIT: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abdeg',
  '3': 'abcdg',
  '4': 'bcfg',
  '5': 'acdfg',
  '6': 'acdefg',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
  A: 'abcefg',
  C: 'adef',
  P: 'abefg',
  '-': 'g',
};

/** A row of LED digits. Decorative: the same text is always given to screen readers nearby. */
function Led({ text }: { text: string }) {
  return (
    <span className="led" aria-hidden="true">
      {text.split('').map((char, i) => (
        <svg key={i} viewBox="0 0 10 18">
          {Object.entries(BARS).map(([bar, path]) => (
            <path
              key={bar}
              d={path}
              className={LIT[char]?.includes(bar) ? 'on' : undefined}
            />
          ))}
        </svg>
      ))}
    </span>
  );
}

const BLANK = '     ';

function Screen(props: {
  board: Board;
  live: boolean;
  voice: boolean;
  onVoice: (on: boolean) => void;
}) {
  const { board, live } = props;
  const latest = board.recent[0];
  return (
    <section aria-label="Pantalla de llamados">
      {/* The key restarts the blink each time a new ticket is called. */}
      <div className="housing main" key={latest?.calledAt}>
        <div className="readout">
          <span className="silk">Turno</span>
          <Led text={latest?.ticket ?? BLANK} />
        </div>
        <div className="readout">
          <span className="silk">Ventanilla</span>
          <Led text={latest ? (/\d+/.exec(latest.counter)?.[0] ?? ' ') : ' '} />
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {latest && `Turno ${latest.ticket}, pase a ${latest.counter}`}
      </p>

      {!latest && (
        <p className="empty">
          Todavía no se llamó a nadie hoy. Saca un ticket y llámalo desde una
          ventanilla.
        </p>
      )}

      <div className="status">
        <span className={live ? 'signal on' : 'signal'}>
          {live ? 'En vivo' : 'Reconectando…'}
        </span>
        <span>
          Atendidos hoy: {board.stats.served}. Espera promedio:{' '}
          {averageWait(board.stats.avgWaitSeconds)}.
        </span>
        <label className="voice">
          <input
            type="checkbox"
            checked={props.voice}
            onChange={(e) => props.onVoice(e.target.checked)}
          />
          Anunciar con voz
        </label>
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
    <section aria-labelledby="take-title">
      <h2 id="take-title">Saca un ticket</h2>
      <div className="take">
        <div className="services">
          {board.services.map((s) => (
            <button
              key={s.id}
              className="service"
              disabled={busy}
              onClick={() => void take(s.id)}
            >
              <b aria-hidden="true">{s.prefix}</b>
              <span>{s.name}</span>
              <small>{s.waiting} esperando</small>
            </button>
          ))}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button
            className="link"
            disabled={busy}
            onClick={() => void simulate()}
          >
            Hacer llegar 6 clientes de golpe
          </button>
        </div>

        <div className="chute">
          {ticket ? (
            // The key feeds a fresh sheet out of the printer for every new ticket.
            <div className="paper-wrap" key={ticket.id}>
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
      </div>
    </section>
  );
}

function Window({ counter }: { counter: Board['counters'][number] }) {
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();

  const next = () =>
    run(async () => {
      const { ticket } = await api.next(counter.id);
      setNote(ticket ? '' : 'No hay nadie esperando.');
    });
  const finish = (outcome: Outcome) =>
    run(async () => {
      await api.finish(counter.id, outcome);
      setNote('');
    });

  return (
    <div className="window" role="group" aria-label={counter.name}>
      <div className="housing">
        <span className="silk">{counter.name}</span>
        <Led text={counter.ticket ?? BLANK} />
        <span className="sr-only">
          {counter.ticket ? `Atendiendo ${counter.ticket}` : 'Libre'}
        </span>
      </div>
      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => void next()}>
          Llamar siguiente
        </button>
        <button
          disabled={busy || !counter.ticket}
          onClick={() => void finish('served')}
        >
          Atendido
        </button>
        <button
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
      setNote(calls.some((c) => c.ticket) ? '' : 'No hay nadie esperando.');
    });

  return (
    <section aria-labelledby="windows-title">
      <h2 id="windows-title">Atiende desde una ventanilla</h2>
      <div className="windows">
        {board.counters.map((c) => (
          <Window key={c.id} counter={c} />
        ))}
      </div>

      <div className="all">
        <button disabled={busy} onClick={() => void callAll()}>
          Llamar desde las {board.counters.length} a la vez
        </button>
        <p>
          Las {board.counters.length} piden el siguiente en el mismo instante y
          cada una recibe un ticket distinto.
        </p>
      </div>
      {(error || note) && (
        <p
          className={error ? 'error' : 'note'}
          role={error ? 'alert' : 'status'}
        >
          {error || note}
        </p>
      )}
      <p className="note">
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
      <header>
        <div className="title">
          <h1>Fila</h1>
          <a href={REPO_URL}>Código en GitHub</a>
        </div>
        <p>
          Un sistema de turnos como el de un banco o una clínica: sacas un
          ticket, una ventanilla te llama y el letrero cambia para todos al
          mismo tiempo. Pruébalo aquí abajo, y ábrelo también en tu celular para
          ver los dos letreros cambiar juntos.
        </p>
      </header>

      {board ? (
        <>
          <Screen board={board} live={live} voice={voice} onVoice={setVoice} />
          <Dispenser board={board} ticket={ticket} onTicket={setTicket} />
          <Windows board={board} />
        </>
      ) : (
        <p className="note" role="status">
          Conectando con el servidor…
        </p>
      )}

      <section className="how" aria-labelledby="how-title">
        <h2 id="how-title">Cómo está hecho</h2>
        <p>
          Lo difícil de un sistema de turnos es que dos ventanillas no llamen al
          mismo ticket cuando piden el siguiente a la vez. Aquí lo resuelve una
          sola consulta de PostgreSQL: cada ventanilla bloquea el primer ticket
          libre y salta los que otra ya tomó.
        </p>
        <pre>
          <code>{QUERY}</code>
        </pre>
        <p>
          Un test lanza 10 ventanillas a la vez sobre 40 tickets contra una base
          real. Sin la línea del bloqueo salen 87 llamados; con ella,
          exactamente 40.
        </p>
        <p>
          Cada cambio se avisa con NOTIFY de PostgreSQL y llega al navegador por
          Server-Sent Events, así que funciona igual si el cambio lo hizo otro
          servidor. La API es NestJS con TypeScript y SQL directo, el frontend
          es React, y los 26 tests corren con Testcontainers en GitHub Actions.
        </p>
      </section>
    </main>
  );
}
