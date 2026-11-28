import { act, screen } from '@testing-library/react-native';

/** Native scroll views on screen that can be pulled to refresh, in tree order (each carries its `refreshControl`). */
export function refreshableScrollViews() {
  return screen.container.queryAll((node) => typeof node.type === 'string' && typeof node.props.refreshControl?.props?.onRefresh === 'function');
}

/** Pulls the screen down, as the driver would: the last refreshable scroll view on screen (the top one) refreshes. */
export async function pullToRefresh(): Promise<void> {
  const views = refreshableScrollViews();
  if (views.length === 0) {
    throw new Error('No pull-to-refresh control on screen.');
  }
  await act(async () => {
    views[views.length - 1].props.refreshControl.props.onRefresh();
  });
}
