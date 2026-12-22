// What the API returns. Types only, so the frontend in web/ imports this same file.

export type TicketStatus = 'waiting' | 'called' | 'served' | 'no_show';
export type Outcome = 'served' | 'no_show';

export interface TicketView {
  id: string;
  code: string;
  service: string;
  status: TicketStatus;
  counter: string | null;
  /** Waiting tickets that will be called before this one. */
  ahead: number;
  /** Only while waiting. */
  etaMinutes: number | null;
  createdAt: string;
}

export interface Board {
  services: { id: number; prefix: string; name: string; waiting: number }[];
  counters: {
    id: number;
    name: string;
    ticket: string | null;
    calledAt: string | null;
  }[];
  /** Latest calls of the day, newest first. */
  recent: { ticket: string; counter: string; calledAt: string }[];
  /** Waiting tickets in the order they will be called, the first 30. */
  queue: string[];
  stats: { waiting: number; served: number; avgWaitSeconds: number | null };
}
