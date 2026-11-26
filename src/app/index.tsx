import { Redirect } from 'expo-router';

/** `/` opens the Trip tab. */
export default function Index() {
  return <Redirect href="/trip" />;
}
