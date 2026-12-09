import { Redirect } from 'expo-router'

// Token Desk opens on the desk; the template's wallet screens live under /wallet.
export default function Index() {
  return <Redirect href="/desk" />
}
