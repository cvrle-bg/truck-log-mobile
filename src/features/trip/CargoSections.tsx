import type { Cargo } from '@/api/types';
import { numberLabel } from '@/format/number';
import { useT } from '@/i18n/useT';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';

/** A trip's papers: the goods, the customs and border, and the forwarder's instructions. Empty fields are left out. */
export function CargoSections({ cargo }: { cargo: Cargo }) {
  const t = useT();
  const packages = [cargo.package_count === null ? null : numberLabel(cargo.package_count, t.locale), cargo.package_type].filter(Boolean).join(' × ');
  const sections: Array<{ header: string; rows: Array<[label: string, value: string | null]> }> = [
    {
      header: 'Cargo',
      rows: [
        ['Description of goods', cargo.goods_description],
        ['Packages', packages || null],
        ['Gross weight', cargo.gross_weight_kg === null ? null : t(':weight kg', { weight: numberLabel(cargo.gross_weight_kg, t.locale) })],
        ['Volume', cargo.volume_m3 === null ? null : t(':volume m³', { volume: numberLabel(cargo.volume_m3, t.locale) })],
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
    <>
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
    </>
  );
}
