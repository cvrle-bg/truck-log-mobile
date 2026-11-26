import { createContext, use, type ReactNode } from 'react';

import type { Api } from './Api';
import { api as appApi } from './index';

const ApiContext = createContext<Api>(appApi);

/** Hands an Api to every screen and hook below; the app uses its own `api`, tests inject a MockApi. */
export function ApiProvider({ api, children }: { api: Api; children: ReactNode }) {
  return <ApiContext value={api}>{children}</ApiContext>;
}

/** The Api for this tree. Screens and hooks call the server only through this, never through the `api` import. */
export function useApi(): Api {
  return use(ApiContext);
}
