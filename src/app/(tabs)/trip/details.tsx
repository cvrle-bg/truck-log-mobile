import { StyleSheet, Text } from 'react-native';

import { useCabin } from '@/api/queries';
import { numberLabel } from '@/format/number';
import { useT } from '@/i18n/useT';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';
import { useColors } from '@/ui/theme';

/** The active trip's papers: the goods, the customs and border, and the forwarder's instructions. */
export default function TripDetailsScreen() {
  const t = useT();
  const colors = useColors();
  const { data: cabin } = useCabin();
  const cargo = cabin?.active?.cargo;

  if (!cargo) {
    return (
      <Screen title={t('Trip details')}>
        <Text style={[styles.empty, { color: colors.secondaryText }]}>{t('No trips to drive.')}</Text>
      </Screen>
    );
  }

  const packages = [cargo.package_count === null ? null : numberLabel(cargo.package_count), cargo.package_type].filter(Boolean).join(' × ');
  const sections: Array<{ header: string; rows: Array<[label: string, value: string | null]> }> = [
    {
      header: 'Cargo',
      rows: [
        ['Description of goods', cargo.goods_description],
        ['Packages', packages || null],
        ['Gross weight', cargo.gross_weight_kg === null ? null : t(':weight kg', { weight: numberLabel(cargo.gross_weight_kg) })],
        ['Volume', cargo.volume_m3 === null ? null : t(':volume m³', { volume: numberLabel(cargo.volume_m3) })],
      ],
    },
    {
      header: 'Customs',
      rows: [
        ['Export customs', cargo.export_customs],
        ['Import customs', cargo.import_customs],
        ['Border crossing', cargo.border_crossing],
      ],
    },
    { header: 'Instructions', rows: [['Instructions', cargo.instructions]] },
  ];

  return (
    <Screen title={t('Trip details')}>
      {sections.map(({ header, rows }) => {
        const filled = rows.filter(([, value]) => value !== null && value !== '');
        return filled.length > 0 ? (
          <ListSection key={header} header={t(header)}>
            {filled.map(([label, value]) => (
              <ListRow key={label} testID={`detail-${label}`} title={value ?? ''} subtitle={t(label)} />
            ))}
          </ListSection>
        ) : null;
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  empty: { marginHorizontal: 16, fontSize: 17 },
});
