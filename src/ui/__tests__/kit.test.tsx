import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';

import { refreshableScrollViews } from '@/test/pullToRefresh';
import { headerTitles, renderWithProviders } from '@/test/renderWithProviders';
import { BigButton } from '@/ui/BigButton';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';
import { palette } from '@/ui/theme';

const colors = palette('ios', 'light');
const originalOS = Platform.OS;

function setOS(os: typeof Platform.OS): void {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
}

describe('BigButton', () => {
  it('calls onPress', async () => {
    const onPress = jest.fn();
    await render(<BigButton label="Start trip" onPress={onPress} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Start trip' }));

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['disabled', { disabled: true }],
    ['loading', { loading: true }],
  ])('ignores presses while %s', async (_case, props) => {
    const onPress = jest.fn();
    await render(<BigButton label="Start trip" onPress={onPress} {...props} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Start trip' }));

    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Start trip' })).toBeDisabled();
  });

  it('shows a spinner and reports busy while loading', async () => {
    await render(<BigButton label="Start trip" onPress={jest.fn()} loading />);

    expect(screen.getByRole('button', { name: 'Start trip' })).toBeBusy();
  });

  it.each([
    ['success', colors.success],
    ['danger', colors.danger],
    ['primary', colors.tint],
  ] as const)('fills a %s button with its meaning color', async (tone, color) => {
    await render(<BigButton label="Go" onPress={jest.fn()} tone={tone} />);

    expect(screen.getByRole('button', { name: 'Go' })).toHaveStyle({ backgroundColor: color });
  });

  it('keeps a neutral button outlined', async () => {
    await render(<BigButton label="Go" onPress={jest.fn()} tone="neutral" />);

    expect(screen.getByRole('button', { name: 'Go' })).toHaveStyle({ backgroundColor: 'transparent', borderColor: colors.border });
  });

  it('shows its icon', async () => {
    await render(<BigButton label="Call" onPress={jest.fn()} icon="phone" />);

    expect(screen.getByTestId('symbol-view').props.name).toBe('phone');
  });
});

describe('ListRow', () => {
  afterEach(() => setOS(originalOS));

  it('shows title, subtitle, value and icon', async () => {
    await render(<ListRow title="Truck" subtitle="MAN TGX 18.510" value="BG 1234-AB" icon="truck" />);

    expect(screen.getByText('Truck')).toBeOnTheScreen();
    expect(screen.getByText('MAN TGX 18.510')).toBeOnTheScreen();
    expect(screen.getByText('BG 1234-AB')).toBeOnTheScreen();
    expect(screen.getByTestId('symbol-view').props.name).toBe('truck.box');
  });

  it('is not a button without onPress', async () => {
    await render(<ListRow title="Truck" value="BG 1234-AB" />);

    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByLabelText('Truck, BG 1234-AB')).toBeOnTheScreen();
  });

  it('is a button with a chevron on iOS when pressable', async () => {
    const onPress = jest.fn();
    await render(<ListRow title="Company" onPress={onPress} />);

    await fireEvent.press(screen.getByRole('button'));

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByText('›')).toBeOnTheScreen();
  });

  it('has no chevron when it acts on the spot instead of opening a screen', async () => {
    const onPress = jest.fn();
    await render(<ListRow title="Pauza" chevron={false} onPress={onPress} />);

    await fireEvent.press(screen.getByRole('button'));

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('›')).toBeNull();
  });

  it('has no chevron on Android', async () => {
    setOS('android');
    await render(<ListRow title="Company" onPress={jest.fn()} />);

    expect(screen.queryByText('›')).toBeNull();
  });

  it('ignores presses when disabled', async () => {
    const onPress = jest.fn();
    await render(<ListRow title="Company" onPress={onPress} disabled />);

    await fireEvent.press(screen.getByRole('button'));

    expect(onPress).not.toHaveBeenCalled();
  });

  it.each([
    ['default', colors.text],
    ['success', colors.success],
    ['danger', colors.danger],
  ] as const)('colors a %s title', async (tone, color) => {
    await render(<ListRow title="Leave company" tone={tone} onPress={jest.fn()} />);

    expect(screen.getByText('Leave company')).toHaveStyle({ color });
  });
});

describe('ListSection', () => {
  afterEach(() => setOS(originalOS));

  it('shows header, rows and footer; the iOS header is upper case', async () => {
    await render(
      <ListSection header="Vehicles" footer="Ask your carrier to change them.">
        <ListRow title="Truck" />
        <ListRow title="Trailer" />
      </ListSection>,
    );

    expect(screen.getByRole('header', { name: 'VEHICLES' })).toBeOnTheScreen();
    expect(screen.getByText('Truck')).toBeOnTheScreen();
    expect(screen.getByText('Trailer')).toBeOnTheScreen();
    expect(screen.getByText('Ask your carrier to change them.')).toBeOnTheScreen();
  });

  it('keeps the header as written on Android', async () => {
    setOS('android');
    await render(
      <ListSection header="Vehicles">
        <ListRow title="Truck" />
      </ListSection>,
    );

    expect(screen.getByRole('header', { name: 'Vehicles' })).toBeOnTheScreen();
  });
});

describe('Screen', () => {
  it('renders its content inside a stack screen', async () => {
    await renderWithProviders(
      <Screen title="Company">
        <Text>Petrović Transport d.o.o.</Text>
      </Screen>,
    );

    expect(screen.getByText('Petrović Transport d.o.o.')).toBeOnTheScreen();
    expect(headerTitles()).toEqual(['Company']);
  });

  it('renders its content without a scroll view when the screen brings its own list', async () => {
    await renderWithProviders(
      <Screen title="Planned trips" scroll={false}>
        <Text>list</Text>
      </Screen>,
    );

    expect(screen.getByText('list')).toBeOnTheScreen();
    expect(headerTitles()).toEqual(['Planned trips']);
  });

  it('can be pulled down to refresh (decided 28.11.)', async () => {
    await renderWithProviders(
      <Screen title="Company">
        <Text>content</Text>
      </Screen>,
    );

    expect(refreshableScrollViews()).toHaveLength(1);
  });

  it.each([
    ['opts out (forms, settings)', { refreshable: false }],
    ['brings its own list (the list gets the control)', { scroll: false }],
  ] as const)('has no pull to refresh when it %s', async (_, props) => {
    await renderWithProviders(
      <Screen title="Settings" {...props}>
        <Text>content</Text>
      </Screen>,
    );

    expect(screen.getByText('content')).toBeOnTheScreen();
    expect(refreshableScrollViews()).toHaveLength(0);
  });
});
