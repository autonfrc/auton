import { LegalRedirect } from '../../components/ui/LegalRedirect'
import { LEGAL_URL } from '../../lib/origins'

// Moved to the landing site (landing/terms.html). See LegalRedirect.
export default function TOS() {
  return <LegalRedirect to={LEGAL_URL.terms} title="Terms of Service" />
}
