'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/** Compatible with TanStack-style `as const` query keys. */
export type QueryKey = readonly unknown[];

export type QueryFunctionContext<TQueryKey extends QueryKey = QueryKey> = {
  queryKey: TQueryKey;
};

function serializeKey(key: QueryKey): string {
  try {
    return JSON.stringify(key);
  } catch {
    return String(key);
  }
}

function prefixMatch(filterPrefix: QueryKey, candidateKey: QueryKey): boolean {
  if (filterPrefix.length > candidateKey.length) return false;
  for (let i = 0; i < filterPrefix.length; i++) {
    if (filterPrefix[i] !== candidateKey[i]) return false;
  }
  return true;
}

const dataCache = new Map<string, unknown>();
const exactListeners = new Map<string, Set<() => void>>();

function notifyExactSerialized(serialized: string) {
  exactListeners.get(serialized)?.forEach((fn) => fn());
}

function subscribeExact(key: QueryKey, listener: () => void) {
  const serialized = serializeKey(key);
  if (!exactListeners.has(serialized)) exactListeners.set(serialized, new Set());
  exactListeners.get(serialized)!.add(listener);
  return () => {
    exactListeners.get(serialized)?.delete(listener);
  };
}

type InvalidateSubscriber = { key: QueryKey; invalidate: () => void };
const invalidateSubs = new Set<InvalidateSubscriber>();

function subscribeInvalidate(key: QueryKey, invalidate: () => void) {
  const sub: InvalidateSubscriber = { key, invalidate };
  invalidateSubs.add(sub);
  return () => {
    invalidateSubs.delete(sub);
  };
}

export function invalidateQueries(opts: { queryKey: QueryKey }) {
  const filter = opts.queryKey;
  for (const sub of invalidateSubs) {
    if (prefixMatch(filter, sub.key)) {
      sub.invalidate();
    }
  }
}

export function getQueryData<T>(key: QueryKey): T | undefined {
  return dataCache.get(serializeKey(key)) as T | undefined;
}

export function setQueryData<T>(key: QueryKey, updater: T | ((old: T | undefined) => T)): void {
  const serialized = serializeKey(key);
  const prev = dataCache.get(serialized) as T | undefined;
  const next =
    typeof updater === 'function' ? (updater as (old: T | undefined) => T)(prev) : updater;
  dataCache.set(serialized, next);
  notifyExactSerialized(serialized);
}

export function queryOptions<T>(opts: {
  queryKey: QueryKey;
  queryFn: (ctx: QueryFunctionContext) => Promise<T>;
}) {
  return opts;
}

type UseQueryOptions<T> = {
  queryKey: QueryKey;
  queryFn: (ctx: QueryFunctionContext) => T | Promise<T>;
  enabled?: boolean;
  refetchInterval?: number | false;
  staleTime?: number;
};

export function useQuery<T>(opts: UseQueryOptions<T>) {
  const queryKey = opts.queryKey;
  const serialized = serializeKey(queryKey);
  const enabled = opts.enabled !== false;

  const [data, setData] = useState<T | undefined>(() => dataCache.get(serialized) as T | undefined);
  const [isLoading, setIsLoading] = useState(
    () => enabled && dataCache.get(serialized) === undefined
  );
  const [error, setError] = useState<Error | null>(null);
  const [fetchVersion, setFetchVersion] = useState(0);

  const queryFnRef = useRef(opts.queryFn);
  queryFnRef.current = opts.queryFn;
  const queryKeyRef = useRef(queryKey);
  queryKeyRef.current = queryKey;

  const executeFetch = useCallback(async () => {
    if (!enabled) {
      setIsLoading(false);
      return null as T | null;
    }
    setIsLoading(true);
    setError(null);
    try {
      const result = await queryFnRef.current({
        queryKey: queryKeyRef.current
      });
      dataCache.set(serialized, result);
      setData(result);
      notifyExactSerialized(serialized);
      return result;
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      setError(err);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [enabled, serialized]);

  useEffect(() => {
    void executeFetch();
  }, [executeFetch, fetchVersion]);

  const invalidate = useCallback(() => {
    setFetchVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    return subscribeInvalidate(queryKey, invalidate);
  }, [enabled, serialized, invalidate, queryKey]);

  useEffect(() => {
    return subscribeExact(queryKey, () => {
      setData(dataCache.get(serialized) as T | undefined);
    });
  }, [serialized, queryKey]);

  useEffect(() => {
    if (!enabled || !opts.refetchInterval) return;
    const id = window.setInterval(() => void executeFetch(), opts.refetchInterval);
    return () => window.clearInterval(id);
  }, [enabled, opts.refetchInterval, executeFetch]);

  const refetch = useCallback(async () => {
    await executeFetch();
    return { data: dataCache.get(serialized) as T | undefined };
  }, [executeFetch, serialized]);

  const isSuccess = !isLoading && !error && data !== undefined;
  const isError = error != null;

  return {
    data,
    isLoading,
    isFetching: isLoading,
    isPending: isLoading,
    error,
    isSuccess,
    isError,
    refetch
  };
}

type MutationOptions<TData, TVars> = {
  mutationFn: (vars: TVars) => Promise<TData>;
  onSuccess?: (data: TData, vars: TVars, context: unknown) => void;
  onError?: (error: Error, vars: TVars, context: unknown) => void;
  onMutate?: (vars: TVars) => unknown | Promise<unknown>;
  onSettled?: (data: TData | undefined, error: Error | null, vars: TVars, context: unknown) => void;
};

export type MutateCallbacks<TData, TVars> = {
  onSuccess?: (data: TData, vars: TVars) => void;
  onError?: (error: Error, vars: TVars) => void;
  onSettled?: () => void;
};

export function useMutation<TData = unknown, TVars = void>(opts: MutationOptions<TData, TVars>) {
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const [isPending, setIsPending] = useState(false);

  const run = useCallback(async (vars: TVars, call?: MutateCallbacks<TData, TVars>) => {
    const o = optsRef.current;
    let context: unknown;
    let result: TData | undefined;
    let err: Error | null = null;
    setIsPending(true);
    try {
      if (o.onMutate) {
        context = await o.onMutate(vars);
      }
      result = await o.mutationFn(vars);
      o.onSuccess?.(result, vars, context);
      call?.onSuccess?.(result, vars);
      return result;
    } catch (e) {
      err = e instanceof Error ? e : new Error(String(e));
      o.onError?.(err, vars, context);
      call?.onError?.(err, vars);
      throw err;
    } finally {
      optsRef.current.onSettled?.(result, err, vars, context);
      call?.onSettled?.();
      setIsPending(false);
    }
  }, []);

  const mutate = useCallback(
    (vars: TVars, call?: MutateCallbacks<TData, TVars>) => {
      void run(vars, call);
    },
    [run]
  );

  const mutateAsync = useCallback(
    (vars: TVars, call?: MutateCallbacks<TData, TVars>) => run(vars, call),
    [run]
  );

  return { mutate, mutateAsync, isPending };
}

export function useQueryClient() {
  return useMemo(
    () => ({
      invalidateQueries: (o: { queryKey: QueryKey }) => invalidateQueries(o),
      cancelQueries: async (_opts?: { queryKey?: QueryKey }) => {},
      getQueryData: <T>(key: QueryKey) => getQueryData<T>(key),
      setQueryData: <T>(key: QueryKey, updater: T | ((old: T | undefined) => T)) =>
        setQueryData(key, updater)
    }),
    []
  );
}
