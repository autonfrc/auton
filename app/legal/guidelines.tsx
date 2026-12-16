import { LegalRedirect } from '../../components/ui/LegalRedirect'
import { LEGAL_URL } from '../../lib/origins'

// Moved to the landing site (landing/guidelines.html). See LegalRedirect.
export default function Guidelines() {
  return <LegalRedirect to={LEGAL_URL.guidelines} title="Community Guidelines" />
}
