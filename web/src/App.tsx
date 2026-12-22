import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Board, Outcome, TicketView } from '../../src/queue/types.js';
import { ApiError, api } from './api';

const REPO_URL = 'https://github.com/sebpost2/fila';

/** The query that hands out the next ticket, as it runs in the API. */
const QUERY_BEFORE = `UPDATE tickets t
SET status = 'called', counter_id = $1, called_at = clock_timestamp()
WHERE t.id = (
  SELECT w.id
  FROM tickets w JOIN services s ON s.id = w.service_id
  WHERE w.day = fila_today() AND w.status = 'waiting'
  ORDER BY s.priority DESC, w.created_at, w.number
`;
const QUERY_LOCK = '  FOR UPDATE OF w SKIP LOCKED';
const QUERY_AFTER = `
  LIMIT 1
)
RETURNING t.id`;

const averageWait = (seconds: number | null) => {
  if (seconds === null) return 'sin datos aún';
  return seconds < 60 ? 'menos de 1 min' : `${Math.round(seconds / 60)} min`;
};

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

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
      source.onmessage = (event) => {
        const next = JSON.parse(event.data as string) as Board;
        // The browser moves each ticket from where it was to where it is now:
        // out of the line and into the window that called it.
        if ('startViewTransition' in document && !reducedMotion.matches)
          void document
            .startViewTransition(() => flushSync(() => setBoard(next)))
            // A newer board cuts this one short; that is not an error.
            .ready.catch(() => undefined);
        else setBoard(next);
      };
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

/**
 * One paper ticket, in the colour of its service. Its transition name is what lets the
 * browser follow it from the line to a window.
 */
function Stub({ code, tag }: { code: string; tag?: string }) {
  return (
    <span
      className={tag === 'tuyo' ? 'stub mine' : 'stub'}
      data-service={code[0]}
      style={{ viewTransitionName: `ticket-${code}` }}
    >
      {code}
      {tag && <small>{tag}</small>}
    </span>
  );
}

function Sign(props: {
  board: Board;
  live: boolean;
  voice: boolean;
  onVoice: (on: boolean) => void;
}) {
  const { board, live } = props;
  const latest = board.recent[0];
  return (
    <section aria-label="Letrero de llamados">
      {/* The key restarts the blink each time a new ticket is called. */}
      <div className="sign" key={latest?.calledAt}>
        <div className="readout">
          <span className="silk">Turno</span>
          <Led text={latest?.ticket ?? '     '} />
        </div>
        <div className="readout">
          <span className="silk">Ventanilla</span>
          <Led text={latest ? (/\d+/.exec(latest.counter)?.[0] ?? ' ') : ' '} />
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {latest && `Turno ${latest.ticket}, pase a ${latest.counter}`}
      </p>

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
  if (t.status === 'called') return `Te toca: pasa a ${t.counter}.`;
  if (t.status === 'served') return 'Ya te atendieron.';
  if (t.status === 'no_show') return 'Te llamaron y no te presentaste.';
  if (t.ahead === 0) return 'Eres el siguiente.';
  return `Tienes ${t.ahead} delante, unos ${t.etaMinutes} min.`;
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
    <section className="dispenser" aria-labelledby="take-title">
      <h2 id="take-title">Saca un ticket</h2>
      {board.services.map((s) => (
        <button
          key={s.id}
          className="service"
          data-service={s.prefix}
          disabled={busy}
          onClick={() => void take(s.id)}
        >
          <b aria-hidden="true">{s.prefix}</b>
          {s.name}
        </button>
      ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p className="mine-status" aria-live="polite">
        {ticket && (
          <>
            Tu ticket es el <b>{ticket.code}</b>. {ticketStatus(ticket)}
          </>
        )}
      </p>
      <button className="link" disabled={busy} onClick={() => void simulate()}>
        Hacer llegar 6 clientes de golpe
      </button>
    </section>
  );
}

function Line({ board, mine }: { board: Board; mine?: string }) {
  const hidden = board.stats.waiting - board.queue.length;
  return (
    <section aria-labelledby="line-title">
      <h2 id="line-title">La fila</h2>
      {board.queue.length ? (
        <ol className="line">
          {board.queue.map((code, i) => (
            <li key={code}>
              <Stub
                code={code}
                tag={code === mine ? 'tuyo' : i === 0 ? 'sigue' : undefined}
              />
            </li>
          ))}
        </ol>
      ) : (
        <p className="hint">
          No hay nadie esperando. Saca un ticket y aparecerá aquí.
        </p>
      )}
      {hidden > 0 && <p className="hint">Y {hidden} más detrás.</p>}
      <p className="hint">
        Están en el orden en que serán llamados: los preferenciales pasan
        primero y el resto por orden de llegada.
      </p>
    </section>
  );
}

function Window(props: { counter: Board['counters'][number]; mine?: string }) {
  const { counter } = props;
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
      <h3>{counter.name}</h3>
      <div className="slot">
        {counter.ticket ? (
          <Stub
            code={counter.ticket}
            tag={counter.ticket === props.mine ? 'tuyo' : undefined}
          />
        ) : (
          'Libre'
        )}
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
          className={error ? 'error' : 'hint'}
          role={error ? 'alert' : 'status'}
        >
          {error || note}
        </p>
      )}
    </div>
  );
}

function Windows({ board, mine }: { board: Board; mine?: string }) {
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
    <section className="windows" aria-labelledby="windows-title">
      <h2 id="windows-title">Ventanillas</h2>
      {board.counters.map((c) => (
        <Window key={c.id} counter={c} mine={mine} />
      ))}

      <button className="all" disabled={busy} onClick={() => void callAll()}>
        Llamar desde las {board.counters.length} a la vez
      </button>
      {(error || note) && (
        <p
          className={error ? 'error' : 'hint'}
          role={error ? 'alert' : 'status'}
        >
          {error || note}
        </p>
      )}
      <p className="hint">
        Las {board.counters.length} piden el siguiente en el mismo instante y
        cada una recibe un ticket distinto. Llamar cierra el ticket anterior
        como atendido.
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
          Un sistema de turnos como el de un banco o una clínica. Saca un
          ticket, míralo entrar a la fila y llámalo desde una ventanilla. Abre
          la página también en tu celular: las dos cambian a la vez.
        </p>
      </header>

      {board ? (
        <>
          <Sign board={board} live={live} voice={voice} onVoice={setVoice} />
          <div className="floor">
            <Dispenser board={board} ticket={ticket} onTicket={setTicket} />
            <Line board={board} mine={ticket?.code} />
            <Windows board={board} mine={ticket?.code} />
          </div>
        </>
      ) : (
        <p className="hint" role="status">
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
          <code>
            {QUERY_BEFORE}
            <mark>{QUERY_LOCK}</mark>
            {QUERY_AFTER}
          </code>
        </pre>
        <p>
          Un test lanza 10 ventanillas a la vez sobre 40 tickets contra una base
          real. Sin la línea en rojo salen 87 llamados; con ella, exactamente
          40.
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
