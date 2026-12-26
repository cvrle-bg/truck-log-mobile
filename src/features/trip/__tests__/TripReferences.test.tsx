import { render, screen } from '@testing-library/react-native';

import { TripReferences } from '../TripReferences';

describe('TripReferences', () => {
  it('the order number in bold, above our number in smaller text', async () => {
    await render(<TripReferences trip={{ reference: 'TR-2612-1004', client_reference: '6046059' }} />);

    expect(screen.getByTestId('trip-client-reference')).toHaveStyle({ fontWeight: '700', fontSize: 17 });
    expect(screen.getByText('TR-2612-1004')).toHaveStyle({ fontSize: 15 });
    expect(screen.getByText('TR-2612-1004')).not.toHaveStyle({ fontWeight: '700' });
    // Found in screen order: the order number first.
    expect(screen.getAllByText(/^(6046059|TR-2612-1004)$/).map((node) => node.props.children)).toEqual(['6046059', 'TR-2612-1004']);
  });

  it('our number alone without an order number', async () => {
    await render(<TripReferences trip={{ reference: 'TR-2612-1005', client_reference: null }} />);

    expect(screen.queryByTestId('trip-client-reference')).not.toBeOnTheScreen();
    expect(screen.getByText('TR-2612-1005')).toBeOnTheScreen();
  });
});
