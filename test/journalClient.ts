/* eslint-disable @typescript-eslint/no-explicit-any -- a generic wrapper over convex-test clients */
// Test helper: wraps a convex-test identity client so every call outside `journals:*` gets the trader's
// default journal as `journalId` (created on first use), unless the call passes its own journalId.

import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";

type Callable = {
  query: (fn: any, args?: any) => Promise<any>;
  mutation: (fn: any, args?: any) => Promise<any>;
  action: (fn: any, args?: any) => Promise<any>;
};

/** journalId becomes optional: the wrapper fills in the default journal. */
type OptJournal<A> = A extends { journalId: Id<"journals"> } ? Omit<A, "journalId"> & { journalId?: Id<"journals"> } : A;
type Fn<T extends "query" | "mutation" | "action"> = FunctionReference<T, any>;
export type JournalClient<C> = Omit<C, "query" | "mutation" | "action"> & {
  query<F extends Fn<"query">>(fn: F, args?: OptJournal<FunctionArgs<F>>): Promise<FunctionReturnType<F>>;
  mutation<F extends Fn<"mutation">>(fn: F, args?: OptJournal<FunctionArgs<F>>): Promise<FunctionReturnType<F>>;
  action<F extends Fn<"action">>(fn: F, args?: OptJournal<FunctionArgs<F>>): Promise<FunctionReturnType<F>>;
};

const journals = new WeakMap<object, () => Promise<Id<"journals">>>();

/** The wrapped client's default journal id. */
export function journalOf(client: object): Promise<Id<"journals">> {
  const get = journals.get(client);
  if (!get) throw new Error("Not a journal client.");
  return get();
}

export function inJournal<C extends Callable>(client: C): JournalClient<C> {
  let pending: Promise<Id<"journals">> | null = null;
  const journalId = () =>
    (pending ??= client.mutation(api.journals.ensureDefault, {}).then((r: { journalId: Id<"journals"> }) => r.journalId));
  const withJournal = async (fn: FunctionReference<any, any>, args: Record<string, unknown> = {}) =>
    /^(journals|billing|push):/.test(getFunctionName(fn)) || "journalId" in args ? args : { journalId: await journalId(), ...args };
  const wrapped = {
    ...client,
    query: async (fn: any, args?: any) => client.query(fn, await withJournal(fn, args)),
    mutation: async (fn: any, args?: any) => client.mutation(fn, await withJournal(fn, args)),
    action: async (fn: any, args?: any) => client.action(fn, await withJournal(fn, args)),
  } as unknown as JournalClient<C>;
  journals.set(wrapped, journalId);
  return wrapped;
}
