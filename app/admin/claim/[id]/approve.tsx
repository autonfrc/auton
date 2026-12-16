// Public admin route. Lives at the app root, outside (app) and (auth), so it
// is reachable with no session and untouched by the teamless-lockdown guard.
// The review_token in the query string is the only credential; process-claim
// validates it server-side. The APPROVE and DECLINE links in the support email
// open the same review page (decline.tsx is its sibling): nothing is decided
// until a button on the page is pressed.
import { ClaimReview } from '../../../../components/ui/ClaimReview'

export default function ApproveClaim() {
  return <ClaimReview />
}
