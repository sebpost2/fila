import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Board, Outcome, TicketView } from '../../src/queue/types.js';
import { ApiError, api } from './api';

const REPO_URL = 'https://github.com/sebpost2/fila';

const es = {
  lead: 'Un sistema de turnos como el de un banco. Pruébalo: saca un ticket y llámalo.',
  live: 'En vivo',
  reconnecting: 'Reconectando…',
  language: 'Idioma',
  connecting: 'Conectando con el servidor…',
  nowCalling: 'Llamando ahora',
  nobodyYet: 'Todavía nadie',
  nobodyHint: 'Saca un ticket y llámalo desde una ventanilla.',
  waiting: (n: number) =>
    n === 0
      ? 'Nadie esperando'
      : n === 1
        ? '1 persona esperando'
        : `${n} personas esperando`,
  waitingShort: (n: number) => `${n} esperando`,
  next: 'sigue',
  yours: 'tuyo',
  more: (n: number) => `y ${n} más`,
  today: (served: number, wait: string) =>
    `Atendidos hoy: ${served}. Espera promedio: ${wait}.`,
  noData: 'sin datos aún',
  underMinute: 'menos de 1 min',
  step1: 'Saca un ticket',
  step2: 'Llama al siguiente',
  arrive6: 'Hacer llegar 6 clientes',
  yourTicket: (code: string) => `Tu ticket es el ${code}.`,
  called: (where: string) => `Te toca. Pasa a ${where}.`,
  served: 'Ya te atendieron.',
  noShow: 'Te llamaron y no te presentaste.',
  nextUp: 'Eres el siguiente.',
  ahead: (n: number, minutes: number | null) =>
    `Tienes ${n} delante, unos ${minutes} min.`,
  free: 'Libre',
  callNext: 'Llamar siguiente',
  markServed: 'Atendido',
  markNoShow: 'No vino',
  callAll: (n: number) => `Llamar desde las ${n} a la vez`,
  callAllHint: 'Cada ventanilla recibe un ticket distinto.',
  nobodyWaiting: 'No hay nadie esperando.',
  window: (n: string) => `Ventanilla ${n}`,
  services: {
    P: 'Preferencial',
    C: 'Caja',
    A: 'Atención al cliente',
  } as Record<string, string>,
  voice: 'Anunciar con voz',
  say: (code: string, window: string) => `Turno ${code}, ventanilla ${window}`,
  otherDevice: 'Ábrelo también en tu celular: los dos cambian a la vez.',
  how: '¿Cómo está hecho?',
  howBody: [
    'Lo difícil es que dos ventanillas no llamen al mismo ticket cuando piden el siguiente a la vez. Aquí lo impide la base de datos: cada ventanilla toma el primer ticket libre y salta los que otra ya tomó.',
    'Un test lo comprueba con 10 ventanillas a la vez sobre 40 tickets: salen exactamente 40 llamados. Sin esa protección salen 87.',
    'Hecho con NestJS, PostgreSQL y React, con 26 tests. Los cambios llegan en vivo a todas las pantallas.',
  ],
  code: 'Ver el código en GitHub',
  tooFast: 'Vas muy rápido. Espera un minuto y vuelve a intentar.',
  failed: 'Algo salió mal. Intenta de nuevo.',
  offline: 'No se pudo conectar con el servidor.',
};

const en: typeof es = {
  lead: 'A queue system like the one at a bank. Try it: take a ticket and call it.',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  language: 'Language',
  connecting: 'Connecting to the server…',
  nowCalling: 'Now calling',
  nobodyYet: 'Nobody yet',
  nobodyHint: 'Take a ticket and call it from a window.',
  waiting: (n) =>
    n === 0
      ? 'Nobody waiting'
      : n === 1
        ? '1 person waiting'
        : `${n} people waiting`,
  waitingShort: (n) => `${n} waiting`,
  next: 'next',
  yours: 'yours',
  more: (n) => `and ${n} more`,
  today: (served, wait) => `Served today: ${served}. Average wait: ${wait}.`,
  noData: 'no data yet',
  underMinute: 'under 1 min',
  step1: 'Take a ticket',
  step2: 'Call the next one',
  arrive6: 'Send in 6 customers',
  yourTicket: (code) => `Your ticket is ${code}.`,
  called: (where) => `It is your turn. Go to ${where}.`,
  served: 'You have been served.',
  noShow: 'You were called and did not show up.',
  nextUp: 'You are next.',
  ahead: (n, minutes) => `${n} ahead of you, about ${minutes} min.`,
  free: 'Free',
  callNext: 'Call next',
  markServed: 'Served',
  markNoShow: 'No-show',
  callAll: (n) => `Call from all ${n} at once`,
  callAllHint: 'Each window gets a different ticket.',
  nobodyWaiting: 'Nobody is waiting.',
  window: (n) => `Window ${n}`,
  services: { P: 'Priority', C: 'Cashier', A: 'Customer service' },
  voice: 'Announce by voice',
  say: (code, window) => `Ticket ${code}, window ${window}`,
  otherDevice: 'Open it on your phone too: both change at once.',
  how: 'How is it built?',
  howBody: [
    'The hard part is that two windows must not call the same ticket when they ask for the next one at once. The database prevents it: each window takes the first free ticket and skips the ones another already took.',
    'A test checks it with 10 windows at once over 40 tickets: exactly 40 calls come out. Without that protection, 87 do.',
    'Built with NestJS, PostgreSQL and React, with 26 tests. Changes reach every screen live.',
  ],
  code: 'See the code on GitHub',
  tooFast: 'Too fast. Wait a minute and try again.',
  failed: 'Something went wrong. Try again.',
  offline: 'Could not reach the server.',
};

const TEXT = { es, en };
type Lang = keyof typeof TEXT;

const Words = createContext(es);
const useText = () => useContext(Words);

const savedLang = (): Lang => {
  const asked =
    new URLSearchParams(location.search).get('lang') ??
    localStorage.getItem('fila.lang');
  return asked === 'en' ? 'en' : 'es';
};

/** "Ventanilla 2" comes from the database; the number is all a translation needs. */
const windowNumber = (name: string) => /\d+/.exec(name)?.[0] ?? name;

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
  // Kept as a status code so the message follows the language switch.
  const [failure, setFailure] = useState<number | null>(null);
  const t = useText();
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(null);
    try {
      await work();
    } catch (err) {
      setFailure(err instanceof ApiError ? err.status : 0);
    } finally {
      setBusy(false);
    }
  };
  const error =
    failure === null
      ? ''
      : failure === 0
        ? t.offline
        : failure === 429
          ? t.tooFast
          : t.failed;
  return { busy, error, run };
}

/** One ticket. Its transition name lets the browser follow it from the line to a window. */
function Ticket({ code, tag }: { code: string; tag?: string }) {
  const t = useText();
  return (
    <span
      className={tag === t.yours ? 'ticket mine' : 'ticket'}
      style={{ viewTransitionName: `ticket-${code}` }}
    >
      {code}
      {tag && <small>{tag}</small>}
    </span>
  );
}

function NowCalling({ board, mine }: { board: Board; mine?: string }) {
  const t = useText();
  const latest = board.recent[0];
  const hidden = board.stats.waiting - board.queue.length;
  const wait = board.stats.avgWaitSeconds;
  return (
    <section className="calling" aria-labelledby="calling-title">
      <h2 id="calling-title">{t.nowCalling}</h2>
      <div className="call" aria-live="polite">
        {latest ? (
          <>
            {/* The key replays the entrance each time a new ticket is called. */}
            <p className="call-code" key={latest.calledAt}>
              {latest.ticket}
            </p>
            <p className="call-where">
              {t.window(windowNumber(latest.counter))}
            </p>
          </>
        ) : (
          <>
            <p className="call-empty">{t.nobodyYet}</p>
            <p className="call-hint">{t.nobodyHint}</p>
          </>
        )}
      </div>

      <h3>{t.waiting(board.stats.waiting)}</h3>
      {board.queue.length > 0 && (
        <ol className="line">
          {board.queue.map((code, i) => (
            <li key={code}>
              <Ticket
                code={code}
                tag={code === mine ? t.yours : i === 0 ? t.next : undefined}
              />
            </li>
          ))}
          {hidden > 0 && <li className="more">{t.more(hidden)}</li>}
        </ol>
      )}
      <p className="today">
        {t.today(
          board.stats.served,
          wait === null
            ? t.noData
            : wait < 60
              ? t.underMinute
              : `${Math.round(wait / 60)} min`,
        )}
      </p>
    </section>
  );
}

function Take(props: {
  board: Board;
  ticket: TicketView | null;
  onTicket: (t: TicketView) => void;
}) {
  const { board, ticket } = props;
  const t = useText();
  const { busy, error, run } = useAction();

  const take = (serviceId: number) =>
    run(async () => props.onTicket(await api.take(serviceId)));
  const simulate = () =>
    run(async () => {
      for (let i = 0; i < 6; i++)
        await api.take(board.services[i % board.services.length].id);
    });

  const status = (mine: TicketView) => {
    if (mine.status === 'called')
      return t.called(t.window(windowNumber(mine.counter ?? '')));
    if (mine.status === 'served') return t.served;
    if (mine.status === 'no_show') return t.noShow;
    return mine.ahead === 0 ? t.nextUp : t.ahead(mine.ahead, mine.etaMinutes);
  };

  return (
    <section className="step" aria-labelledby="take-title">
      <h2 id="take-title">
        <span className="num">1</span>
        {t.step1}
      </h2>
      <div className="services">
        {board.services.map((s) => (
          <button
            key={s.id}
            className="service"
            disabled={busy}
            onClick={() => void take(s.id)}
          >
            <span className="letter" aria-hidden="true">
              {s.prefix}
            </span>
            <span className="service-name">
              {t.services[s.prefix] ?? s.name}
            </span>
            <span className="service-count">{t.waitingShort(s.waiting)}</span>
          </button>
        ))}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p className="mine-status" aria-live="polite">
        {ticket && (
          <>
            <b>{t.yourTicket(ticket.code)}</b> {status(ticket)}
          </>
        )}
      </p>
      <button className="quiet" disabled={busy} onClick={() => void simulate()}>
        {t.arrive6}
      </button>
    </section>
  );
}

function Window(props: { counter: Board['counters'][number]; mine?: string }) {
  const { counter } = props;
  const t = useText();
  const [idle, setIdle] = useState(false);
  const { busy, error, run } = useAction();

  const next = () =>
    run(async () => {
      const { ticket } = await api.next(counter.id);
      setIdle(!ticket);
    });
  const finish = (outcome: Outcome) =>
    run(async () => {
      await api.finish(counter.id, outcome);
      setIdle(false);
    });

  return (
    <li className="window">
      <h3>{t.window(windowNumber(counter.name))}</h3>
      <p className="serving">
        {counter.ticket ? (
          <Ticket
            code={counter.ticket}
            tag={counter.ticket === props.mine ? t.yours : undefined}
          />
        ) : (
          <span className="free">{t.free}</span>
        )}
      </p>
      <button className="primary" disabled={busy} onClick={() => void next()}>
        {t.callNext}
      </button>
      {counter.ticket && (
        <div className="after">
          <button disabled={busy} onClick={() => void finish('served')}>
            {t.markServed}
          </button>
          <button disabled={busy} onClick={() => void finish('no_show')}>
            {t.markNoShow}
          </button>
        </div>
      )}
      {(error || idle) && (
        <p
          className={error ? 'error' : 'note'}
          role={error ? 'alert' : 'status'}
        >
          {error || t.nobodyWaiting}
        </p>
      )}
    </li>
  );
}

function Windows({ board, mine }: { board: Board; mine?: string }) {
  const t = useText();
  const [idle, setIdle] = useState(false);
  const { busy, error, run } = useAction();

  // Every counter asks for the next ticket in the same instant.
  const callAll = () =>
    run(async () => {
      const calls = await Promise.all(
        board.counters.map((c) => api.next(c.id)),
      );
      setIdle(!calls.some((c) => c.ticket));
    });

  return (
    <section className="step" aria-labelledby="serve-title">
      <h2 id="serve-title">
        <span className="num">2</span>
        {t.step2}
      </h2>
      <ul className="windows">
        {board.counters.map((c) => (
          <Window key={c.id} counter={c} mine={mine} />
        ))}
      </ul>
      <div className="all">
        <button disabled={busy} onClick={() => void callAll()}>
          {t.callAll(board.counters.length)}
        </button>
        <p className="note">{t.callAllHint}</p>
      </div>
      {(error || idle) && (
        <p
          className={error ? 'error' : 'note'}
          role={error ? 'alert' : 'status'}
        >
          {error || t.nobodyWaiting}
        </p>
      )}
    </section>
  );
}

export function App() {
  const [lang, setLang] = useState<Lang>(savedLang);
  const t = TEXT[lang];
  const { board, live } = useBoard();
  const [ticket, setTicket] = useState<TicketView | null>(null);
  const [voice, setVoice] = useState(false);

  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('fila.lang', lang);
  }, [lang]);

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
        t.say(latest.ticket.replace(/-0*/, ' '), windowNumber(latest.counter)),
      );
      words.lang = lang;
      speechSynthesis.speak(words);
    }
  }, [board, voice, t, lang]);

  return (
    <Words value={t}>
      <header className="bar">
        <div className="wrap">
          <h1>Fila</h1>
          <p className={live ? 'signal on' : 'signal'}>
            {live ? t.live : t.reconnecting}
          </p>
          <div className="lang" role="group" aria-label={t.language}>
            {(['es', 'en'] as const).map((code) => (
              <button
                key={code}
                lang={code}
                aria-pressed={lang === code}
                onClick={() => setLang(code)}
              >
                {code === 'es' ? 'Español' : 'English'}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="wrap">
        <p className="lead">{t.lead}</p>

        {board ? (
          <div className="layout">
            <NowCalling board={board} mine={ticket?.code} />
            <div className="steps">
              <Take board={board} ticket={ticket} onTicket={setTicket} />
              <Windows board={board} mine={ticket?.code} />
            </div>
          </div>
        ) : (
          <p className="note" role="status">
            {t.connecting}
          </p>
        )}

        <footer>
          <p>{t.otherDevice}</p>
          <label className="voice">
            <input
              type="checkbox"
              checked={voice}
              onChange={(e) => setVoice(e.target.checked)}
            />
            {t.voice}
          </label>
          <details>
            <summary>{t.how}</summary>
            {t.howBody.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            <p>
              <a href={REPO_URL}>{t.code}</a>
            </p>
          </details>
        </footer>
      </main>
    </Words>
  );
}
