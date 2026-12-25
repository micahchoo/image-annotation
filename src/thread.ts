/** Work beside the page, so that the page never stands still for it. */
export interface Thread { ask<T>(what: object): Promise<T>; end(): void }

/**
 * Starts a thread. `work` is the text of a script that has a function `act`: it gets what was asked, and gives the answer
 * and what of it is handed over without a copy. A thread that was ended refuses what still waits.
 */
export function threadOf(work: string): Thread {
  const text = `${work};onmessage=async({data:{id,what}})=>{try{const [answer,given]=await act(what);postMessage({id,answer},given||[])}catch(error){postMessage({id,problem:String(error&&error.message||error)})}}`;
  const address = URL.createObjectURL(new Blob([text], { type: 'text/javascript' })), worker = new Worker(address);
  const asked = new Map<number, { done: (answer: unknown) => void; failed: (error: Error) => void }>(); let next = 0;
  const fail = (message: string) => { for (const { failed } of asked.values()) failed(new Error(message)); asked.clear(); };
  worker.onmessage = ({ data }: MessageEvent<{ id: number; answer?: unknown; problem?: string }>) => {
    const waits = asked.get(data.id); asked.delete(data.id);
    if (data.problem === undefined) waits?.done(data.answer); else waits?.failed(new Error(data.problem));
  };
  worker.onerror = (event) => { event.preventDefault(); fail(event.message || 'The thread ended.'); };
  return {
    ask: <T>(what: object) => new Promise<T>((done, failed) => { const id = ++next; asked.set(id, { done: done as (answer: unknown) => void, failed }); worker.postMessage({ id, what }); }),
    end() { worker.terminate(); URL.revokeObjectURL(address); fail('closed'); },
  };
}
