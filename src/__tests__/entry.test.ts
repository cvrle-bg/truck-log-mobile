/**
 * The app's entry (`index.ts`, package.json `main`) defines the background tasks before Expo Router loads. On an
 * Android headless start no screen renders, so a task defined only by a route module (the root layout) would be
 * missing. Each case loads the modules in its own registry, so the task-manager mock starts empty.
 */
type Executors = Map<string, unknown>;

/** The task names defined when the router entry module is evaluated (null = it was not loaded). */
let mockTasksAtRouterEntry: string[] | null = null;

jest.mock('expo-router/entry', () => {
  mockTasksAtRouterEntry = [...jest.requireMock<{ executors: Executors }>('expo-task-manager').executors.keys()];
  return {};
});

beforeEach(() => {
  mockTasksAtRouterEntry = null;
});

describe('app entry', () => {
  it('package.json main points to the custom entry', () => {
    expect((require('../../package.json') as { main: string }).main).toBe('index.ts');
  });

  it('loading the entry defines both tracking tasks, before the router entry loads', () => {
    jest.isolateModules(() => {
      const { executors } = jest.requireMock<{ executors: Executors }>('expo-task-manager');
      expect(executors.size).toBe(0);

      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../../index');

      expect([...executors.keys()].sort()).toEqual(['toura-location', 'toura-zones']);
      expect(mockTasksAtRouterEntry?.sort()).toEqual(['toura-location', 'toura-zones']);
    });
  });

  it('the root layout no longer defines the tasks (a route module never loads on a headless start)', () => {
    jest.isolateModules(() => {
      const { executors } = jest.requireMock<{ executors: Executors }>('expo-task-manager');

      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@/app/_layout');

      expect(executors.size).toBe(0);
    });
  });
});
