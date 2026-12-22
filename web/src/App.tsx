import { createContext, useContext, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Board, TicketView } from '../../src/queue/types.js';
import { ApiError, api } from './api';

const REPO_URL = 'https://github.com/sebpost2/fila';
const AUTHOR = 'Sebastián Postigo';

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
    n === 1 ? '1 persona esperando' : `${n} personas esperando`,
  next: 'sigue',
  yours: 'tuyo',
  more: (n: number) => `y ${n} más`,
  step1: 'Saca un ticket',
  step2: 'Llama al siguiente',
  step3: 'La prueba difícil',
  step3Why: (n: number) =>
    `Llegan ${n} clientes y las ${n} ventanillas llaman en el mismo instante. Cada una debe recibir un ticket distinto.`,
  result: (codes: string[], distinct: boolean) =>
    `Recibieron ${new Intl.ListFormat('es').format(codes)}. ${distinct ? 'Ninguno se repite.' : 'Un ticket se repitió.'}`,
  yourTicket: (code: string) => `Tu ticket es el ${code}.`,
  called: (where: string) => `Te toca. Pasa a ${where}.`,
  served: 'Ya te atendieron.',
  noShow: 'Te llamaron y no te presentaste.',
  nextUp: 'Eres el siguiente.',
  ahead: (n: number, minutes: number | null) =>
    `Tienes ${n} delante, unos ${minutes} min.`,
  free: 'Libre',
  callNext: 'Llamar siguiente',
  callAll: (n: number) => `Llamar desde las ${n} a la vez`,
  nobodyWaiting: 'No hay nadie esperando.',
  window: (n: string) => `Ventanilla ${n}`,
  services: {
    P: 'Preferencial',
    C: 'Caja',
    A: 'Atención al cliente',
  } as Record<string, string>,
  otherDevice: 'Ábrelo también en tu celular: los dos cambian a la vez.',
  proof:
    'Probado con 10 ventanillas llamando a la vez: ningún ticket se repite. 26 tests automáticos.',
  how: '¿Cómo está hecho?',
  howBody: [
    'Lo difícil es que dos ventanillas no llamen al mismo ticket cuando piden el siguiente a la vez. Aquí lo impide la base de datos: cada ventanilla toma el primer ticket libre y salta los que otra ya tomó.',
    'Un test lo comprueba con 10 ventanillas a la vez sobre 40 tickets: salen exactamente 40 llamados. Sin esa protección salen 87.',
    'Hecho con NestJS, PostgreSQL y React, con 26 tests. Los cambios llegan en vivo a todas las pantallas.',
  ],
  code: 'Ver el código en GitHub',
  builtBy: 'Hecho por',
  portfolio: 'https://sebpostigo.vercel.app',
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
  waiting: (n) => (n === 1 ? '1 person waiting' : `${n} people waiting`),
  next: 'next',
  yours: 'yours',
  more: (n) => `and ${n} more`,
  step1: 'Take a ticket',
  step2: 'Call the next one',
  step3: 'The hard case',
  step3Why: (n) =>
    `${n} customers arrive and all ${n} windows call in the same instant. Each one must get a different ticket.`,
  result: (codes, distinct) =>
    `They got ${new Intl.ListFormat('en').format(codes)}. ${distinct ? 'None is repeated.' : 'A ticket was repeated.'}`,
  yourTicket: (code) => `Your ticket is ${code}.`,
  called: (where) => `It is your turn. Go to ${where}.`,
  served: 'You have been served.',
  noShow: 'You were called and did not show up.',
  nextUp: 'You are next.',
  ahead: (n, minutes) => `${n} ahead of you, about ${minutes} min.`,
  free: 'Free',
  callNext: 'Call next',
  callAll: (n) => `Call from all ${n} at once`,
  nobodyWaiting: 'Nobody is waiting.',
  window: (n) => `Window ${n}`,
  services: { P: 'Priority', C: 'Cashier', A: 'Customer service' },
  otherDevice: 'Open it on your phone too: both change at once.',
  proof:
    'Tested with 10 windows calling at once: no ticket is ever repeated. 26 automated tests.',
  how: 'How is it built?',
  howBody: [
    'The hard part is that two windows must not call the same ticket when they ask for the next one at once. The database prevents it: each window takes the first free ticket and skips the ones another already took.',
    'A test checks it with 10 windows at once over 40 tickets: exactly 40 calls come out. Without that protection, 87 do.',
    'Built with NestJS, PostgreSQL and React, with 26 tests. Changes reach every screen live.',
  ],
  code: 'See the code on GitHub',
  builtBy: 'Built by',
  portfolio: 'https://sebpostigo.vercel.app/en',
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

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Boards as the server sends them. A test can hold them back until one is
 * ready, so calls made in the same instant land on screen as a single change.
 */
const feed = {
  newest: null as Board | null,
  gate: null as ((board: Board) => boolean) | null,
  show: null as ((board: Board) => void) | null,
  offer() {
    const next = feed.newest;
    if (!next || !feed.show || (feed.gate && !feed.gate(next))) return;
    feed.gate = null;
    feed.show(next);
  },
  holdUntil(ready: (board: Board) => boolean) {
    feed.gate = ready;
    // Never hold the page for long: a failed call must not freeze the board.
    setTimeout(() => {
      if (feed.gate !== ready) return;
      feed.gate = null;
      feed.offer();
    }, 2500);
  },
};

/** The board, pushed by the server on every change. */
function useBoard() {
  const [board, setBoard] = useState<Board | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    // The browser moves each ticket from where it was to where it is now:
    // out of the line and into the window that called it.
    feed.show = (next) => {
      if ('startViewTransition' in document && !reducedMotion.matches)
        void document
          .startViewTransition(() => flushSync(() => setBoard(next)))
          // A newer board cuts this one short; that is not an error.
          .ready.catch(() => undefined);
      else setBoard(next);
    };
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
        feed.newest = JSON.parse(event.data as string) as Board;
        feed.offer();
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
  // A long line is shown by its head, plus the visitor's own ticket wherever it stands.
  const shown = board.queue.slice(0, 5);
  if (mine && board.queue.indexOf(mine) >= shown.length) shown.push(mine);
  const hidden = board.stats.waiting - shown.length;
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

      {shown.length > 0 && (
        <>
          <h3>{t.waiting(board.stats.waiting)}</h3>
          <ol className="line">
            {shown.map((code, i) => (
              <li key={code}>
                <Ticket
                  code={code}
                  tag={code === mine ? t.yours : i === 0 ? t.next : undefined}
                />
              </li>
            ))}
            {hidden > 0 && <li className="more">{t.more(hidden)}</li>}
          </ol>
        </>
      )}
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
            {t.services[s.prefix] ?? s.name}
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
    </section>
  );
}

function Window(props: {
  counter: Board['counters'][number];
  mine?: string;
  onCalled: () => void;
}) {
  const { counter } = props;
  const t = useText();
  const [idle, setIdle] = useState(false);
  const { busy, error, run } = useAction();

  // Calling the next ticket also closes the one this window was attending.
  const next = () =>
    run(async () => {
      const { ticket } = await api.next(counter.id);
      setIdle(!ticket);
      if (ticket) props.onCalled();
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

/** Each step arrives when the one before is done; on a phone it lands below the fold. */
const reveal = (el: HTMLElement | null) =>
  el?.scrollIntoView({
    behavior: reducedMotion.matches ? 'auto' : 'smooth',
    block: 'nearest',
  });

function Windows(props: { board: Board; mine?: string; onCalled: () => void }) {
  const { board, mine } = props;
  const t = useText();
  return (
    <section className="step" aria-labelledby="serve-title" ref={reveal}>
      <h2 id="serve-title">
        <span className="num">2</span>
        {t.step2}
      </h2>
      <ul className="windows">
        {board.counters.map((c) => (
          <Window
            key={c.id}
            counter={c}
            mine={mine}
            onCalled={props.onCalled}
          />
        ))}
      </ul>
    </section>
  );
}

/** The case a queue has to survive: every counter asking for the next ticket at once. */
function Together({ board }: { board: Board }) {
  const t = useText();
  const [codes, setCodes] = useState<string[] | null>(null);
  const { busy, error, run } = useAction();
  const count = board.counters.length;

  const test = () =>
    run(async () => {
      let last = '';
      for (let i = 0; i < count; i++)
        last = (await api.take(board.services[i % board.services.length].id))
          .code;
      // Let the arrivals stand in the line for a moment before anyone calls.
      for (let i = 0; i < 20 && !feed.newest?.queue.includes(last); i++)
        await sleep(100);
      await sleep(500);

      // Each call changes the board on its own; hold those boards until one
      // shows every called ticket, so all of them leave the line together.
      let called: string[] | null = null;
      feed.holdUntil(
        (next) =>
          called !== null &&
          called.every((code) => next.counters.some((c) => c.ticket === code)),
      );
      const calls = await Promise.all(
        board.counters.map((c) => api.next(c.id)),
      );
      called = calls.flatMap((c) => (c.ticket ? [c.ticket.code] : []));
      feed.offer();
      setCodes(called);
    });

  return (
    <section className="step" aria-labelledby="together-title" ref={reveal}>
      <h2 id="together-title">
        <span className="num">3</span>
        {t.step3}
      </h2>
      <p className="why">{t.step3Why(count)}</p>
      <button className="primary" disabled={busy} onClick={() => void test()}>
        {t.callAll(count)}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {codes && !error && (
        <p className="result" role="status">
          {codes.length
            ? t.result(codes, new Set(codes).size === codes.length)
            : t.nobodyWaiting}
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
  const [called, setCalled] = useState(false);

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
              {ticket && (
                <Windows
                  board={board}
                  mine={ticket.code}
                  onCalled={() => setCalled(true)}
                />
              )}
              {called && <Together board={board} />}
            </div>
          </div>
        ) : (
          <p className="note" role="status">
            {t.connecting}
          </p>
        )}

        <footer>
          <p className="proof">
            {t.proof} <a href={REPO_URL}>{t.code}</a>
          </p>
          <p>{t.otherDevice}</p>
          <details>
            <summary>{t.how}</summary>
            {t.howBody.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </details>
          <p>
            {t.builtBy} <a href={t.portfolio}>{AUTHOR}</a>
          </p>
        </footer>
      </main>
    </Words>
  );
}
