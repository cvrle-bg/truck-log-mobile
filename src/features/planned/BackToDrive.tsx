import { useRouter } from 'expo-router';

import { useCabin } from '@/api/queries';
import { useT } from '@/i18n/useT';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';

/** „Back to the drive” — a row to the Trip tab, shown only while a trip is on the road. */
export function BackToDrive() {
  const t = useT();
  const router = useRouter();
  const { data: cabin } = useCabin();
  if (!cabin?.active) {
    return null;
  }
  return (
    <ListSection>
      <ListRow testID="back-to-drive" icon="truck" title={t('Back to the drive')} subtitle={cabin.active.name} onPress={() => router.navigate('/trip')} />
    </ListSection>
  );
}
