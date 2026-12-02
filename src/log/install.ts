import { deviceContext } from '@/log/context';
import { consoleSink } from '@/log/consoleSink';
import { addSink, setContext } from '@/log/logger';

let installed = false;

/** Sets the device context and adds the development sinks. Safe to call more than once. */
export function installLogging(): void {
  if (installed) return;
  installed = true;
  setContext(deviceContext());
  if (__DEV__ && process.env.NODE_ENV !== 'test') addSink(consoleSink);
}
