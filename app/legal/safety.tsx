import { LegalRedirect } from '../../components/ui/LegalRedirect'
import { LEGAL_URL } from '../../lib/origins'

// Moved to the landing site (landing/safety.html). See LegalRedirect.
export default function Safety() {
  return <LegalRedirect to={LEGAL_URL.safety} title="Safety page" />
}
