import { LegalRedirect } from '../../components/ui/LegalRedirect'
import { LEGAL_URL } from '../../lib/origins'

// Moved to the landing site (landing/privacy.html). See LegalRedirect.
export default function Privacy() {
  return <LegalRedirect to={LEGAL_URL.privacy} title="Privacy Policy" />
}
